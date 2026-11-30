import { Injectable, NotFoundException } from "@nestjs/common";
import {
	packingSlipSchema,
	shipmentBookingSchema,
	shipmentSchema,
	shipmentTrackingSchema,
} from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { roundMoney } from "../../core/money";
import { AuditService } from "../platform/audit.service";
import { DocumentHandler, DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { DeliveryNote, DeliveryNoteItem } from "../selling/entities/selling.entity";
import { Customer, Item, Supplier } from "../setup/entities/masters.entity";
import {
	bodyOf,
	copyDocument,
	dec,
	DoctypeTables,
	documentRows,
	Row,
	today,
	writeDocument,
	ZERO,
} from "../transactions/document-tables";
import {
	PackingSlip,
	PackingSlipItem,
	Shipment,
	ShipmentDeliveryNote,
	ShipmentParcel,
} from "./entities/stock-operations.entity";

const invalid = (message: string) => new BusinessRuleException(message);

export const PACKING_SLIP_TABLES: DoctypeTables = {
	header: PackingSlip,
	children: { items: PackingSlipItem },
	series: "MAT-PAC",
};

export const SHIPMENT_TABLES: DoctypeTables = {
	header: Shipment,
	children: { deliveryNotes: ShipmentDeliveryNote, parcels: ShipmentParcel },
	series: "SHIPMENT",
};

const plainStatus = (docstatus: number) =>
	docstatus === 2 ? "Cancelled" : docstatus === 1 ? "Submitted" : "Draft";

// Packing slips (restated from ERPNext's packing_slip.py and delivery_note/services/packing.py) and shipments
// (shipment.py, without the carrier integrations).
@Injectable()
export class PackingService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly audit: AuditService,
	) {}

	// Packing Slip

	packingStore(): DocumentStore {
		return {
			save: (m, doc, body) => this.savePacking(m, doc, body),
			load: async (m, doc) => {
				const header = await m.findOne(PackingSlip, { where: { id: doc.id } });
				if (!header) return null;
				const { children } = await documentRows(m, "Packing Slip", PACKING_SLIP_TABLES, doc.id);
				return { ...bodyOf(header, children), status: plainStatus(doc.docstatus) };
			},
			copy: (m, from, to) => copyDocument(m, "Packing Slip", PACKING_SLIP_TABLES, from, to),
		};
	}

	packingHandler(): DocumentHandler {
		return {
			onSubmit: async (m, doc) => {
				const { header, children } = await documentRows(m, "Packing Slip", PACKING_SLIP_TABLES, doc.id, true);
				await this.checkPacking(
					m,
					doc,
					header.deliveryNoteId,
					children.items,
					header.fromCaseNo,
					header.toCaseNo,
				);
			},
			onCancel: async (m, doc) => {
				const header = await m.findOneByOrFail(PackingSlip, { id: doc.id });
				const note = await m.findOneByOrFail(Document, { id: header.deliveryNoteId });
				if (note.docstatus === 1) {
					throw invalid(
						`Packing Slip cannot be cancelled as Delivery Note ${note.name} is already submitted.`,
					);
				}
			},
		};
	}

	async packingSummaries(docs: Document[]): Promise<Row[]> {
		const ids = docs.map((doc) => doc.id);
		const headers: Row[] = ids.length
			? await this.dataSource.query(
					`SELECT p.id, d.name AS "deliveryNote" FROM packing_slips p JOIN documents d ON d.id = p."deliveryNoteId"
					 WHERE p.id = ANY($1::uuid[])`,
					[ids],
				)
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		return docs.map((doc) => ({
			...doc,
			status: plainStatus(doc.docstatus),
			deliveryNote: byId.get(doc.id)?.deliveryNote ?? null,
		}));
	}

	private async savePacking(m: EntityManager, doc: Document, body: unknown) {
		const parsed = packingSlipSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const { note, perItem } = await this.deliveryNote(m, doc, input.deliveryNoteId);
		const packed = await this.packed(m, input.deliveryNoteId, doc.id);
		// No rows: everything left to pack.
		let rows = input.items as Row[];
		if (!rows.length) {
			rows = [...perItem.values()]
				.map((entry) => ({ itemId: entry.itemId, qty: entry.qty.minus(packed.get(entry.itemId) ?? ZERO) }))
				.filter((row) => row.qty.gt(0));
			if (!rows.length) throw invalid(`Every item on Delivery Note ${note.name} is packed`);
		}
		const items: Row[] = [];
		for (const row of rows) {
			const item = await m.findOneByOrFail(Item, { companyId: doc.companyId, id: row.itemId });
			const factor = perItem.get(item.id)?.conversionFactor ?? new Decimal(1);
			items.push({
				itemId: item.id,
				qty: dec(row.qty),
				netWeight: row.netWeight != null ? dec(row.netWeight) : dec(item.weightPerUnit).mul(factor),
				weightUomId: row.weightUomId ?? item.weightUomId,
				description: row.description ?? null,
			});
		}
		const last = await this.lastCase(m, input.deliveryNoteId, doc.id);
		const fromCaseNo: number = input.fromCaseNo ?? last + 1;
		const toCaseNo: number = input.toCaseNo ?? fromCaseNo;
		await this.checkPacking(m, doc, input.deliveryNoteId, items, fromCaseNo, toCaseNo);
		const units = [...new Set(items.map((row) => row.weightUomId).filter(Boolean))];
		if (units.length > 1) {
			throw invalid(
				"Different UOM for items will lead to incorrect (Total) Net Weight value. Make sure that Net Weight of each item is in the same UOM.",
			);
		}
		await writeDocument(
			m,
			PACKING_SLIP_TABLES,
			doc,
			{
				deliveryNoteId: input.deliveryNoteId,
				fromCaseNo,
				toCaseNo,
				netWeightPkg: roundMoney(items.reduce((sum, row) => sum.plus(row.netWeight.mul(row.qty)), ZERO)),
				grossWeightPkg: input.grossWeightPkg != null ? dec(input.grossWeightPkg) : null,
				weightUomId: units[0] ?? null,
			},
			{ items },
		);
	}

	// The draft delivery note of the company and its quantity per item (in its rows' UOM).
	private async deliveryNote(m: EntityManager, doc: Document, id: string) {
		const note = await m.findOneBy(Document, { companyId: doc.companyId, id, doctype: "Delivery Note" });
		if (!note) throw invalid("Delivery Note does not exist");
		if (note.docstatus !== 0) throw invalid("A Packing Slip can only be created for a Draft Delivery Note.");
		const rows = await m.find(DeliveryNoteItem, { where: { parentId: id }, order: { idx: "ASC" } });
		const perItem = new Map<string, { itemId: string; qty: Decimal; conversionFactor: Decimal }>();
		for (const row of rows) {
			const entry = perItem.get(row.itemId);
			if (entry) entry.qty = entry.qty.plus(row.qty);
			else
				perItem.set(row.itemId, { itemId: row.itemId, qty: row.qty, conversionFactor: row.conversionFactor });
		}
		return { note, perItem };
	}

	// What other submitted slips of the delivery note pack, per item.
	private async packed(m: EntityManager, deliveryNoteId: string, except: string) {
		const rows: Row[] = await m.query(
			`SELECT i."itemId", SUM(i.qty)::text AS qty FROM packing_slip_items i JOIN packing_slips p ON p.id = i."parentId"
			 JOIN documents d ON d.id = p.id WHERE p."deliveryNoteId" = $1 AND d.docstatus = 1 AND p.id <> $2
			 GROUP BY i."itemId"`,
			[deliveryNoteId, except],
		);
		return new Map(rows.map((row) => [row.itemId as string, new Decimal(row.qty)]));
	}

	private async lastCase(m: EntityManager, deliveryNoteId: string, except: string) {
		const [row] = await m.query(
			`SELECT COALESCE(MAX(p."toCaseNo"), 0) AS last FROM packing_slips p JOIN documents d ON d.id = p.id
			 WHERE p."deliveryNoteId" = $1 AND d.docstatus = 1 AND p.id <> $2`,
			[deliveryNoteId, except],
		);
		return Number(row.last);
	}

	// A draft delivery note; rows of its items within what is left to pack; package numbers free on it.
	private async checkPacking(
		m: EntityManager,
		doc: Document,
		deliveryNoteId: string,
		items: Row[],
		fromCaseNo: number,
		toCaseNo: number,
	) {
		const { note, perItem } = await this.deliveryNote(m, doc, deliveryNoteId);
		const packed = await this.packed(m, deliveryNoteId, doc.id);
		const taking = new Map<string, Decimal>();
		for (const [index, row] of items.entries()) {
			const label = `Row ${index + 1}`;
			const item = await m.findOneByOrFail(Item, { id: row.itemId });
			if (!dec(row.qty).gt(0)) throw invalid(`${label}: Qty must be greater than 0.`);
			const onNote = perItem.get(item.id);
			if (!onNote) throw invalid(`${label}: Item ${item.name} is not on Delivery Note ${note.name}`);
			const left = onNote.qty.minus(packed.get(item.id) ?? ZERO);
			if (!left.gt(0)) throw invalid(`${label}: Packing Slip is already created for Item ${item.name}.`);
			const total = (taking.get(item.id) ?? ZERO).plus(row.qty);
			if (total.gt(left)) {
				throw invalid(`${label}: Qty cannot be greater than ${left.toString()} for the Item ${item.name}.`);
			}
			taking.set(item.id, total);
		}
		if (toCaseNo < fromCaseNo) throw invalid("'To Package No.' cannot be less than 'From Package No.'");
		const [overlap] = await m.query(
			`SELECT 1 FROM packing_slips p JOIN documents d ON d.id = p.id
			 WHERE p."deliveryNoteId" = $1 AND d.docstatus = 1 AND p.id <> $2
			 AND p."fromCaseNo" <= $4 AND p."toCaseNo" >= $3 LIMIT 1`,
			[deliveryNoteId, doc.id, fromCaseNo, toCaseNo],
		);
		if (overlap) {
			const last = await this.lastCase(m, deliveryNoteId, doc.id);
			throw invalid(`Package No(s) already in use. Try from Package No ${last + 1}`);
		}
	}

	// A delivery note with submitted packing slips: every packed item is packed in full.
	async assertPacked(m: EntityManager, doc: Document, rows: DeliveryNoteItem[]) {
		const packed = await this.packed(m, doc.id, doc.id);
		if (!packed.size) return;
		const qty = new Map<string, Decimal>();
		for (const row of rows) qty.set(row.itemId, (qty.get(row.itemId) ?? ZERO).plus(row.qty));
		for (const [index, row] of rows.entries()) {
			const done = packed.get(row.itemId);
			if (done && !done.eq(qty.get(row.itemId)!)) {
				throw invalid(`Row ${index + 1}: Packed Qty must be equal to Delivery Note Item Qty.`);
			}
		}
	}

	// Cancelling a delivery note cancels its submitted packing slips.
	async cancelSlips(m: EntityManager, doc: Document) {
		const slips: Row[] = await m.query(
			`SELECT d.id, d.name FROM packing_slips p JOIN documents d ON d.id = p.id
			 WHERE p."deliveryNoteId" = $1 AND d.docstatus = 1`,
			[doc.id],
		);
		if (!slips.length) return;
		await m.update(Document, { id: In(slips.map((slip) => slip.id)) }, { docstatus: 2 });
		for (const slip of slips) {
			await this.audit.record(m, {
				companyId: doc.companyId,
				action: "cancel",
				entityType: "Packing Slip",
				entityId: slip.name,
				changes: { cancelledWith: doc.name },
			});
		}
	}

	// Shipment

	shipmentStore(): DocumentStore {
		return {
			save: (m, doc, body) => this.saveShipment(m, doc, body),
			load: async (m, doc) => {
				const header = await m.findOne(Shipment, { where: { id: doc.id } });
				if (!header) return null;
				const { children } = await documentRows(m, "Shipment", SHIPMENT_TABLES, doc.id);
				return { ...bodyOf(header, children), status: this.shipmentStatus(doc.docstatus, header) };
			},
			copy: (m, from, to) =>
				copyDocument(m, "Shipment", SHIPMENT_TABLES, from, to, {
					header: {
						booked: false,
						serviceProvider: null,
						carrier: null,
						carrierService: null,
						awbNumber: null,
						shipmentAmount: null,
						trackingUrl: null,
						trackingStatus: null,
						trackingStatusInfo: null,
					},
				}),
		};
	}

	shipmentHandler(): DocumentHandler {
		return {
			onSubmit: async (m, doc) => {
				const { header, children } = await documentRows(m, "Shipment", SHIPMENT_TABLES, doc.id, true);
				for (const [field, label] of [
					["pickupAddress", "Pickup Address"],
					["pickupContactName", "Pickup Contact"],
					["deliveryAddress", "Delivery Address"],
					["deliveryContactName", "Delivery Contact"],
					["descriptionOfContent", "Description of Content"],
				]) {
					if (!header[field]) throw invalid(`${label} is required`);
				}
				if (!children.parcels.length) throw invalid("Add at least one parcel");
				if (header.pickupDate < today()) throw invalid("Pickup Date cannot be before this day");
			},
			onCancel: async () => undefined,
		};
	}

	shipmentStatus(docstatus: number, header?: Row) {
		return docstatus === 1 && header?.booked ? "Booked" : plainStatus(docstatus);
	}

	async shipmentSummaries(docs: Document[]): Promise<Row[]> {
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length
			? await this.dataSource.manager.find(Shipment, { where: { id: In(ids) } })
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		return docs.map((doc) => ({
			...doc,
			status: this.shipmentStatus(doc.docstatus, byId.get(doc.id)),
			date: byId.get(doc.id)?.pickupDate ?? null,
			awbNumber: byId.get(doc.id)?.awbNumber ?? null,
		}));
	}

	private async saveShipment(m: EntityManager, doc: Document, body: unknown) {
		const parsed = shipmentSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		for (const side of ["pickup", "delivery"] as const) {
			const type = side === "pickup" ? input.pickupFromType : input.deliveryToType;
			const field = `${side}PartyId`;
			const label = side === "pickup" ? "Pickup" : "Delivery";
			if (type === "Company") {
				input[field] = null;
				continue;
			}
			if (!input[field]) throw invalid(`${label} ${type} is required`);
			const exists = await m.existsBy(type === "Customer" ? Customer : Supplier, {
				companyId: doc.companyId,
				id: input[field],
			});
			if (!exists) throw invalid(`${label} ${type} does not exist`);
		}
		if (input.pickupTo <= input.pickupFrom) throw invalid("Pickup To time must be after Pickup From");

		const deliveryNotes: Row[] = [];
		for (const [index, row] of (input.deliveryNotes as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const note = await m.findOneBy(Document, {
				companyId: doc.companyId,
				id: row.deliveryNoteId,
				doctype: "Delivery Note",
			});
			if (!note) throw invalid(`${label}: Delivery Note does not exist`);
			if (note.docstatus !== 1) throw invalid(`${label}: Delivery Note ${note.name} is not submitted`);
			if (deliveryNotes.some((entry) => entry.deliveryNoteId === note.id)) {
				throw invalid(`${label}: Delivery Note ${note.name} is listed twice`);
			}
			const header = await m.findOneByOrFail(DeliveryNote, { id: note.id });
			if (header.isReturn) throw invalid(`${label}: Delivery Note ${note.name} is a return`);
			deliveryNotes.push({ deliveryNoteId: note.id, grandTotal: header.baseGrandTotal });
		}
		const valueOfGoods =
			input.valueOfGoods != null
				? dec(input.valueOfGoods)
				: deliveryNotes.reduce((sum, row) => sum.plus(row.grandTotal), ZERO);
		if (!valueOfGoods.gt(0)) throw invalid("Value of Goods cannot be 0");

		const parcels = (input.parcels as Row[]).map((row, index) => {
			const parcel = {
				length: dec(row.length),
				width: dec(row.width),
				height: dec(row.height),
				weight: dec(row.weight),
				count: row.count,
			};
			if (![parcel.length, parcel.width, parcel.height, parcel.weight].every((value) => value.gt(0))) {
				throw invalid(`Parcel row ${index + 1}: Length, Width, Height and Weight must be greater than zero`);
			}
			return parcel;
		});
		const existing = await m.findOne(Shipment, { where: { id: doc.id } });
		await writeDocument(
			m,
			SHIPMENT_TABLES,
			doc,
			{
				...Object.fromEntries(
					[
						"pickupFromType",
						"pickupPartyId",
						"pickupAddress",
						"pickupContactName",
						"pickupContactPhone",
						"pickupContactEmail",
						"deliveryToType",
						"deliveryPartyId",
						"deliveryAddress",
						"deliveryContactName",
						"deliveryContactPhone",
						"deliveryContactEmail",
						"pickupDate",
						"pickupFrom",
						"pickupTo",
						"shipmentType",
						"pickupType",
						"descriptionOfContent",
					].map((field) => [field, input[field] ?? null]),
				),
				valueOfGoods,
				totalWeight: parcels.reduce((sum, row) => sum.plus(row.weight.mul(row.count)), ZERO),
				booked: existing?.booked ?? false,
			},
			{ deliveryNotes, parcels },
		);
	}

	// A shipment of a submitted delivery note to its customer.
	async shipmentFrom(m: EntityManager, source: Document) {
		if (source.docstatus !== 1) throw invalid(`Delivery Note ${source.name} is not submitted`);
		const note = await m.findOneByOrFail(DeliveryNote, { id: source.id });
		if (note.isReturn) throw invalid(`Delivery Note ${source.name} is a return`);
		const customer = await m.findOneByOrFail(Customer, { id: note.customerId });
		return {
			body: {
				pickupFromType: "Company",
				deliveryToType: "Customer",
				deliveryPartyId: customer.id,
				deliveryContactName: customer.name,
				pickupDate: today(),
				deliveryNotes: [{ deliveryNoteId: source.id }],
				parcels: [],
			},
		};
	}

	// The carrier's booking of a submitted shipment, and later its tracking.
	async book(companyId: string, name: string, actorId: string, body: unknown) {
		const parsed = shipmentBookingSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		return this.record(companyId, name, actorId, "book", (shipment) => {
			Object.assign(shipment, parsed.data, {
				booked: true,
				shipmentAmount: parsed.data.shipmentAmount != null ? dec(parsed.data.shipmentAmount) : null,
			});
		});
	}

	async track(companyId: string, name: string, actorId: string, body: unknown) {
		const parsed = shipmentTrackingSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		return this.record(companyId, name, actorId, "track", (shipment) => {
			if (!shipment.booked) throw invalid(`Book Shipment ${name} first`);
			Object.assign(shipment, parsed.data);
		});
	}

	private record(
		companyId: string,
		name: string,
		actorId: string,
		action: string,
		change: (s: Shipment) => void,
	) {
		return this.dataSource.transaction(async (m) => {
			const doc = await m.findOne(Document, {
				where: { companyId, doctype: "Shipment", name },
				lock: { mode: "pessimistic_write" },
			});
			if (!doc) throw new NotFoundException(`Shipment ${name} not found`);
			if (doc.docstatus !== 1) throw invalid(`Shipment ${name} is not submitted`);
			const shipment = await m.findOneByOrFail(Shipment, { id: doc.id });
			change(shipment);
			await m.save(Shipment, shipment);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "update",
				entityType: "Shipment",
				entityId: name,
				changes: { action },
			});
		});
	}
}

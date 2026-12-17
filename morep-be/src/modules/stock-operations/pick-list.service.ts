import { Injectable } from "@nestjs/common";
import { pickListSchema } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { DocumentHandler, DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { SalesOrder, SalesOrderItem } from "../selling/entities/selling.entity";
import { Batch, Customer, Item, SerialNo, Warehouse } from "../setup/entities/masters.entity";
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
import { PickList, PickListItem } from "./entities/stock-operations.entity";
import { uomFactor } from "./stock-operations-rules";

const invalid = (message: string) => new BusinessRuleException(message);

export const PICK_LIST_TABLES: DoctypeTables = {
	header: PickList,
	children: { items: PickListItem },
	series: "STO-PICK",
};

// Where an item can be picked from: a warehouse (and batch), how much is free there, and its free serial numbers.
interface Location {
	warehouseId: string;
	batchId: string | null;
	qty: Decimal;
	serialNos: string[] | null;
}

const key = (warehouseId: string, batchId: string | null) => `${warehouseId}|${batchId ?? ""}`;

// Pick lists (restated from ERPNext's pick_list.py): what to take from which warehouse (and batch) for sales orders
// or a transfer. Stock picked on an open list is held from other lists until it is delivered or transferred.
@Injectable()
export class PickListService {
	constructor(private readonly dataSource: DataSource) {}

	store(): DocumentStore {
		return {
			save: (m, doc, body) => this.save(m, doc, body),
			load: (m, doc) => this.load(m, doc),
			copy: (m, from, to) =>
				copyDocument(m, "Pick List", PICK_LIST_TABLES, from, to, {
					row: () => ({ pickedQty: ZERO, deliveredQty: ZERO }),
				}),
		};
	}

	handler(): DocumentHandler {
		return { onSubmit: (m, doc) => this.submit(m, doc), onCancel: (m, doc) => this.cancel(m, doc) };
	}

	status(docstatus: number, purpose: string | undefined, items: Row[]) {
		if (docstatus !== 1) return docstatus === 2 ? "Cancelled" : "Draft";
		const picked = items.reduce((sum, row) => sum.plus(row.pickedQty), ZERO);
		const moved = items.reduce((sum, row) => sum.plus(row.deliveredQty), ZERO);
		if (moved.isZero()) return "Open";
		if (moved.gte(picked)) return "Completed";
		return purpose === "Delivery" ? "Partly Delivered" : "Partially Transferred";
	}

	async summaries(docs: Document[]): Promise<Row[]> {
		const ids = docs.map((doc) => doc.id);
		const m = this.dataSource.manager;
		const headers = ids.length ? await m.find(PickList, { where: { id: In(ids) } }) : [];
		const rows = ids.length ? await m.find(PickListItem, { where: { parentId: In(ids) } }) : [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		return docs.map((doc) => ({
			...doc,
			status: this.status(
				doc.docstatus,
				byId.get(doc.id)?.purpose,
				rows.filter((row) => row.parentId === doc.id),
			),
			purpose: byId.get(doc.id)?.purpose ?? null,
		}));
	}

	async load(m: EntityManager, doc: Document): Promise<Row | null> {
		const header = await m.findOne(PickList, { where: { id: doc.id } });
		if (!header) return null;
		const { children } = await documentRows(m, "Pick List", PICK_LIST_TABLES, doc.id);
		return {
			...bodyOf(header, children),
			status: this.status(doc.docstatus, header.purpose, children.items),
		};
	}

	private async save(m: EntityManager, doc: Document, body: unknown) {
		const parsed = pickListSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const companyId = doc.companyId;
		const delivery = input.purpose === "Delivery";
		if (delivery) {
			if (!input.customerId) throw invalid("Customer is required for a Delivery pick list");
			if (!(await m.existsBy(Customer, { companyId, id: input.customerId })))
				throw invalid("Customer does not exist");
		}
		if (
			input.parentWarehouseId &&
			!(await m.existsBy(Warehouse, { companyId, id: input.parentWarehouseId }))
		) {
			throw invalid("Parent Warehouse does not exist");
		}

		// Each row: a stock item, its UOM, and (for a delivery) an open sales order row of the customer.
		const asked: Row[] = [];
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const item = await m.findOneBy(Item, { companyId, id: row.itemId });
			if (!item) throw invalid(`${label}: Item does not exist`);
			if (!item.isStockItem) throw invalid(`${label}: Item ${item.name} is not a stock item`);
			const qty = dec(row.qty);
			if (!qty.gt(0)) throw invalid(`${label}: Quantity must be greater than zero`);
			const uomId = row.uomId ?? item.stockUomId;
			const conversionFactor = await uomFactor(m, item, uomId);
			if (delivery) {
				if (!row.salesOrderItemId)
					throw invalid(`${label}: a Delivery pick list row comes from a sales order row`);
				await this.orderRow(m, companyId, input.customerId, item, row.salesOrderItemId, label);
			} else if (row.salesOrderItemId) {
				throw invalid(`${label}: a Material Transfer pick list has no sales order rows`);
			}
			const pickedQty = row.pickedQty ? dec(row.pickedQty) : ZERO;
			asked.push({
				...row,
				item,
				qty,
				uomId,
				conversionFactor,
				stockQty: qty.mul(conversionFactor),
				pickedQty,
			});
		}

		const rows = input.pickManually
			? await this.manual(m, doc, asked)
			: await this.locate(m, doc, asked, input.parentWarehouseId);
		await writeDocument(
			m,
			PICK_LIST_TABLES,
			doc,
			{
				purpose: input.purpose,
				customerId: delivery ? input.customerId : null,
				parentWarehouseId: input.parentWarehouseId,
				pickManually: input.pickManually,
			},
			{
				items: rows.map((row) => ({
					itemId: row.item.id,
					qty: row.qty,
					uomId: row.uomId,
					conversionFactor: row.conversionFactor,
					stockQty: row.stockQty,
					warehouseId: row.warehouseId,
					batchId: row.batchId ?? null,
					serialNos: row.serialNos?.length ? row.serialNos : null,
					salesOrderItemId: row.salesOrderItemId ?? null,
					pickedQty: row.pickedQty.gt(row.stockQty) ? row.stockQty : row.pickedQty,
					deliveredQty: ZERO,
				})),
			},
		);
	}

	// A submitted sales order row of the customer and item, its order neither on hold nor closed.
	private async orderRow(
		m: EntityManager,
		companyId: string,
		customerId: string,
		item: Item,
		id: string,
		label: string,
	) {
		const ordered = await m.findOneBy(SalesOrderItem, { companyId, id });
		const order = ordered ? await m.findOneByOrFail(SalesOrder, { id: ordered.parentId }) : null;
		const orderDoc = order ? await m.findOneByOrFail(Document, { id: order.id }) : null;
		if (!ordered || !order || !orderDoc) throw invalid(`${label}: Sales Order row does not exist`);
		if (orderDoc.docstatus !== 1) throw invalid(`${label}: Sales Order ${orderDoc.name} is not submitted`);
		if (order.customerId !== customerId) {
			throw invalid(`${label}: Sales Order ${orderDoc.name} is for another customer`);
		}
		if (order.onHold || order.closed) {
			throw invalid(`${label}: Sales Order ${orderDoc.name} is ${order.onHold ? "on hold" : "closed"}`);
		}
		if (ordered.itemId !== item.id) throw invalid(`${label}: the Sales Order row is for another item`);
		return { ordered, orderDoc };
	}

	// Rows as typed: each from a warehouse holding that much free stock (of its batch), with its serial numbers there.
	private async manual(m: EntityManager, doc: Document, rows: Row[]) {
		const need = new Map<string, Decimal>();
		for (const [index, row] of rows.entries()) {
			const label = `Row ${index + 1}`;
			if (!row.warehouseId) throw invalid(`${label}: Warehouse is required`);
			const warehouse = await m.findOneBy(Warehouse, { companyId: doc.companyId, id: row.warehouseId });
			if (!warehouse) throw invalid(`${label}: Warehouse does not exist`);
			if (warehouse.isGroup) throw invalid(`${label}: Warehouse ${warehouse.name} is a group warehouse`);
			await this.checkTracking(m, doc.companyId, row, label);
			const k = `${row.item.id}|${key(row.warehouseId, row.batchId)}`;
			need.set(k, (need.get(k) ?? ZERO).plus(row.pickedQty.gt(0) ? row.pickedQty : row.stockQty));
		}
		await this.assertFree(m, doc, rows, need);
		return rows;
	}

	private async checkTracking(m: EntityManager, companyId: string, row: Row, label: string) {
		const item: Item = row.item;
		if (item.hasBatchNo) {
			if (!row.batchId) throw invalid(`${label}: Batch No is mandatory for item ${item.name}`);
			const batch = await m.findOneBy(Batch, { companyId, id: row.batchId });
			if (!batch || batch.itemId !== item.id)
				throw invalid(`${label}: Batch does not belong to item ${item.name}`);
		} else if (row.batchId) {
			throw invalid(`${label}: Item ${item.name} does not have batches`);
		}
		const serials: string[] = row.serialNos ?? [];
		if (item.hasSerialNo) {
			if (!row.stockQty.eq(serials.length)) {
				throw invalid(
					`${label}: Item ${item.name} needs ${row.stockQty.toString()} serial numbers, ${serials.length} given`,
				);
			}
			const there = await m.find(SerialNo, {
				where: { companyId, itemId: item.id, warehouseId: row.warehouseId, name: In(serials) },
			});
			const found = new Set(there.map((serial) => serial.name));
			const missing = serials.filter((serial) => !found.has(serial));
			if (missing.length) {
				throw invalid(`The Serial No at ${label}: ${missing.join(", ")} is not available in that warehouse.`);
			}
		} else if (serials.length) {
			throw invalid(`${label}: Item ${item.name} does not have serial numbers`);
		}
	}

	// Free stock (balance less what other open lists hold) must cover what these rows take, per item, warehouse and
	// batch; serial numbers held by another open list are not free either.
	private async assertFree(m: EntityManager, doc: Document, rows: Row[], need: Map<string, Decimal>) {
		for (const [k, qty] of need) {
			const [itemId, warehouseId, batchId] = k.split("|");
			const item = rows.find((row) => row.item.id === itemId)!.item as Item;
			const free = (await this.locations(m, doc, item, null, warehouseId)).find(
				(location) => (location.batchId ?? "") === batchId,
			);
			const available = free?.qty ?? ZERO;
			if (qty.gt(available)) {
				const warehouse = await m.findOneByOrFail(Warehouse, { id: warehouseId });
				throw invalid(
					`The picked quantity ${qty.toString()} for the item ${item.name} is greater than available stock ${available.toString()} in the warehouse ${warehouse.name}.`,
				);
			}
		}
		for (const row of rows) {
			if (!row.serialNos?.length) continue;
			const held = await this.heldSerials(m, doc, row.item.id);
			const taken = (row.serialNos as string[]).filter((serial) => held.has(serial));
			if (taken.length) throw invalid(`Serial No ${taken.join(", ")} is already picked on another pick list`);
		}
	}

	// Groups the rows by item, sales order row and UOM and places each group's quantity where stock is free.
	private async locate(m: EntityManager, doc: Document, rows: Row[], parentWarehouseId: string | null) {
		const groups = new Map<string, Row>();
		for (const row of rows) {
			const k = `${row.item.id}|${row.salesOrderItemId ?? ""}|${row.uomId}`;
			const group = groups.get(k);
			if (group) group.stockQty = group.stockQty.plus(row.stockQty);
			else groups.set(k, { ...row });
		}
		const out: Row[] = [];
		const used = new Map<string, Decimal>();
		for (const group of groups.values()) {
			const item: Item = group.item;
			const locations = await this.locations(m, doc, item, parentWarehouseId);
			let pending: Decimal = group.stockQty;
			for (const location of locations) {
				const k = `${item.id}|${key(location.warehouseId, location.batchId)}`;
				const left = location.qty.minus(used.get(k) ?? ZERO);
				if (!pending.gt(0)) break;
				if (!left.gt(0)) continue;
				const take = Decimal.min(left, pending);
				used.set(k, (used.get(k) ?? ZERO).plus(take));
				const offset = location.serialNos ? (used.get(k) ?? ZERO).minus(take).toNumber() : 0;
				out.push({
					...group,
					qty: take.div(group.conversionFactor).toDecimalPlaces(4),
					stockQty: take,
					warehouseId: location.warehouseId,
					batchId: location.batchId,
					serialNos: location.serialNos?.slice(offset, offset + take.toNumber()) ?? null,
					pickedQty: ZERO,
				});
				pending = pending.minus(take);
			}
			if (pending.eq(group.stockQty)) {
				const parent = parentWarehouseId
					? await m.findOneByOrFail(Warehouse, { id: parentWarehouseId })
					: null;
				throw invalid(
					`${item.name} is out of stock in every warehouse${parent ? ` under ${parent.name}` : ""}`,
				);
			}
		}
		return out;
	}

	// Where an item is free to pick, in picking order: batches by earliest expiry (expired ones left out), serial
	// numbers by name, other stock by the warehouse it first arrived in. Only warehouses under the parent, if given.
	private async locations(
		m: EntityManager,
		doc: Document,
		item: Item,
		parentWarehouseId: string | null,
		warehouseId?: string,
	): Promise<Location[]> {
		const companyId = doc.companyId;
		const scope = warehouseId
			? [warehouseId]
			: parentWarehouseId
				? (
						await m.query(
							`WITH RECURSIVE tree AS (SELECT id FROM warehouses WHERE id = $1
							 UNION ALL SELECT w.id FROM warehouses w JOIN tree t ON w."parentWarehouseId" = t.id)
							 SELECT id FROM tree`,
							[parentWarehouseId],
						)
					).map((row: Row) => row.id)
				: null;
		const rows: Row[] = await m.query(
			`SELECT s."warehouseId", ${item.hasBatchNo ? `s."batchId"` : "NULL"} AS "batchId",
				SUM(s."actualQty")::text AS qty, MIN(s.id) AS first, b."expiryDate", b."manufacturingDate", b.name AS batch
			 FROM stock_ledger_entries s LEFT JOIN batches b ON b.id = s."batchId" AND ${item.hasBatchNo ? "true" : "false"}
			 WHERE s."companyId" = $1 AND s."itemId" = $2 AND ($3::uuid[] IS NULL OR s."warehouseId" = ANY($3::uuid[]))
			 GROUP BY s."warehouseId", 2, b."expiryDate", b."manufacturingDate", b.name
			 HAVING SUM(s."actualQty") > 0`,
			[companyId, item.id, scope],
		);
		const held = await this.held(m, doc, item.id);
		const date = today();
		let locations = rows
			.filter((row) => !row.expiryDate || String(row.expiryDate).slice(0, 10) >= date)
			.map((row) => ({
				row,
				warehouseId: row.warehouseId as string,
				batchId: row.batchId as string | null,
				qty: new Decimal(row.qty).minus(held.get(key(row.warehouseId, row.batchId)) ?? ZERO),
				serialNos: null as string[] | null,
			}))
			.filter((location) => location.qty.gt(0));
		locations.sort((a, b) =>
			item.hasBatchNo
				? String(a.row.expiryDate ?? "9999").localeCompare(String(b.row.expiryDate ?? "9999")) ||
					String(a.row.manufacturingDate).localeCompare(String(b.row.manufacturingDate)) ||
					String(a.row.batch).localeCompare(String(b.row.batch))
				: Number(a.row.first) - Number(b.row.first),
		);
		if (item.hasSerialNo) {
			const heldSerials = await this.heldSerials(m, doc, item.id);
			const serials = await m.find(SerialNo, {
				where: { companyId, itemId: item.id },
				order: { name: "ASC" },
			});
			locations = locations
				.map((location) => {
					const free = serials
						.filter(
							(serial) =>
								serial.warehouseId === location.warehouseId &&
								(serial.batchId ?? null) === (location.batchId ?? null) &&
								!heldSerials.has(serial.name),
						)
						.map((serial) => serial.name);
					return { ...location, qty: new Decimal(free.length), serialNos: free };
				})
				.filter((location) => location.qty.gt(0));
		}
		return locations.map(({ warehouseId, batchId, qty, serialNos }) => ({
			warehouseId,
			batchId,
			qty,
			serialNos,
		}));
	}

	// What open pick lists other than this one still hold of an item, per warehouse and batch.
	private async held(m: EntityManager, doc: Document, itemId: string) {
		const rows: Row[] = await m.query(
			`SELECT p."warehouseId", p."batchId", SUM(p."pickedQty" - p."deliveredQty")::text AS qty
			 FROM pick_list_items p JOIN documents d ON d.id = p."parentId"
			 WHERE p."companyId" = $1 AND p."itemId" = $2 AND d.docstatus = 1 AND p."parentId" <> $3
			 AND p."pickedQty" > p."deliveredQty" GROUP BY p."warehouseId", p."batchId"`,
			[doc.companyId, itemId, doc.id],
		);
		return new Map(rows.map((row) => [key(row.warehouseId, row.batchId), new Decimal(row.qty)]));
	}

	private async heldSerials(m: EntityManager, doc: Document, itemId: string) {
		const rows: Row[] = await m.query(
			`SELECT DISTINCT unnest(p."serialNos") AS serial FROM pick_list_items p JOIN documents d ON d.id = p."parentId"
			 WHERE p."companyId" = $1 AND p."itemId" = $2 AND d.docstatus = 1 AND p."parentId" <> $3
			 AND p."pickedQty" > p."deliveredQty"`,
			[doc.companyId, itemId, doc.id],
		);
		return new Set(rows.map((row) => row.serial as string));
	}

	// Picked quantities (blank: the whole row), checked against free stock again, and onto the sales order rows.
	private async submit(m: EntityManager, doc: Document) {
		const { header, children } = await documentRows(m, "Pick List", PICK_LIST_TABLES, doc.id, true);
		const rows = children.items as PickListItem[];
		const items = new Map(
			(await m.find(Item, { where: { id: In(rows.map((row) => row.itemId)) } })).map((item) => [
				item.id,
				item,
			]),
		);
		const need = new Map<string, Decimal>();
		for (const [index, row] of rows.entries()) {
			const label = `Row ${index + 1}`;
			if (!row.warehouseId) throw invalid(`${label}: Warehouse is required`);
			if (row.pickedQty.isZero()) row.pickedQty = row.stockQty;
			if (row.pickedQty.gt(row.stockQty))
				throw invalid(`${label}: Picked Qty cannot be more than the row's quantity`);
			const k = `${row.itemId}|${key(row.warehouseId, row.batchId)}`;
			need.set(k, (need.get(k) ?? ZERO).plus(row.pickedQty));
		}
		await this.assertFree(
			m,
			doc,
			rows.map((row) => ({ ...row, item: items.get(row.itemId) })),
			need,
		);
		await m.save(PickListItem, rows);
		if (header.purpose === "Delivery") await this.pickOnOrders(m, header.customerId, rows, 1);
	}

	private async cancel(m: EntityManager, doc: Document) {
		const { header, children } = await documentRows(m, "Pick List", PICK_LIST_TABLES, doc.id, true);
		const rows = children.items as PickListItem[];
		if (rows.some((row) => row.deliveredQty.gt(0))) {
			throw invalid(`Cannot cancel Pick List ${doc.name}: part of it has been delivered or transferred`);
		}
		if (header.purpose === "Delivery") await this.pickOnOrders(m, header.customerId, rows, -1);
	}

	// Sales order rows' picked quantity, never past what was ordered.
	private async pickOnOrders(m: EntityManager, customerId: string, rows: PickListItem[], direction: 1 | -1) {
		for (const [index, row] of rows.entries()) {
			if (!row.salesOrderItemId) continue;
			const item = await m.findOneByOrFail(Item, { id: row.itemId });
			const ordered = await m.findOneOrFail(SalesOrderItem, {
				where: { id: row.salesOrderItemId },
				lock: { mode: "pessimistic_write" },
			});
			if (direction === 1) {
				const { orderDoc } = await this.orderRow(
					m,
					row.companyId,
					customerId,
					item,
					ordered.id,
					`Row ${index + 1}`,
				);
				ordered.pickedQty = ordered.pickedQty.plus(row.pickedQty);
				if (ordered.pickedQty.gt(ordered.stockQty)) {
					throw invalid(
						`You are picking more than required quantity for the item ${item.name}. Check if there is any other pick list created for the sales order ${orderDoc.name}.`,
					);
				}
			} else {
				ordered.pickedQty = Decimal.max(ordered.pickedQty.minus(row.pickedQty), 0);
			}
			await m.save(SalesOrderItem, ordered);
		}
	}

	// A delivery note's or stock entry's rows deliver (or transfer) their pick list rows, never past what was picked.
	async applyMoved(
		m: EntityManager,
		companyId: string,
		rows: { pickListItemId: string | null; itemId: string; qty: Decimal }[],
		direction: 1 | -1,
	) {
		for (const [index, row] of rows.entries()) {
			if (!row.pickListItemId) continue;
			const label = `Row ${index + 1}`;
			const picked = await m.findOne(PickListItem, {
				where: { companyId, id: row.pickListItemId },
				lock: { mode: "pessimistic_write" },
			});
			const pickDoc = picked ? await m.findOneByOrFail(Document, { id: picked.parentId }) : null;
			if (!picked || !pickDoc) throw invalid(`${label}: Pick List row does not exist`);
			if (direction === 1) {
				if (pickDoc.docstatus !== 1) throw invalid(`${label}: Pick List ${pickDoc.name} is not submitted`);
				if (picked.itemId !== row.itemId) throw invalid(`${label}: the Pick List row is for another item`);
			}
			picked.deliveredQty = picked.deliveredQty.plus(row.qty.mul(direction));
			if (picked.deliveredQty.gt(picked.pickedQty)) {
				throw invalid(
					`${label}: only ${picked.pickedQty.minus(picked.deliveredQty).plus(row.qty).toString()} is left on Pick List ${pickDoc.name}`,
				);
			}
			if (picked.deliveredQty.lt(0)) picked.deliveredQty = ZERO;
			await m.save(PickListItem, picked);
		}
	}

	// A pick list from a sales order: what is left to pick of its stock rows.
	async fromSalesOrder(m: EntityManager, source: Document) {
		if (source.docstatus !== 1) throw invalid(`Sales Order ${source.name} is not submitted`);
		const order = await m.findOneByOrFail(SalesOrder, { id: source.id });
		if (order.onHold || order.closed) {
			throw invalid(`Sales Order ${source.name} is ${order.onHold ? "on hold" : "closed"}`);
		}
		const rows = await m.find(SalesOrderItem, { where: { parentId: source.id }, order: { idx: "ASC" } });
		const stock = new Set(
			(await m.find(Item, { where: { id: In(rows.map((row) => row.itemId)), isStockItem: true } })).map(
				(item) => item.id,
			),
		);
		const items = rows
			.filter((row) => stock.has(row.itemId))
			.map((row) => ({ row, left: row.stockQty.minus(row.deliveredQty).minus(row.pickedQty) }))
			.filter(({ left }) => left.gt(0))
			.map(({ row, left }) => ({
				itemId: row.itemId,
				qty: left.div(row.conversionFactor).toDecimalPlaces(4, Decimal.ROUND_DOWN).toString(),
				uomId: row.uomId,
				salesOrderItemId: row.id,
			}));
		if (!items.length) throw invalid(`Sales Order ${source.name} has nothing left to pick`);
		return { body: { purpose: "Delivery", customerId: order.customerId, items } };
	}

	// What is left to move on a submitted pick list: its rows with the picked quantity not yet delivered/transferred.
	async remaining(m: EntityManager, source: Document, purpose: string) {
		if (source.docstatus !== 1) throw invalid(`Pick List ${source.name} is not submitted`);
		const { header, children } = await documentRows(m, "Pick List", PICK_LIST_TABLES, source.id);
		if (header.purpose !== purpose) throw invalid(`Pick List ${source.name} is for ${header.purpose}`);
		const rows = (children.items as PickListItem[])
			.map((row) => ({ row, left: row.pickedQty.minus(row.deliveredQty) }))
			.filter(({ left }) => left.gt(0));
		if (!rows.length) throw invalid(`Everything on Pick List ${source.name} has been moved`);
		const out: { row: PickListItem; left: Decimal; serialNos: string[] }[] = [];
		for (const { row, left } of rows) {
			// Serial numbers still in the picked warehouse are the ones left to move.
			const serialNos = row.serialNos?.length
				? (
						await m.find(SerialNo, {
							where: { companyId: row.companyId, warehouseId: row.warehouseId!, name: In(row.serialNos) },
							order: { name: "ASC" },
						})
					).map((serial) => serial.name)
				: [];
			out.push({ row, left, serialNos });
		}
		return { header, rows: out };
	}

	// A material transfer of what is left on a Material Transfer pick list, into the warehouse given.
	async stockEntryFrom(m: EntityManager, source: Document, toWarehouseId?: string) {
		const { rows } = await this.remaining(m, source, "Material Transfer");
		if (!toWarehouseId) throw invalid("Choose the warehouse to transfer the picked stock to");
		return {
			body: {
				purpose: "Material Transfer",
				postingDate: today(),
				toWarehouseId,
				items: rows.map(({ row, left, serialNos }) => ({
					itemId: row.itemId,
					sWarehouseId: row.warehouseId,
					tWarehouseId: toWarehouseId,
					qty: left.toString(),
					uomId: null,
					batchId: row.batchId,
					serialNos,
					pickListItemId: row.id,
				})),
			},
		};
	}

	// A delivery note of what is left on a Delivery pick list: each order row's terms (from the order's own mapping),
	// with the pick list's warehouse, batch, serial numbers and quantity.
	async deliveryNoteFrom(
		m: EntityManager,
		source: Document,
		fromOrder: (order: Document) => Promise<{ body: Row }>,
	) {
		const { rows } = await this.remaining(m, source, "Delivery");
		const orderIds = new Map<string, string>();
		for (const { row } of rows) {
			const ordered = await m.findOneByOrFail(SalesOrderItem, { id: row.salesOrderItemId! });
			orderIds.set(row.id, ordered.parentId);
		}
		const mapped = new Map<string, { body: Row }>();
		for (const orderId of new Set(orderIds.values())) {
			mapped.set(orderId, await fromOrder(await m.findOneByOrFail(Document, { id: orderId })));
		}
		const terms = new Map<string, Row>();
		for (const { body } of mapped.values()) {
			for (const item of body.items as Row[]) terms.set(item.salesOrderItemId, item);
		}
		const first = mapped.values().next().value!.body;
		return {
			body: {
				...first,
				items: rows.map(({ row, left, serialNos }) => {
					const term = terms.get(row.salesOrderItemId!);
					if (!term) throw invalid(`The sales order row of ${row.itemId} is fully delivered`);
					return {
						...term,
						qty: left.div(row.conversionFactor).toDecimalPlaces(4).toString(),
						uomId: row.uomId,
						warehouseId: row.warehouseId,
						batchId: row.batchId,
						serialNos,
						pickListItemId: row.id,
					};
				}),
			},
		};
	}
}

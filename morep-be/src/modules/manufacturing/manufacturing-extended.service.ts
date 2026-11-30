import { Injectable } from "@nestjs/common";
import { manufacturingSchemas, type ManufacturingExtendedDoctype } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { roundMoney } from "../../core/money";
import { MaterialRequest, MaterialRequestItem } from "../buying/entities/buying.entity";
import { Company } from "../company/entities/company.entity";
import { DocumentHandler, DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { GlLedgerService } from "../platform/gl-ledger.service";
import { StockLedgerService } from "../platform/stock-ledger.service";
import { Customer, Item, Supplier, Warehouse } from "../setup/entities/masters.entity";
import { LedgerChecksService } from "../setup/ledger-checks.service";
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
import { GlLines } from "../transactions/gl-lines";
import { TransactionsService } from "../transactions/transactions.service";
import {
	BlanketOrder,
	BlanketOrderItem,
	BomItem,
	MasterProductionSchedule,
	MasterProductionScheduleItem,
	SalesForecast,
	SalesForecastItem,
	SubcontractingOrder,
	SubcontractingOrderItem,
	SubcontractingOrderSuppliedItem,
	SubcontractingReceipt,
	SubcontractingReceiptItem,
	SubcontractingReceiptSuppliedItem,
} from "./entities/manufacturing.entity";
import { ManufacturingDocumentsService } from "./manufacturing-documents.service";

const invalid = (message: string) => new BusinessRuleException(message);
const qty4 = (value: Decimal) => value.toDecimalPlaces(4);

export const MANUFACTURING_EXTENDED_TABLES: Record<ManufacturingExtendedDoctype, DoctypeTables> = {
	"Subcontracting Order": {
		header: SubcontractingOrder,
		children: { items: SubcontractingOrderItem, suppliedItems: SubcontractingOrderSuppliedItem },
		series: "SC-ORD",
	},
	"Subcontracting Receipt": {
		header: SubcontractingReceipt,
		children: { items: SubcontractingReceiptItem, suppliedItems: SubcontractingReceiptSuppliedItem },
		series: "MAT-SCR",
	},
	"Blanket Order": { header: BlanketOrder, children: { items: BlanketOrderItem }, series: "MFG-BLR" },
	"Sales Forecast": { header: SalesForecast, children: { items: SalesForecastItem }, series: "SAL-FCST" },
	"Master Production Schedule": {
		header: MasterProductionSchedule,
		children: { items: MasterProductionScheduleItem },
		series: "MPS",
	},
};

// Subcontracting, blanket orders, sales forecasts and the master production schedule (ERPNext's subcontracting_order,
// subcontracting_receipt, blanket_order, sales_forecast and master_production_schedule), and the BOM Update Tool.
@Injectable()
export class ManufacturingExtendedService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly documents: ManufacturingDocumentsService,
		private readonly transactions: TransactionsService,
		private readonly stock: StockLedgerService,
		private readonly gl: GlLedgerService,
		private readonly checks: LedgerChecksService,
	) {}

	store(doctype: ManufacturingExtendedDoctype): DocumentStore {
		return {
			save: (m, doc, body) => this.save(m, doctype, doc, body),
			load: (m, doc) => this.load(m, doctype, doc),
			copy: (m, from, to) =>
				copyDocument(m, doctype, MANUFACTURING_EXTENDED_TABLES[doctype], from, to, {
					row: (row) => ({
						...(row.receivedQty !== undefined ? { receivedQty: ZERO } : {}),
						...(row.suppliedQty !== undefined ? { suppliedQty: ZERO, consumedQty: ZERO } : {}),
						...(row.orderedQty !== undefined ? { orderedQty: ZERO } : {}),
					}),
				}),
		};
	}

	handler(doctype: ManufacturingExtendedDoctype): DocumentHandler {
		const none = async () => undefined;
		switch (doctype) {
			case "Subcontracting Order":
				return {
					onSubmit: async (m, doc) => {
						const order = await m.findOneByOrFail(SubcontractingOrder, { id: doc.id });
						const supplier = await m.findOneByOrFail(Supplier, { id: order.supplierId });
						if (supplier.disabled) throw invalid(`Supplier ${supplier.name} is disabled`);
					},
					onCancel: (m, doc) =>
						this.refuse(
							m,
							`SELECT d.name FROM subcontracting_receipts r JOIN documents d ON d.id = r.id
							 WHERE r."subcontractingOrderId" = $1 AND d.docstatus = 1
							 UNION ALL SELECT d.name FROM stock_entries s JOIN documents d ON d.id = s.id
							 WHERE s."subcontractingOrderId" = $1 AND d.docstatus = 1 LIMIT 1`,
							doc,
						),
				};
			case "Subcontracting Receipt":
				return {
					onSubmit: (m, doc) => this.receive(m, doc, 1),
					onCancel: (m, doc) => this.receive(m, doc, -1),
				};
			case "Blanket Order":
				return {
					onSubmit: none,
					onCancel: (m, doc) =>
						this.refuse(
							m,
							`SELECT d.name FROM sales_order_items i JOIN documents d ON d.id = i."parentId"
							 WHERE i."blanketOrderId" = $1 AND d.docstatus = 1
							 UNION ALL SELECT d.name FROM purchase_order_items i JOIN documents d ON d.id = i."parentId"
							 WHERE i."blanketOrderId" = $1 AND d.docstatus = 1 LIMIT 1`,
							doc,
						),
				};
			default:
				return { onSubmit: none, onCancel: none };
		}
	}

	private async refuse(m: EntityManager, sql: string, doc: Document) {
		const [row] = await m.query(sql, [doc.id]);
		if (row) throw invalid(`Cannot cancel ${doc.doctype} ${doc.name}: ${row.name} is made against it`);
	}

	async status(doctype: ManufacturingExtendedDoctype, docstatus: number, header: Row | null, items: Row[]) {
		if (docstatus === 2) return "Cancelled";
		if (docstatus === 0 || !header) return "Draft";
		if (doctype === "Subcontracting Order") {
			const received = items.reduce((sum, row) => sum.plus(row.receivedQty), ZERO);
			const total = items.reduce((sum, row) => sum.plus(row.qty), ZERO);
			return received.isZero() ? "Open" : received.gte(total) ? "Completed" : "Partially Received";
		}
		if (doctype === "Blanket Order") return header.toDate < today() ? "Expired" : "Submitted";
		return "Submitted";
	}

	async summaries(doctype: ManufacturingExtendedDoctype, docs: Document[]): Promise<Row[]> {
		const m = this.dataSource.manager;
		const tables = MANUFACTURING_EXTENDED_TABLES[doctype];
		const ids = docs.map((doc) => doc.id);
		const headers: Row[] = ids.length ? await m.find(tables.header, { where: { id: In(ids) } }) : [];
		const rows: Row[] = ids.length
			? await m.find(tables.children.items, { where: { parentId: In(ids) } })
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		return Promise.all(
			docs.map(async (doc) => {
				const header = byId.get(doc.id) ?? null;
				return {
					...doc,
					status: await this.status(
						doctype,
						doc.docstatus,
						header,
						rows.filter((row) => row.parentId === doc.id),
					),
					date: header?.transactionDate ?? header?.postingDate ?? header?.fromDate ?? null,
				};
			}),
		);
	}

	async load(m: EntityManager, doctype: ManufacturingExtendedDoctype, doc: Document): Promise<Row | null> {
		const tables = MANUFACTURING_EXTENDED_TABLES[doctype];
		const header = await m.findOne(tables.header, { where: { id: doc.id } });
		if (!header) return null;
		const { children } = await documentRows(m, doctype, tables, doc.id);
		return {
			...bodyOf(header, children),
			status: await this.status(doctype, doc.docstatus, header, children.items),
		};
	}

	private async save(m: EntityManager, doctype: ManufacturingExtendedDoctype, doc: Document, body: unknown) {
		const parsed = manufacturingSchemas[doctype].safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const prepared =
			doctype === "Subcontracting Order"
				? await this.prepareOrder(m, company, input)
				: doctype === "Subcontracting Receipt"
					? await this.prepareReceipt(m, company, input)
					: doctype === "Blanket Order"
						? await this.prepareBlanket(m, company, input)
						: doctype === "Sales Forecast"
							? await this.prepareForecast(m, company, input)
							: await this.prepareSchedule(m, company, input);
		await writeDocument(m, MANUFACTURING_EXTENDED_TABLES[doctype], doc, prepared.header, prepared.children);
	}

	private async warehouse(m: EntityManager, company: Company, id: string, label: string) {
		const warehouse = await m.findOneBy(Warehouse, { companyId: company.id, id });
		if (!warehouse) throw invalid(`${label}: Warehouse does not exist`);
		if (warehouse.isGroup) throw invalid(`${label}: Warehouse ${warehouse.name} is a group warehouse`);
		return warehouse;
	}

	private async item(m: EntityManager, company: Company, id: string, label: string) {
		const item = await m.findOneBy(Item, { companyId: company.id, id });
		if (!item) throw invalid(`${label}: Item does not exist`);
		if (item.disabled) throw invalid(`${label}: Item ${item.name} is disabled`);
		return item;
	}

	// Subcontracting Order

	private async prepareOrder(m: EntityManager, company: Company, input: Row) {
		const supplier = await m.findOneBy(Supplier, { companyId: company.id, id: input.supplierId });
		if (!supplier) throw invalid("Supplier does not exist");
		if (supplier.disabled) throw invalid(`Supplier ${supplier.name} is disabled`);
		await this.warehouse(m, company, input.supplierWarehouseId, "Supplier Warehouse");
		const items: Row[] = [];
		const supplied = new Map<string, Decimal>();
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const item = await this.item(m, company, row.itemId, label);
			if (!item.isStockItem) throw invalid(`${label}: Item ${item.name} is not a stock item`);
			const qty = dec(row.qty);
			if (!qty.gt(0)) throw invalid(`${label}: Quantity must be greater than zero`);
			const bomId = row.bomId ?? (await this.documents.defaultBom(m, company.id, item.id));
			if (!bomId) throw invalid(`${label}: No default BOM found for item ${item.name}`);
			const { bom, doc } = await this.documents.submittedBom(m, company, bomId);
			if (bom.itemId !== item.id)
				throw invalid(`${label}: BOM ${doc.name} does not belong to Item ${item.name}`);
			await this.warehouse(m, company, row.warehouseId, label);
			const rate = dec(row.rate);
			items.push({
				itemId: item.id,
				bomId,
				qty,
				rate,
				amount: roundMoney(qty.mul(rate)),
				warehouseId: row.warehouseId,
				receivedQty: ZERO,
			});
			for (const raw of await this.documents.explode(m, bomId, qty, false)) {
				supplied.set(raw.itemId, (supplied.get(raw.itemId) ?? ZERO).plus(raw.qty));
			}
		}
		const sources = new Map((input.suppliedItems as Row[]).map((row) => [row.itemId, row.sourceWarehouseId]));
		const suppliedItems: Row[] = [];
		for (const [itemId, requiredQty] of supplied) {
			const source = sources.get(itemId) ?? null;
			if (source) await this.warehouse(m, company, source, "Supplied items");
			suppliedItems.push({
				itemId,
				sourceWarehouseId: source,
				requiredQty: qty4(requiredQty),
				suppliedQty: ZERO,
				consumedQty: ZERO,
			});
		}
		return {
			header: {
				supplierId: supplier.id,
				transactionDate: input.transactionDate,
				supplierWarehouseId: input.supplierWarehouseId,
				totalAmount: items.reduce((sum, row) => sum.plus(row.amount), ZERO),
			},
			children: { items, suppliedItems },
		};
	}

	// A Send to Subcontractor's rows add to what the order's materials have been supplied (never past what is needed).
	async supply(
		m: EntityManager,
		orderId: string,
		rows: { itemId: string; transferQty: Decimal }[],
		direction: 1 | -1,
	) {
		const supplied = await m.find(SubcontractingOrderSuppliedItem, {
			where: { parentId: orderId },
			lock: { mode: "pessimistic_write" },
		});
		const order = await m.findOneByOrFail(Document, { id: orderId });
		for (const row of rows) {
			const line = supplied.find((entry) => entry.itemId === row.itemId);
			if (!line) {
				const item = await m.findOneByOrFail(Item, { id: row.itemId });
				throw invalid(`Item ${item.name} is not supplied for Subcontracting Order ${order.name}`);
			}
			line.suppliedQty = line.suppliedQty.plus(row.transferQty.mul(direction));
			if (direction === 1 && line.suppliedQty.gt(line.requiredQty)) {
				const item = await m.findOneByOrFail(Item, { id: row.itemId });
				throw invalid(
					`Cannot supply more ${item.name} than Subcontracting Order ${order.name} needs (${line.requiredQty.toString()})`,
				);
			}
		}
		await m.save(SubcontractingOrderSuppliedItem, supplied);
	}

	// A Send to Subcontractor for what is left to supply.
	async sendFromOrder(m: EntityManager, source: Document) {
		if (source.docstatus !== 1) throw invalid(`Subcontracting Order ${source.name} is not submitted`);
		const order = await m.findOneByOrFail(SubcontractingOrder, { id: source.id });
		const supplied = await m.find(SubcontractingOrderSuppliedItem, {
			where: { parentId: order.id },
			order: { idx: "ASC" },
		});
		const items = supplied
			.map((row) => ({ row, left: row.requiredQty.minus(row.suppliedQty) }))
			.filter(({ left }) => left.gt(0))
			.map(({ row, left }) => ({
				itemId: row.itemId,
				sWarehouseId: row.sourceWarehouseId,
				tWarehouseId: order.supplierWarehouseId,
				qty: left.toString(),
			}));
		if (!items.length) throw invalid(`Everything for Subcontracting Order ${source.name} has been supplied`);
		return {
			body: {
				purpose: "Send to Subcontractor",
				postingDate: today(),
				subcontractingOrderId: order.id,
				toWarehouseId: order.supplierWarehouseId,
				items,
			},
		};
	}

	// Subcontracting Receipt

	private async prepareReceipt(m: EntityManager, company: Company, input: Row) {
		const order = await m.findOneBy(SubcontractingOrder, {
			companyId: company.id,
			id: input.subcontractingOrderId,
		});
		const orderDoc = order ? await m.findOneByOrFail(Document, { id: order.id }) : null;
		if (!order || !orderDoc) throw invalid("Subcontracting Order does not exist");
		if (orderDoc.docstatus !== 1) throw invalid(`Subcontracting Order ${orderDoc.name} is not submitted`);
		await this.transactions.fiscalYear(m, company, input.postingDate);
		if (input.postingDate > today()) throw invalid("Posting Date cannot be a future date");
		const items: Row[] = [];
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const ordered = await m.findOneBy(SubcontractingOrderItem, { parentId: order.id, id: row.orderItemId });
			if (!ordered) throw invalid(`${label}: the row is not on Subcontracting Order ${orderDoc.name}`);
			const qty = dec(row.qty);
			if (!qty.gt(0)) throw invalid(`${label}: Quantity must be greater than zero`);
			const left = ordered.qty.minus(ordered.receivedQty);
			if (qty.gt(left))
				throw invalid(
					`${label}: only ${left.toString()} is left to receive on Subcontracting Order ${orderDoc.name}`,
				);
			const warehouseId = row.warehouseId ?? ordered.warehouseId;
			await this.warehouse(m, company, warehouseId, label);
			items.push({
				orderItemId: ordered.id,
				itemId: ordered.itemId,
				qty,
				warehouseId,
				rmCostPerQty: ZERO,
				serviceCostPerQty: ordered.rate,
				amount: ZERO,
			});
		}
		return {
			header: { subcontractingOrderId: order.id, postingDate: input.postingDate, totalAmount: ZERO },
			children: { items, suppliedItems: [] },
		};
	}

	// Submit: each row consumes its share of the supplied materials at the supplier (FIFO) and receives the finished
	// goods at that value plus the service, which is credited to the operating cost account. Cancel reverses it.
	private async receive(m: EntityManager, doc: Document, direction: 1 | -1) {
		const tables = MANUFACTURING_EXTENDED_TABLES["Subcontracting Receipt"];
		const { header, children } = await documentRows(m, "Subcontracting Receipt", tables, doc.id, true);
		const rows = children.items as SubcontractingReceiptItem[];
		const order = await m.findOneByOrFail(SubcontractingOrder, { id: header.subcontractingOrderId });
		const orderRows = await m.find(SubcontractingOrderItem, {
			where: { parentId: order.id },
			lock: { mode: "pessimistic_write" },
		});
		const supplied = await m.find(SubcontractingOrderSuppliedItem, {
			where: { parentId: order.id },
			lock: { mode: "pessimistic_write" },
		});
		if (direction === -1) {
			await this.gl.reverse(doc.companyId, doc.name, m);
			await this.stock.reverse(doc.companyId, doc.name, m);
			for (const row of rows) {
				const ordered = orderRows.find((entry) => entry.id === row.orderItemId)!;
				ordered.receivedQty = ordered.receivedQty.minus(row.qty);
			}
			for (const line of children.suppliedItems as SubcontractingReceiptSuppliedItem[]) {
				const entry = supplied.find((item) => item.itemId === line.itemId);
				if (entry) entry.consumedQty = entry.consumedQty.minus(line.qty);
			}
			await m.save(SubcontractingOrderItem, orderRows);
			await m.save(SubcontractingOrderSuppliedItem, supplied);
			return;
		}
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		await this.checks.fiscalYear(m, company.id, header.postingDate);
		const consumed = new Map<string, Decimal>();
		const lines = new GlLines();
		let total = ZERO;
		const consumedRows: Row[] = [];
		for (const row of rows) {
			const ordered = orderRows.find((entry) => entry.id === row.orderItemId)!;
			ordered.receivedQty = ordered.receivedQty.plus(row.qty);
			if (ordered.receivedQty.gt(ordered.qty))
				throw invalid(
					`Subcontracting Order ${(await m.findOneByOrFail(Document, { id: order.id })).name} has no more of that item to receive`,
				);
			const needs = await this.documents.explode(m, ordered.bomId, row.qty, false);
			let materials = ZERO;
			for (const need of needs) {
				const line = supplied.find((entry) => entry.itemId === need.itemId);
				const item = await m.findOneByOrFail(Item, { id: need.itemId });
				if (!line || line.suppliedQty.minus(line.consumedQty).lt(need.qty)) {
					throw invalid(`Not enough ${item.name} has been supplied to the subcontractor for this receipt`);
				}
				line.consumedQty = line.consumedQty.plus(need.qty);
				const [issued] = await this.stock.post(
					{
						companyId: doc.companyId,
						voucherNo: doc.name,
						voucherType: "Subcontracting Receipt",
						postingDate: header.postingDate,
						lines: [{ itemId: need.itemId, warehouseId: order.supplierWarehouseId, qty: need.qty.neg() }],
					},
					m,
				);
				const value = issued.stockValueDifference.neg();
				materials = materials.plus(value);
				consumed.set(need.itemId, (consumed.get(need.itemId) ?? ZERO).plus(need.qty));
				consumedRows.push({ itemId: need.itemId, qty: need.qty, amount: value });
				lines.add(company.defaultInventoryAccountId, value.neg(), null, {}, "default inventory account");
			}
			const service = roundMoney(row.qty.mul(row.serviceCostPerQty));
			const amount = materials.plus(service);
			const [received] = await this.stock.post(
				{
					companyId: doc.companyId,
					voucherNo: doc.name,
					voucherType: "Subcontracting Receipt",
					postingDate: header.postingDate,
					lines: [{ itemId: row.itemId, warehouseId: row.warehouseId, qty: row.qty, value: amount }],
				},
				m,
			);
			lines.add(
				company.defaultInventoryAccountId,
				received.stockValueDifference,
				null,
				{},
				"default inventory account",
			);
			lines.add(
				company.defaultOperatingCostAccountId,
				service.neg(),
				null,
				{},
				"default operating cost account",
			);
			Object.assign(row, { rmCostPerQty: materials.div(row.qty).toDecimalPlaces(4), amount });
			total = total.plus(amount);
		}
		await m.save(SubcontractingReceiptItem, rows);
		await m.save(SubcontractingOrderItem, orderRows);
		await m.save(SubcontractingOrderSuppliedItem, supplied);
		await m.delete(SubcontractingReceiptSuppliedItem, { parentId: doc.id });
		if (consumedRows.length) {
			await m.insert(
				SubcontractingReceiptSuppliedItem,
				consumedRows.map((row, index) => ({
					...row,
					companyId: doc.companyId,
					parentId: doc.id,
					idx: index + 1,
				})),
			);
		}
		await m.update(SubcontractingReceipt, { id: doc.id }, { totalAmount: total });
		const gl = await lines.toGl(m, company);
		if (gl.length) {
			await this.gl.post(
				{
					companyId: doc.companyId,
					voucherNo: doc.name,
					voucherType: "Subcontracting Receipt",
					postingDate: header.postingDate,
					currency: company.currency,
					lines: gl,
				},
				m,
			);
		}
	}

	// A receipt of what is left to receive on a submitted order.
	async receiptFromOrder(m: EntityManager, source: Document) {
		if (source.docstatus !== 1) throw invalid(`Subcontracting Order ${source.name} is not submitted`);
		const rows = await m.find(SubcontractingOrderItem, {
			where: { parentId: source.id },
			order: { idx: "ASC" },
		});
		const items = rows
			.filter((row) => row.qty.gt(row.receivedQty))
			.map((row) => ({
				orderItemId: row.id,
				qty: row.qty.minus(row.receivedQty).toString(),
				warehouseId: row.warehouseId,
			}));
		if (!items.length) throw invalid(`Subcontracting Order ${source.name} is fully received`);
		return { body: { subcontractingOrderId: source.id, postingDate: today(), items } };
	}

	// Blanket Order

	private async prepareBlanket(m: EntityManager, company: Company, input: Row) {
		const selling = input.blanketOrderType === "Selling";
		if (selling) {
			if (
				!input.customerId ||
				!(await m.existsBy(Customer, { companyId: company.id, id: input.customerId }))
			) {
				throw invalid("Customer is required for a Selling blanket order");
			}
		} else if (
			!input.supplierId ||
			!(await m.existsBy(Supplier, { companyId: company.id, id: input.supplierId }))
		) {
			throw invalid("Supplier is required for a Purchasing blanket order");
		}
		if (input.toDate < input.fromDate) throw invalid("To Date cannot be before From Date");
		const seen = new Set<string>();
		const items: Row[] = [];
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const item = await this.item(m, company, row.itemId, label);
			if (seen.has(item.id)) throw invalid(`${label}: Item ${item.name} is listed twice`);
			seen.add(item.id);
			const qty = dec(row.qty);
			if (!qty.gt(0)) throw invalid(`${label}: Quantity must be greater than zero`);
			items.push({ itemId: item.id, qty, rate: dec(row.rate), orderedQty: ZERO });
		}
		return {
			header: {
				blanketOrderType: input.blanketOrderType,
				customerId: selling ? input.customerId : null,
				supplierId: selling ? null : input.supplierId,
				fromDate: input.fromDate,
				toDate: input.toDate,
			},
			children: { items },
		};
	}

	// The blanket order row a sales or purchase order row draws on: a submitted blanket order of the same kind,
	// party and item, current on the order's date. Returns its rate (for a blank one).
	async blanketRow(
		m: EntityManager,
		companyId: string,
		blanketOrderId: string,
		side: { type: "Selling" | "Purchasing"; partyId: string; date: string },
		itemId: string,
		label: string,
	) {
		const blanket = await m.findOneBy(BlanketOrder, { companyId, id: blanketOrderId });
		const doc = blanket ? await m.findOneByOrFail(Document, { id: blanket.id }) : null;
		if (!blanket || !doc) throw invalid(`${label}: Blanket Order does not exist`);
		if (doc.docstatus !== 1) throw invalid(`${label}: Blanket Order ${doc.name} is not submitted`);
		const party = side.type === "Selling" ? blanket.customerId : blanket.supplierId;
		if (blanket.blanketOrderType !== side.type || party !== side.partyId) {
			throw invalid(
				`${label}: Blanket Order ${doc.name} is for another ${side.type === "Selling" ? "customer" : "supplier"}`,
			);
		}
		if (side.date < blanket.fromDate || side.date > blanket.toDate) {
			throw invalid(`${label}: the order date is outside Blanket Order ${doc.name}'s dates`);
		}
		const row = await m.findOneBy(BlanketOrderItem, { parentId: blanket.id, itemId });
		if (!row) throw invalid(`${label}: the item is not on Blanket Order ${doc.name}`);
		return row;
	}

	// Submitting a sales or purchase order adds its rows to their blanket orders' ordered qty (never past it).
	async orderBlanket(
		m: EntityManager,
		rows: { blanketOrderId?: string | null; itemId: string; stockQty: Decimal }[],
		direction: 1 | -1,
	) {
		for (const row of rows) {
			if (!row.blanketOrderId) continue;
			const line = await m.findOneOrFail(BlanketOrderItem, {
				where: { parentId: row.blanketOrderId, itemId: row.itemId },
				lock: { mode: "pessimistic_write" },
			});
			line.orderedQty = line.orderedQty.plus(row.stockQty.mul(direction));
			if (direction === 1 && line.orderedQty.gt(line.qty)) {
				const [doc, item] = await Promise.all([
					m.findOneByOrFail(Document, { id: row.blanketOrderId }),
					m.findOneByOrFail(Item, { id: row.itemId }),
				]);
				throw invalid(
					`Ordered quantity ${line.orderedQty.toString()} of ${item.name} cannot be more than ${line.qty.toString()} on Blanket Order ${doc.name}`,
				);
			}
			line.orderedQty = Decimal.max(line.orderedQty, 0);
			await m.save(BlanketOrderItem, line);
		}
	}

	// A sales or purchase order of what is left on a blanket order.
	async orderFromBlanket(
		m: EntityManager,
		source: Document,
		target: "Sales Order" | "Purchase Order",
		setWarehouseId?: string,
	) {
		if (source.docstatus !== 1) throw invalid(`Blanket Order ${source.name} is not submitted`);
		const blanket = await m.findOneByOrFail(BlanketOrder, { id: source.id });
		if ((target === "Sales Order") !== (blanket.blanketOrderType === "Selling")) {
			throw invalid(`Blanket Order ${source.name} is a ${blanket.blanketOrderType} blanket order`);
		}
		const rows = await m.find(BlanketOrderItem, { where: { parentId: blanket.id }, order: { idx: "ASC" } });
		const items = rows
			.filter((row) => row.qty.gt(row.orderedQty))
			.map((row) => ({
				itemId: row.itemId,
				qty: row.qty.minus(row.orderedQty).toString(),
				rate: row.rate.toString(),
				blanketOrderId: blanket.id,
			}));
		if (!items.length) throw invalid(`Everything on Blanket Order ${source.name} has been ordered`);
		const date = today() < blanket.fromDate ? blanket.fromDate : today();
		return {
			body:
				target === "Sales Order"
					? {
							customerId: blanket.customerId,
							transactionDate: date,
							deliveryDate: date,
							ignorePricingRule: true,
							setWarehouseId,
							items,
						}
					: {
							supplierId: blanket.supplierId,
							transactionDate: date,
							scheduleDate: date,
							setWarehouseId,
							items,
						},
		};
	}

	// Sales Forecast and Master Production Schedule

	private async prepareForecast(m: EntityManager, company: Company, input: Row) {
		if (input.toDate < input.fromDate) throw invalid("To Date cannot be before From Date");
		if (input.warehouseId) await this.warehouse(m, company, input.warehouseId, "Warehouse");
		const items: Row[] = [];
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const item = await this.item(m, company, row.itemId, label);
			if (!item.isStockItem) throw invalid(`${label}: Item ${item.name} is not a stock item`);
			if (row.deliveryDate < input.fromDate || row.deliveryDate > input.toDate) {
				throw invalid(`${label}: Delivery Date must be within the forecast's dates`);
			}
			const qty = dec(row.forecastQty);
			if (!qty.gt(0)) throw invalid(`${label}: Forecast Qty must be greater than zero`);
			items.push({ itemId: item.id, deliveryDate: row.deliveryDate, forecastQty: qty });
		}
		return {
			header: { fromDate: input.fromDate, toDate: input.toDate, warehouseId: input.warehouseId },
			children: { items },
		};
	}

	// Per item with a default BOM and date in the period: what submitted sales orders still have to deliver, what
	// submitted forecasts expect, and the larger of the two to make.
	private async prepareSchedule(m: EntityManager, company: Company, input: Row) {
		if (input.toDate < input.fromDate) throw invalid("To Date cannot be before From Date");
		if (input.warehouseId) await this.warehouse(m, company, input.warehouseId, "Warehouse");
		const rows: Row[] = await m.query(
			`SELECT "itemId", date::text AS date, SUM(so)::text AS so, SUM(fc)::text AS fc FROM (
				SELECT i."itemId", COALESCE(i."deliveryDate", o."deliveryDate") AS date,
					GREATEST(i."stockQty" - i."deliveredQty", 0) AS so, 0 AS fc
				FROM sales_order_items i JOIN sales_orders o ON o.id = i."parentId" JOIN documents d ON d.id = o.id
				WHERE o."companyId" = $1 AND d.docstatus = 1 AND NOT o.closed
				UNION ALL
				SELECT f."itemId", f."deliveryDate", 0, f."forecastQty"
				FROM sales_forecast_items f JOIN documents d ON d.id = f."parentId"
				WHERE f."companyId" = $1 AND d.docstatus = 1
			) x WHERE date BETWEEN $2 AND $3 GROUP BY "itemId", date ORDER BY date, "itemId"`,
			[company.id, input.fromDate, input.toDate],
		);
		const items: Row[] = [];
		for (const row of rows) {
			const bomId = await this.documents.defaultBom(m, company.id, row.itemId);
			if (!bomId) continue;
			const so = new Decimal(row.so);
			const fc = new Decimal(row.fc);
			const planned = Decimal.max(so, fc);
			if (!planned.gt(0)) continue;
			items.push({
				itemId: row.itemId,
				deliveryDate: row.date,
				salesOrderQty: so,
				forecastQty: fc,
				plannedQty: planned,
				bomId,
			});
		}
		return {
			header: { fromDate: input.fromDate, toDate: input.toDate, warehouseId: input.warehouseId },
			children: { items },
		};
	}

	// A production plan of the schedule's rows.
	async planFromSchedule(m: EntityManager, source: Document) {
		if (source.docstatus !== 1) throw invalid(`Master Production Schedule ${source.name} is not submitted`);
		const schedule = await m.findOneByOrFail(MasterProductionSchedule, { id: source.id });
		const rows = await m.find(MasterProductionScheduleItem, {
			where: { parentId: source.id },
			order: { idx: "ASC" },
		});
		if (!rows.length) throw invalid(`Master Production Schedule ${source.name} has nothing to make`);
		return {
			body: {
				postingDate: today(),
				forWarehouseId: schedule.warehouseId,
				items: rows.map((row) => ({
					itemId: row.itemId,
					bomId: row.bomId,
					plannedQty: row.plannedQty.toString(),
					warehouseId: schedule.warehouseId,
					plannedStartDate: row.deliveryDate,
				})),
			},
		};
	}

	// Material requests

	// A stock entry (Material Transfer or Issue) of what is left on a submitted request.
	async stockEntryFromRequest(m: EntityManager, source: Document, fromWarehouseId?: string) {
		const { request, rows } = await this.request(m, source);
		const purpose = request.materialRequestType === "Material Issue" ? "Material Issue" : "Material Transfer";
		if (!["Material Transfer", "Material Issue"].includes(request.materialRequestType)) {
			throw invalid(`A ${request.materialRequestType} request does not make a Stock Entry`);
		}
		return {
			body: {
				purpose,
				postingDate: today(),
				...(purpose === "Material Transfer" ? { fromWarehouseId } : {}),
				items: rows.map(({ row, left }) => ({
					itemId: row.itemId,
					qty: left.div(row.conversionFactor).toDecimalPlaces(4).toString(),
					uomId: row.uomId,
					...(purpose === "Material Issue"
						? { sWarehouseId: row.warehouseId }
						: { tWarehouseId: row.warehouseId }),
					materialRequestItemId: row.id,
				})),
			},
		};
	}

	// A work order for the first row left to make on a submitted Manufacture request (with its item's default BOM).
	async workOrderFromRequest(m: EntityManager, source: Document) {
		const { request, rows } = await this.request(m, source);
		if (request.materialRequestType !== "Manufacture")
			throw invalid(`A ${request.materialRequestType} request does not make a Work Order`);
		for (const { row, left } of rows) {
			const bomId = await this.documents.defaultBom(m, source.companyId, row.itemId);
			if (!bomId) continue;
			return {
				body: {
					productionItemId: row.itemId,
					bomId,
					qty: left.toString(),
					fgWarehouseId: row.warehouseId,
					plannedStartDate: today(),
					materialRequestItemId: row.id,
				},
			};
		}
		throw invalid(`No row of Material Request ${source.name} has an item with a default BOM left to make`);
	}

	private async request(m: EntityManager, source: Document) {
		if (source.docstatus !== 1) throw invalid(`Material Request ${source.name} is not submitted`);
		const request = await m.findOneByOrFail(MaterialRequest, { id: source.id });
		const all = await m.find(MaterialRequestItem, { where: { parentId: source.id }, order: { idx: "ASC" } });
		const rows = all
			.map((row) => ({ row, left: row.stockQty.minus(row.orderedQty) }))
			.filter(({ left }) => left.gt(0));
		if (!rows.length) throw invalid(`Everything on Material Request ${source.name} has been ordered`);
		return { request, rows };
	}

	// BOM Update Tool

	// Replaces a sub-assembly BOM with another of the same item in every draft or submitted parent BOM, whose costs
	// are worked out again.
	async replaceBom(companyId: string, body: { currentBomId?: string; newBomId?: string }) {
		return this.dataSource.transaction(async (m) => {
			const company = await m.findOneByOrFail(Company, { id: companyId });
			if (!body.currentBomId || !body.newBomId) throw invalid("Choose the current and the new BOM");
			if (body.currentBomId === body.newBomId) throw invalid("Current BOM and New BOM can not be same");
			const current = await this.documents.submittedBom(m, company, body.currentBomId);
			const replacement = await this.documents.submittedBom(m, company, body.newBomId);
			if (current.bom.itemId !== replacement.bom.itemId) throw invalid("The BOMs must be for the same item");
			const parents: { parentId: string }[] = await m.query(
				`SELECT DISTINCT i."parentId" FROM bom_items i JOIN documents d ON d.id = i."parentId"
				 WHERE i."companyId" = $1 AND i."bomId" = $2 AND d.docstatus < 2`,
				[companyId, current.bom.id],
			);
			await m.update(BomItem, { companyId, bomId: current.bom.id }, { bomId: replacement.bom.id });
			for (const { parentId } of parents) await this.recost(m, parentId);
			return { updated: parents.length };
		});
	}

	// Works out every live BOM's costs again from current rates, sub-assemblies first.
	async updateCosts(companyId: string) {
		return this.dataSource.transaction(async (m) => {
			const boms: { id: string }[] = await m.query(
				`SELECT b.id FROM boms b JOIN documents d ON d.id = b.id WHERE b."companyId" = $1 AND d.docstatus < 2`,
				[companyId],
			);
			const done = new Set<string>();
			const visit = async (id: string) => {
				if (done.has(id)) return;
				done.add(id);
				for (const row of await m.find(BomItem, { where: { parentId: id } }))
					if (row.bomId) await visit(row.bomId);
				await this.recost(m, id);
			};
			for (const { id } of boms) await visit(id);
			return { updated: done.size };
		});
	}

	// A BOM saved again from its own body, so its rates and costs are worked out afresh.
	private async recost(m: EntityManager, id: string) {
		const doc = await m.findOneByOrFail(Document, { id });
		const body = await this.documents.load(m, "BOM", doc);
		await this.documents.save(m, "BOM", doc, {
			...body,
			processLossPercentage: body?.processLossPercentage?.toString() ?? null,
			quantity: body?.quantity?.toString(),
			items: (body?.items as Row[]).map((row) => ({
				...row,
				qty: row.qty.toString(),
				rate: row.rate?.toString() ?? null,
			})),
			operations: (body?.operations as Row[]).map((row) => ({
				...row,
				timeInMins: row.timeInMins.toString(),
			})),
			scrapItems: (body?.scrapItems as Row[]).map((row) => ({
				...row,
				stockQty: row.stockQty.toString(),
				rate: row.rate.toString(),
			})),
		});
	}
}

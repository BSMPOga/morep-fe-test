import { applyPutaway } from "../stock-operations/putaway";
import { Injectable } from "@nestjs/common";
import { stockSchemas } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { roundMoney } from "../../core/money";
import { Company } from "../company/entities/company.entity";
import { DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { StockLedgerService } from "../platform/stock-ledger.service";
import { Account, Item, SerialNo, Warehouse } from "../setup/entities/masters.entity";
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
import { TransactionsService } from "../transactions/transactions.service";
import { SubcontractingOrder, WorkOrder } from "../manufacturing/entities/manufacturing.entity";
import { MaterialRequestItem } from "../buying/entities/buying.entity";
import {
	StockEntry,
	StockEntryAdditionalCost,
	StockEntryItem,
	StockReconciliation,
	StockReconciliationItem,
} from "./entities/stock.entity";

const invalid = (message: string) => new BusinessRuleException(message);

export type StockDocType = "Stock Entry" | "Stock Reconciliation";

export const STOCK_TABLES: Record<StockDocType, DoctypeTables> = {
	"Stock Entry": {
		header: StockEntry,
		children: { items: StockEntryItem, additionalCosts: StockEntryAdditionalCost },
		series: "MAT-STE",
	},
	"Stock Reconciliation": {
		header: StockReconciliation,
		children: { items: StockReconciliationItem },
		series: "MAT-RECO",
	},
};

// Splits an amount over rows in proportion to their weights; the last row takes what rounding leaves.
export function distribute(amount: Decimal, weights: Decimal[]): Decimal[] {
	const total = weights.reduce((sum, weight) => sum.plus(weight), ZERO);
	let left = amount;
	return weights.map((weight, index) => {
		if (index === weights.length - 1) return left;
		const share = total.isZero() ? ZERO : roundMoney(amount.mul(weight).div(total));
		left = left.minus(share);
		return share;
	});
}

// Stock Entry and Stock Reconciliation: validation, storage and status. Posting is in StockPostingService. Purchase
// receipts and delivery notes share the buying and selling documents' services.
@Injectable()
export class StockDocumentsService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly transactions: TransactionsService,
		private readonly stock: StockLedgerService,
	) {}

	store(doctype: StockDocType): DocumentStore {
		return {
			save: (m, doc, body) => this.save(m, doctype, doc, body),
			load: (m, doc) => this.load(m, doctype, doc),
			copy: (m, from, to) => copyDocument(m, doctype, STOCK_TABLES[doctype], from, to),
		};
	}

	rows(m: EntityManager, doctype: StockDocType, id: string, lock = false) {
		return documentRows(m, doctype, STOCK_TABLES[doctype], id, lock);
	}

	status(docstatus: number) {
		return docstatus === 2 ? "Cancelled" : docstatus === 1 ? "Submitted" : "Draft";
	}

	async summaries(doctype: StockDocType, docs: Document[]): Promise<Row[]> {
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length
			? await this.dataSource.manager.find(STOCK_TABLES[doctype].header, { where: { id: In(ids) } })
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		return docs.map((doc) => {
			const header = byId.get(doc.id);
			return {
				...doc,
				status: this.status(doc.docstatus),
				purpose: header?.purpose ?? null,
				date: header?.postingDate ?? null,
			};
		});
	}

	async load(m: EntityManager, doctype: StockDocType, doc: Document): Promise<Row | null> {
		const header = await m.findOne(STOCK_TABLES[doctype].header, { where: { id: doc.id } });
		if (!header) return null;
		const { children } = await this.rows(m, doctype, doc.id);
		return { ...bodyOf(header, children), status: this.status(doc.docstatus) };
	}

	async save(m: EntityManager, doctype: StockDocType, doc: Document, body: unknown): Promise<void> {
		const parsed = stockSchemas[doctype].safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		await this.transactions.fiscalYear(m, company, input.postingDate);
		if (input.postingDate > today()) throw invalid("Posting Date cannot be a future date");
		const prepared =
			doctype === "Stock Entry"
				? await this.prepareEntry(m, company, input)
				: await this.prepareReconciliation(m, company, input);
		await writeDocument(m, STOCK_TABLES[doctype], doc, prepared.header, prepared.children);
	}

	// Stock Entry

	private async prepareEntry(m: EntityManager, company: Company, input: Row) {
		const purpose: string = input.purpose;
		// A manufacture works like a repack (rows leave or arrive); a transfer for manufacture like a transfer.
		const manufacture = purpose === "Manufacture";
		const transfer =
			purpose === "Material Transfer" ||
			purpose === "Material Transfer for Manufacture" ||
			purpose === "Send to Subcontractor";
		// Rows that only leave (an issue, or a work order's separate consumption).
		const issue = purpose === "Material Issue" || purpose === "Material Consumption for Manufacture";
		const oneSided = purpose === "Repack" || manufacture;
		const putaway =
			input.applyPutawayRule && (purpose === "Material Receipt" || purpose === "Material Transfer");
		if (putaway) {
			input.items = await applyPutaway(
				m,
				company.id,
				(input.items as Row[]).map((row) => ({
					...row,
					sWarehouseId: purpose === "Material Receipt" ? null : (row.sWarehouseId ?? input.fromWarehouseId),
					tWarehouseId: row.tWarehouseId ?? input.toWarehouseId,
				})),
				{ warehouse: "tWarehouseId", source: "sWarehouseId" },
			);
		}
		const items: Row[] = [];
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const item = await this.stockItem(m, company, row.itemId, label);
			const qty = dec(row.qty);
			if (!qty.gt(0)) throw invalid(`${label}: Quantity must be greater than zero`);
			const { uomId, conversionFactor } = await this.transactions.uom(m, company, item, row.uomId, label);
			let source: string | null = row.sWarehouseId ?? (oneSided ? null : input.fromWarehouseId);
			let target: string | null = row.tWarehouseId ?? (oneSided ? null : input.toWarehouseId);
			if (purpose === "Material Receipt") source = null;
			if (issue) target = null;
			if (!issue && !oneSided && !target) {
				throw invalid(`${label}: Target Warehouse is required for item ${item.name}`);
			}
			if (purpose !== "Material Receipt" && !oneSided && !source) {
				throw invalid(`${label}: Source Warehouse is required for item ${item.name}`);
			}
			if (transfer && source === target) {
				throw invalid(`${label}: Source and target warehouse cannot be the same`);
			}
			if (oneSided && Boolean(source) === Boolean(target)) {
				throw invalid(`${label}: a ${purpose.toLowerCase()} row has either a source or a target warehouse`);
			}
			const finished = manufacture && Boolean(target) && !row.isScrapItem;
			const scrap = manufacture && Boolean(target) && row.isScrapItem;
			for (const warehouseId of [source, target]) {
				if (warehouseId) await this.transactions.warehouse(m, company, warehouseId, label);
			}
			// Receipts and scrap arrive at the rate typed; everything else is valued by the ledger.
			const receipt = purpose === "Material Receipt" || scrap;
			const basicRate = row.basicRate ? dec(row.basicRate) : ZERO;
			if (receipt && basicRate.isZero() && !row.allowZeroValuationRate) {
				throw invalid(`${label}: enter a Basic Rate for item ${item.name}, or allow a zero valuation rate`);
			}
			const expense = await this.transactions.ledgerAccount(
				m,
				company,
				row.expenseAccountId ?? company.stockAdjustmentAccountId,
				`${label}: Difference Account (or the company's stock adjustment account)`,
			);
			if (expense.accountType === "Stock") {
				throw invalid(`${label}: the Difference Account must not be a Stock type account`);
			}
			if (row.costCenterId) await this.transactions.costCenter(m, company, row.costCenterId, label);
			const transferQty = qty.mul(conversionFactor);
			const tracked = await this.transactions.tracking(
				m,
				company,
				item,
				row,
				{ qty, conversionFactor },
				label,
				!source,
			);
			items.push({
				itemId: item.id,
				sWarehouseId: source,
				tWarehouseId: target,
				qty,
				uomId,
				conversionFactor,
				transferQty,
				basicRate: receipt ? basicRate : ZERO,
				basicAmount: receipt ? roundMoney(transferQty.mul(basicRate)) : ZERO,
				additionalCost: ZERO,
				amount: ZERO,
				valuationRate: ZERO,
				allowZeroValuationRate: row.allowZeroValuationRate,
				expenseAccountId: expense.id,
				costCenterId: row.costCenterId,
				...tracked,
				isFinishedItem: finished,
				isScrapItem: scrap,
				pickListItemId: row.pickListItemId ?? null,
				originalItemId: row.originalItemId ?? null,
				materialRequestItemId: await this.requestRow(m, company, row.materialRequestItemId, item.id, label),
			});
		}
		const order = await this.workOrder(m, company, purpose, input, items);
		if (purpose === "Repack") {
			const targets = items.filter((row) => row.tWarehouseId).length;
			if (targets !== 1) throw invalid("A repack needs exactly one target row (the finished item)");
			if (targets === items.length) throw invalid("A repack needs at least one source row");
		}
		const costs: Row[] = [];
		for (const [index, cost] of (input.additionalCosts as Row[]).entries()) {
			const account = await this.transactions.ledgerAccount(
				m,
				company,
				cost.expenseAccountId,
				`Additional cost row ${index + 1}: expense account`,
			);
			const amount = dec(cost.amount);
			if (!amount.gt(0)) throw invalid(`Additional cost row ${index + 1}: Amount must be greater than zero`);
			costs.push({ expenseAccountId: account.id, description: cost.description, amount });
		}
		if (costs.length && !["Material Receipt", "Repack", "Manufacture"].includes(purpose)) {
			throw invalid("Additional costs apply to material receipts, repacks and manufacture");
		}
		const totalAdditionalCosts = costs.reduce((sum, cost) => sum.plus(cost.amount), ZERO);
		// A receipt's rows are valued now (basic amount plus their share of the additional costs); every other value
		// comes from the stock ledger on submit.
		if (purpose === "Material Receipt") {
			const shares = distribute(
				totalAdditionalCosts,
				items.map((row) => row.basicAmount),
			);
			items.forEach((row, n) => {
				row.additionalCost = shares[n];
				row.amount = row.basicAmount.plus(shares[n]);
				row.valuationRate = row.amount.div(row.transferQty);
			});
		}
		const incoming = items.reduce((sum, row) => sum.plus(row.amount), ZERO);
		return {
			header: {
				purpose,
				postingDate: input.postingDate,
				fromWarehouseId: input.fromWarehouseId,
				toWarehouseId: input.toWarehouseId,
				remarks: input.remarks,
				applyPutawayRule: Boolean(putaway),
				inspectionRequired: input.inspectionRequired,
				workOrderId: order?.id ?? null,
				subcontractingOrderId: await this.subcontracting(m, company, purpose, input, items),
				projectId: await this.transactions.project(m, company, input.projectId ?? order?.projectId ?? null),
				bomId: order?.bomId ?? null,
				fgCompletedQty: order ? dec(input.fgCompletedQty) : ZERO,
				totalOutgoingValue: ZERO,
				totalIncomingValue: incoming,
				valueDifference: incoming,
				totalAdditionalCosts,
			},
			children: { items, additionalCosts: costs },
		};
	}

	// A work order's transfer or manufacture: a submitted, running order of the company and a quantity; a manufacture
	// has exactly one finished row, of the order's item and that quantity, and never makes more than ordered.
	private async workOrder(m: EntityManager, company: Company, purpose: string, input: Row, items: Row[]) {
		const forManufacture =
			purpose === "Material Transfer for Manufacture" ||
			purpose === "Manufacture" ||
			purpose === "Material Consumption for Manufacture";
		if (!forManufacture) {
			if (input.workOrderId) throw invalid(`A ${purpose} is not made against a Work Order`);
			if (items.some((row) => row.originalItemId))
				throw invalid("Alternative items are used against a Work Order");
			return null;
		}
		if (!input.workOrderId) throw invalid(`A ${purpose} needs a Work Order`);
		const order = await m.findOneBy(WorkOrder, { companyId: company.id, id: input.workOrderId });
		const doc = order ? await m.findOneByOrFail(Document, { id: order.id }) : null;
		if (!order || !doc) throw invalid("Work Order does not exist");
		if (doc.docstatus !== 1) throw invalid(`Work Order ${doc.name} is not submitted`);
		if (order.stopped) throw invalid(`Transaction not allowed against stopped Work Order ${doc.name}`);
		if (order.closed) throw invalid(`Transaction not allowed against closed Work Order ${doc.name}`);
		await this.checkAlternatives(m, company, order, items);
		if (purpose === "Material Consumption for Manufacture") return order;
		const fg = dec(input.fgCompletedQty);
		if (!fg.gt(0)) throw invalid("For Quantity (Manufactured Qty) is mandatory");
		if (purpose === "Manufacture") {
			const finished = items.filter((row) => row.isFinishedItem);
			if (finished.length !== 1 || finished[0].itemId !== order.productionItemId) {
				throw invalid(`A Manufacture needs exactly one finished row, of Work Order ${doc.name}'s item`);
			}
			// Process loss: the finished quantity is the For Quantity less its share of the order's loss.
			const expected = fg.minus(order.processLossQty.mul(fg).div(order.qty)).toDecimalPlaces(4);
			if (!finished[0].transferQty.eq(expected)) {
				throw invalid(
					`The finished row's quantity must be ${expected.toString()} (For Quantity ${fg.toString()} less process loss)`,
				);
			}
			if (order.producedQty.plus(fg).gt(order.qty)) {
				throw invalid(
					`Cannot produce more than the Work Order quantity ${order.qty.toString()}: ${order.producedQty.toString()} already produced`,
				);
			}
		}
		return order;
	}

	// A row carrying an alternative item: its original is a work order item whose BOM row allows alternatives, and the
	// item is an Item Alternative of it (either way when two-way).
	private async checkAlternatives(m: EntityManager, company: Company, order: WorkOrder, items: Row[]) {
		for (const [index, row] of items.entries()) {
			if (!row.originalItemId) continue;
			const label = `Row ${index + 1}`;
			const [allowed] = await m.query(
				`SELECT 1 FROM bom_items b WHERE b."parentId" = $1 AND b."itemId" = $2 AND b."allowAlternativeItem" LIMIT 1`,
				[order.bomId, row.originalItemId],
			);
			const [alternative] = await m.query(
				`SELECT 1 FROM item_alternatives a WHERE a."companyId" = $1 AND (
					(a."itemId" = $2 AND a."alternativeItemId" = $3) OR (a."twoWay" AND a."itemId" = $3 AND a."alternativeItemId" = $2))
				 LIMIT 1`,
				[company.id, row.originalItemId, row.itemId],
			);
			if (!allowed || !alternative) {
				const [original, item] = await Promise.all([
					m.findOneByOrFail(Item, { id: row.originalItemId }),
					m.findOneByOrFail(Item, { id: row.itemId }),
				]);
				throw invalid(`${label}: ${item.name} is not an alternative the BOM allows for ${original.name}`);
			}
		}
	}

	// A material request row the entry fulfils: of a submitted request of the company, for the same item.
	private async requestRow(
		m: EntityManager,
		company: Company,
		id: string | null,
		itemId: string,
		label: string,
	) {
		if (!id) return null;
		const row = await m.findOneBy(MaterialRequestItem, { companyId: company.id, id });
		if (!row || row.itemId !== itemId)
			throw invalid(`${label}: the Material Request row is not for this item`);
		return row.id;
	}

	// A Send to Subcontractor's order: submitted, and every row goes to its supplier warehouse.
	private async subcontracting(
		m: EntityManager,
		company: Company,
		purpose: string,
		input: Row,
		items: Row[],
	) {
		if (purpose !== "Send to Subcontractor") {
			if (input.subcontractingOrderId)
				throw invalid(`A ${purpose} is not made against a Subcontracting Order`);
			return null;
		}
		if (!input.subcontractingOrderId) throw invalid("A Send to Subcontractor needs a Subcontracting Order");
		const order = await m.findOneBy(SubcontractingOrder, {
			companyId: company.id,
			id: input.subcontractingOrderId,
		});
		const doc = order ? await m.findOneByOrFail(Document, { id: order.id }) : null;
		if (!order || !doc) throw invalid("Subcontracting Order does not exist");
		if (doc.docstatus !== 1) throw invalid(`Subcontracting Order ${doc.name} is not submitted`);
		if (items.some((row) => row.tWarehouseId !== order.supplierWarehouseId)) {
			throw invalid(`Materials for Subcontracting Order ${doc.name} go to its supplier warehouse`);
		}
		return order.id;
	}

	private async stockItem(m: EntityManager, company: Company, id: string, label: string) {
		const item = await m.findOneBy(Item, { companyId: company.id, id });
		if (!item) throw invalid(`${label}: Item does not exist`);
		if (item.disabled) throw invalid(`${label}: Item ${item.name} is disabled`);
		if (!item.isStockItem) throw invalid(`${label}: Item ${item.name} is not a stock item`);
		return item;
	}

	// Stock Reconciliation

	private async prepareReconciliation(m: EntityManager, company: Company, input: Row) {
		const opening = input.purpose === "Opening Stock";
		const expense = await this.differenceAccount(m, company, input.expenseAccountId, opening);
		if (input.costCenterId) await this.transactions.costCenter(m, company, input.costCenterId, "Cost Center");
		const seen = new Set<string>();
		const items: Row[] = [];
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const item = await this.stockItem(m, company, row.itemId, label);
			await this.transactions.warehouse(m, company, row.warehouseId, label);
			const key = `${item.id}|${row.warehouseId}|${row.batchId ?? ""}`;
			if (seen.has(key)) throw invalid(`${label}: Same item and warehouse combination already entered.`);
			seen.add(key);
			const qty = dec(row.qty);
			const tracked = await this.transactions.tracking(
				m,
				company,
				item,
				row,
				{ qty, conversionFactor: new Decimal(1) },
				label,
				true,
			);
			if (opening && (await this.hasEntries(m, company.id, item.id, row.warehouseId))) {
				const warehouse = await m.findOneByOrFail(Warehouse, { id: row.warehouseId });
				throw invalid(
					`${label}: ${item.name} already has stock transactions in ${warehouse.name}; use the purpose Stock Reconciliation instead of Opening Stock`,
				);
			}
			const current = await this.current(m, company.id, item.id, row.warehouseId, tracked.batchId);
			const rate = dec(row.valuationRate);
			if (qty.eq(current.qty) && rate.eq(current.rate)) continue;
			items.push({
				itemId: item.id,
				warehouseId: row.warehouseId,
				qty,
				valuationRate: rate,
				currentQty: current.qty,
				currentValuationRate: current.rate,
				amountDifference: roundMoney(qty.mul(rate)).minus(roundMoney(current.qty.mul(current.rate))),
				...tracked,
			});
		}
		if (!items.length) throw invalid("None of the items have any change in quantity or value.");
		return {
			header: {
				purpose: input.purpose,
				postingDate: input.postingDate,
				expenseAccountId: expense.id,
				costCenterId: input.costCenterId,
				differenceAmount: items.reduce((sum, row) => sum.plus(row.amountDifference), ZERO),
			},
			children: { items },
		};
	}

	// The difference account: given, else Temporary Opening for opening stock or the stock adjustment account. Not a
	// Stock account; for opening stock, a balance sheet account.
	private async differenceAccount(m: EntityManager, company: Company, id: string | null, opening: boolean) {
		const fallback = opening
			? (await m.findOneBy(Account, { companyId: company.id, accountType: "Temporary", isGroup: false }))?.id
			: company.stockAdjustmentAccountId;
		const account = await this.transactions.ledgerAccount(
			m,
			company,
			id ?? fallback ?? null,
			"Difference Account",
		);
		if (account.accountType === "Stock") {
			throw invalid(`Difference Account ${account.name} cannot be a Stock account`);
		}
		if (opening && account.reportType === "Profit and Loss") {
			throw invalid(
				"Difference Account must be an Asset/Liability type account, since this Stock Reconciliation is an Opening Entry",
			);
		}
		return account;
	}

	private async hasEntries(m: EntityManager, companyId: string, itemId: string, warehouseId: string) {
		const [row] = await m.query(
			`SELECT 1 FROM stock_ledger_entries WHERE "companyId" = $1 AND "itemId" = $2 AND "warehouseId" = $3 LIMIT 1`,
			[companyId, itemId, warehouseId],
		);
		return Boolean(row);
	}

	// What a warehouse holds now (of a batch, when one is given) and at what rate per unit, with its serial numbers.
	async current(
		m: EntityManager,
		companyId: string,
		itemId: string,
		warehouseId: string,
		batchId: string | null,
	) {
		const balance = await this.stock.balance(companyId, itemId, warehouseId, m);
		const rate = balance.qty.gt(0) ? balance.value.div(balance.qty).toDecimalPlaces(9) : ZERO;
		const qty = batchId
			? await this.stock.batchBalance(m, companyId, itemId, warehouseId, batchId)
			: balance.qty;
		const serials = await m.find(SerialNo, {
			where: { companyId, itemId, warehouseId, ...(batchId ? { batchId } : {}) },
			order: { name: "ASC" },
		});
		return { qty, rate, serialNos: serials.map((serial) => serial.name) };
	}
}

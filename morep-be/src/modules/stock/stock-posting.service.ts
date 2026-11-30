import { ManufacturingExtendedService } from "../manufacturing/manufacturing-extended.service";
import { CONSUMED_MATERIAL } from "../manufacturing/manufacturing-documents.service";
import { QualityService } from "../stock-operations/quality.service";
import { PickListService } from "../stock-operations/pick-list.service";
import { Injectable } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { roundMoney } from "../../core/money";
import { Company } from "../company/entities/company.entity";
import { DocumentHandler } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { GlLedgerService } from "../platform/gl-ledger.service";
import { StockLedgerService, type StockLine } from "../platform/stock-ledger.service";
import { LedgerChecksService } from "../setup/ledger-checks.service";
import { ZERO } from "../transactions/document-tables";
import { GlLines } from "../transactions/gl-lines";
import {
	StockEntry,
	StockEntryAdditionalCost,
	StockEntryItem,
	StockReconciliation,
	StockReconciliationItem,
} from "./entities/stock.entity";
import { distribute, StockDocType, StockDocumentsService } from "./stock-documents.service";
import { ManufacturingPostingService } from "../manufacturing/manufacturing-posting.service";

// The rows of a stock entry that need an inspection when it asks for one: what a receipt or repack brings in, what
// an issue or transfer takes out, a manufacture's finished item.
function inspected(purpose: string, items: StockEntryItem[]) {
	if (purpose === "Manufacture") return items.filter((row) => row.isFinishedItem);
	if (purpose === "Material Receipt" || purpose === "Repack") return items.filter((row) => row.tWarehouseId);
	return items.filter((row) => row.sWarehouseId);
}

// What submitting and cancelling a stock entry or a stock reconciliation posts.
@Injectable()
export class StockPostingService {
	constructor(
		private readonly documents: StockDocumentsService,
		private readonly stock: StockLedgerService,
		private readonly gl: GlLedgerService,
		private readonly checks: LedgerChecksService,
		private readonly manufacturing: ManufacturingPostingService,
		private readonly extended: ManufacturingExtendedService,
		private readonly quality: QualityService,
		private readonly pickLists: PickListService,
	) {}

	handler(doctype: StockDocType): DocumentHandler {
		const reverse = async (m: EntityManager, doc: Document) => {
			await this.gl.reverse(doc.companyId, doc.name, m);
			await this.stock.reverse(doc.companyId, doc.name, m);
			if (doctype === "Stock Entry") {
				await this.applyToWorkOrder(m, doc, -1);
				const { header, children } = await this.documents.rows(m, "Stock Entry", doc.id);
				await this.applyToOrders(m, header as StockEntry, children.items as StockEntryItem[], -1);
				await this.applyToPickLists(m, doc, -1);
			}
		};
		return doctype === "Stock Entry"
			? { onSubmit: (m, doc) => this.submitEntry(m, doc), onCancel: reverse }
			: { onSubmit: (m, doc) => this.submitReconciliation(m, doc), onCancel: reverse };
	}

	// Stock Entry

	// What leaves is valued by the ledger first; then what arrives: a transfer at exactly what left, a receipt at its
	// basic amount plus its share of the additional costs, a repack's finished item at everything issued plus them.
	private async submitEntry(m: EntityManager, doc: Document) {
		const { header, children } = await this.documents.rows(m, "Stock Entry", doc.id, true);
		const entry = header as StockEntry;
		const items = children.items as StockEntryItem[];
		const costs = children.additionalCosts as StockEntryAdditionalCost[];
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		await this.checks.fiscalYear(m, doc.companyId, entry.postingDate);
		if (entry.inspectionRequired)
			await this.quality.assertInspected(m, doc, inspected(entry.purpose, items), "process");
		await this.applyToPickLists(m, doc, 1);
		const post = (lines: StockLine[]) =>
			lines.length
				? this.stock.post(
						{
							companyId: doc.companyId,
							voucherNo: doc.name,
							voucherType: "Stock Entry",
							postingDate: entry.postingDate,
							lines,
						},
						m,
					)
				: Promise.resolve([]);

		const outgoing = items.filter((row) => row.sWarehouseId);
		const issued = await post(
			outgoing.map((row) => ({
				itemId: row.itemId,
				warehouseId: row.sWarehouseId!,
				qty: row.transferQty.neg(),
				batchId: row.batchId,
				serialNos: row.serialNos,
			})),
		);
		const left = new Map(outgoing.map((row, k) => [row.id, issued[k].stockValueDifference.neg()]));
		const totalOutgoing = [...left.values()].reduce((sum, value) => sum.plus(value), ZERO);
		const totalCosts = costs.reduce((sum, cost) => sum.plus(cost.amount), ZERO);

		const incoming = items.filter((row) => row.tWarehouseId);
		if (entry.purpose === "Repack") {
			incoming[0].basicAmount = totalOutgoing;
			incoming[0].additionalCost = totalCosts;
		} else if (entry.purpose === "Manufacture") {
			// Scrap arrives at the BOM's rate; the finished item takes what was consumed, less the scrap, plus the
			// additional (operating) costs.
			const scrap = incoming.filter((row) => row.isScrapItem);
			for (const row of scrap) row.basicAmount = roundMoney(row.transferQty.mul(row.basicRate));
			const finished = incoming.find((row) => row.isFinishedItem)!;
			finished.basicAmount = totalOutgoing.minus(scrap.reduce((sum, row) => sum.plus(row.basicAmount), ZERO));
			finished.additionalCost = totalCosts;
		} else if (
			entry.purpose === "Material Transfer" ||
			entry.purpose === "Material Transfer for Manufacture" ||
			entry.purpose === "Send to Subcontractor"
		) {
			for (const row of incoming) row.basicAmount = left.get(row.id)!;
		} else {
			const shares = distribute(
				totalCosts,
				incoming.map((row) => row.basicAmount),
			);
			incoming.forEach((row, n) => (row.additionalCost = shares[n]));
		}
		for (const row of outgoing) {
			if (row.tWarehouseId) continue;
			row.basicAmount = left.get(row.id)!;
		}
		for (const row of items) {
			row.amount = row.basicAmount.plus(row.additionalCost);
			row.basicRate = row.basicAmount.div(row.transferQty);
			row.valuationRate = row.amount.div(row.transferQty);
		}
		for (const row of incoming) {
			const tracked = await this.stock.autoTrack(
				m,
				doc.companyId,
				{ itemId: row.itemId, stockQty: row.transferQty, batchId: row.batchId, serialNos: row.serialNos },
				entry.postingDate,
			);
			Object.assign(row, tracked);
		}
		const received = await post(
			incoming.map((row) => ({
				itemId: row.itemId,
				warehouseId: row.tWarehouseId!,
				qty: row.transferQty,
				value: roundMoney(row.amount),
				batchId: row.batchId,
				serialNos: row.serialNos,
			})),
		);
		await m.save(StockEntryItem, items);
		await this.applyToWorkOrder(m, doc, 1);
		await this.applyToOrders(m, entry, items, 1);
		const totalIncoming = received.reduce((sum, row) => sum.plus(row.stockValueDifference), ZERO);
		Object.assign(entry, {
			totalOutgoingValue: totalOutgoing,
			totalIncomingValue: totalIncoming,
			valueDifference: totalIncoming.minus(totalOutgoing),
			totalAdditionalCosts: totalCosts,
		});
		await m.save(StockEntry, entry);

		// Each ledger row against its difference account; what the additional costs added comes off their accounts.
		// The entry's project goes on its GL rows.
		const lines = new GlLines(entry.projectId);
		outgoing.forEach((row, k) => {
			const value = issued[k].stockValueDifference;
			lines.add(company.defaultInventoryAccountId, value, null, {}, "default inventory account");
			lines.add(row.expenseAccountId, value.neg(), row.costCenterId);
		});
		incoming.forEach((row, k) => {
			const value = received[k].stockValueDifference;
			lines.add(company.defaultInventoryAccountId, value, null, {}, "default inventory account");
			lines.add(row.expenseAccountId, value.neg().plus(row.additionalCost), row.costCenterId);
		});
		for (const cost of costs) lines.add(cost.expenseAccountId, cost.amount.neg(), null);
		await this.postGl(m, company, doc, entry.postingDate, lines);
	}

	// A transfer's rows move the pick list rows they come from.
	private async applyToPickLists(m: EntityManager, doc: Document, direction: 1 | -1) {
		const items = await m.find(StockEntryItem, { where: { parentId: doc.id }, order: { idx: "ASC" } });
		await this.pickLists.applyMoved(
			m,
			doc.companyId,
			items.map((row) => ({ pickListItemId: row.pickListItemId, itemId: row.itemId, qty: row.transferQty })),
			direction,
		);
	}

	// A work order's transfer or manufacture moves the order's quantities.
	private async applyToWorkOrder(m: EntityManager, doc: Document, direction: 1 | -1) {
		const { header, children } = await this.documents.rows(m, "Stock Entry", doc.id);
		const entry = header as StockEntry;
		if (!entry.workOrderId) return;
		// A manufacture's share of material consumed by separate entries comes in as its own additional cost line.
		const consumedShare = (children.additionalCosts as StockEntryAdditionalCost[])
			.filter((cost) => cost.description === CONSUMED_MATERIAL)
			.reduce((sum, cost) => sum.plus(cost.amount), ZERO);
		await this.manufacturing.applyStockEntry(
			m,
			entry.workOrderId,
			entry.purpose,
			entry.fgCompletedQty,
			children.items as StockEntryItem[],
			direction,
			consumedShare,
		);
	}

	// A material request's rows the entry fulfils, and a Send to Subcontractor's order.
	private async applyToOrders(
		m: EntityManager,
		entry: StockEntry,
		items: StockEntryItem[],
		direction: 1 | -1,
	) {
		for (const row of items) {
			await this.manufacturing.orderRequestRow(m, row.materialRequestItemId, row.transferQty, direction);
		}
		if (entry.subcontractingOrderId)
			await this.extended.supply(m, entry.subcontractingOrderId, items, direction);
	}

	// Stock Reconciliation

	// Each row's current stock (of its batch) leaves, and the counted quantity arrives at the counted rate, so the
	// warehouse holds exactly qty x rate; the change goes against the difference account.
	private async submitReconciliation(m: EntityManager, doc: Document) {
		const { header, children } = await this.documents.rows(m, "Stock Reconciliation", doc.id, true);
		const reconciliation = header as StockReconciliation;
		const items = children.items as StockReconciliationItem[];
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		await this.checks.fiscalYear(m, doc.companyId, reconciliation.postingDate);
		let difference = ZERO;
		for (const row of items) {
			const current = await this.documents.current(
				m,
				doc.companyId,
				row.itemId,
				row.warehouseId,
				row.batchId,
			);
			const lines: StockLine[] = [];
			if (current.qty.gt(0)) {
				lines.push({
					itemId: row.itemId,
					warehouseId: row.warehouseId,
					qty: current.qty.neg(),
					batchId: row.batchId,
					serialNos: current.serialNos.length ? current.serialNos : null,
				});
			}
			if (row.qty.gt(0)) {
				Object.assign(
					row,
					await this.stock.autoTrack(
						m,
						doc.companyId,
						{ itemId: row.itemId, stockQty: row.qty, batchId: row.batchId, serialNos: row.serialNos },
						reconciliation.postingDate,
					),
				);
				lines.push({
					itemId: row.itemId,
					warehouseId: row.warehouseId,
					qty: row.qty,
					value: roundMoney(row.qty.mul(row.valuationRate)),
					batchId: row.batchId,
					serialNos: row.serialNos,
				});
			}
			const entries = lines.length
				? await this.stock.post(
						{
							companyId: doc.companyId,
							voucherNo: doc.name,
							voucherType: "Stock Reconciliation",
							postingDate: reconciliation.postingDate,
							lines,
						},
						m,
					)
				: [];
			row.currentQty = current.qty;
			row.currentValuationRate = current.rate;
			row.amountDifference = entries.reduce((sum, entry) => sum.plus(entry.stockValueDifference), ZERO);
			difference = difference.plus(row.amountDifference);
		}
		await m.save(StockReconciliationItem, items);
		reconciliation.differenceAmount = difference;
		await m.save(StockReconciliation, reconciliation);
		const lines = new GlLines();
		lines.add(company.defaultInventoryAccountId, difference, null, {}, "default inventory account");
		lines.add(reconciliation.expenseAccountId, difference.neg(), reconciliation.costCenterId);
		await this.postGl(m, company, doc, reconciliation.postingDate, lines);
	}

	// The voucher's GL, when it has any (a transfer within the one inventory account nets to nothing).
	private async postGl(
		m: EntityManager,
		company: Company,
		doc: Document,
		postingDate: string,
		lines: GlLines,
	) {
		const rows = await lines.toGl(m, company);
		if (!rows.length) return;
		await this.gl.post(
			{
				companyId: doc.companyId,
				voucherNo: doc.name,
				voucherType: doc.doctype,
				postingDate,
				currency: company.currency,
				lines: rows,
			},
			m,
		);
	}
}

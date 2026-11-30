import { Injectable } from "@nestjs/common";
import { landedCostVoucherSchema } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { roundMoney } from "../../core/money";
import {
	PurchaseInvoice,
	PurchaseInvoiceItem,
	PurchaseReceipt,
	PurchaseReceiptItem,
} from "../buying/entities/buying.entity";
import { Company } from "../company/entities/company.entity";
import { DocumentHandler, DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { StockLedgerEntry } from "../platform/entities/stock-ledger-entry.entity";
import { GlLedgerService } from "../platform/gl-ledger.service";
import { StockLedgerService } from "../platform/stock-ledger.service";
import { Item } from "../setup/entities/masters.entity";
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
	LandedCostItem,
	LandedCostReceipt,
	LandedCostTax,
	LandedCostVoucher,
} from "./entities/stock-operations.entity";

const invalid = (message: string) => new BusinessRuleException(message);

export const LANDED_COST_TABLES: DoctypeTables = {
	header: LandedCostVoucher,
	children: { receipts: LandedCostReceipt, items: LandedCostItem, taxes: LandedCostTax },
	series: "MAT-LCV",
};

const RECEIPTS = {
	"Purchase Receipt": { header: PurchaseReceipt, rows: PurchaseReceiptItem },
	"Purchase Invoice": { header: PurchaseInvoice, rows: PurchaseInvoiceItem },
} as const;
type ReceiptType = keyof typeof RECEIPTS;

// Splits an amount over weights in proportion; the last row takes what rounding leaves.
export function distributeCharges(amount: Decimal, weights: Decimal[]): Decimal[] {
	const total = weights.reduce((sum, weight) => sum.plus(weight), ZERO);
	let left = amount;
	return weights.map((weight, index) => {
		if (index === weights.length - 1) return left;
		const share = roundMoney(amount.mul(weight).div(total));
		left = left.minus(share);
		return share;
	});
}

// Landed cost vouchers: charges (freight, duty) added to the value of received stock. Without reposting, the share
// for units still on hand revalues their FIFO layer and the share for units already used goes to Stock Adjustment.
@Injectable()
export class LandedCostService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly transactions: TransactionsService,
		private readonly stock: StockLedgerService,
		private readonly gl: GlLedgerService,
		private readonly checks: LedgerChecksService,
	) {}

	store(): DocumentStore {
		return {
			save: (m, doc, body) => this.save(m, doc, body),
			load: (m, doc) => this.load(m, doc),
			copy: (m, from, to) =>
				copyDocument(m, "Landed Cost Voucher", LANDED_COST_TABLES, from, to, {
					row: (row) => (row.onHandCharges !== undefined ? { onHandCharges: ZERO, usedCharges: ZERO } : {}),
				}),
		};
	}

	handler(): DocumentHandler {
		return {
			onSubmit: (m, doc) => this.submit(m, doc),
			onCancel: async (m, doc) => {
				await this.stock.reverse(doc.companyId, doc.name, m);
				await this.gl.reverse(doc.companyId, doc.name, m);
			},
		};
	}

	status(docstatus: number) {
		return docstatus === 2 ? "Cancelled" : docstatus === 1 ? "Submitted" : "Draft";
	}

	async summaries(docs: Document[]): Promise<Row[]> {
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length
			? await this.dataSource.manager.find(LandedCostVoucher, { where: { id: In(ids) } })
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		return docs.map((doc) => ({
			...doc,
			status: this.status(doc.docstatus),
			date: byId.get(doc.id)?.postingDate ?? null,
			amount: byId.get(doc.id)?.totalTaxesAndCharges ?? null,
		}));
	}

	async load(m: EntityManager, doc: Document): Promise<Row | null> {
		const header = await m.findOne(LandedCostVoucher, { where: { id: doc.id } });
		if (!header) return null;
		const { children } = await documentRows(m, "Landed Cost Voucher", LANDED_COST_TABLES, doc.id);
		return { ...bodyOf(header, children), status: this.status(doc.docstatus) };
	}

	// A new voucher for one submitted receipt (or purchase invoice that updated stock).
	async fromReceipt(m: EntityManager, source: Document) {
		if (source.docstatus !== 1) throw invalid(`${source.doctype} ${source.name} is not submitted`);
		return {
			body: {
				postingDate: today(),
				distributeChargesBasedOn: "Qty",
				receipts: [{ receiptDocumentType: source.doctype, receiptDocumentId: source.id }],
				items: [],
				taxes: [],
			},
		};
	}

	// A receipt (or invoice) cannot be cancelled while a submitted voucher revalues it.
	async assertNotLanded(m: EntityManager, doc: Document) {
		const [voucher] = await m.query(
			`SELECT d.name FROM landed_cost_receipts r JOIN documents d ON d.id = r."parentId"
			 WHERE r."receiptDocumentId" = $1 AND d.docstatus = 1 LIMIT 1`,
			[doc.id],
		);
		if (voucher) {
			throw invalid(
				`Cannot cancel ${doc.doctype} ${doc.name}: Landed Cost Voucher ${voucher.name} is submitted against it`,
			);
		}
	}

	private async save(m: EntityManager, doc: Document, body: unknown) {
		const parsed = landedCostVoucherSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		await this.transactions.fiscalYear(m, company, input.postingDate);
		if (input.postingDate > today()) throw invalid("Posting Date cannot be a future date");

		const typed = new Map<string, Row>((input.items as Row[]).map((row) => [row.receiptItemId, row]));
		const receipts: Row[] = [];
		const items: Row[] = [];
		const seen = new Set<string>();
		for (const [index, entry] of (input.receipts as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const type = entry.receiptDocumentType as ReceiptType;
			if (seen.has(entry.receiptDocumentId)) throw invalid(`${label}: ${type} is listed twice`);
			seen.add(entry.receiptDocumentId);
			const { receiptDoc, header, rows } = await this.receipt(
				m,
				company,
				type,
				entry.receiptDocumentId,
				label,
			);
			receipts.push({
				receiptDocumentType: type,
				receiptDocumentId: receiptDoc.id,
				supplierId: header.supplierId,
				postingDate: header.postingDate,
				grandTotal: header.baseGrandTotal,
			});
			if (!rows.length) throw invalid(`${label}: ${type} ${receiptDoc.name} has no stock items`);
			for (const row of rows) {
				const given = typed.get(row.id);
				if (given?.costCenterId) await this.transactions.costCenter(m, company, given.costCenterId, label);
				items.push({
					receiptDocumentType: type,
					receiptDocumentId: receiptDoc.id,
					receiptItemId: row.id,
					itemId: row.itemId,
					warehouseId: row.warehouseId,
					qty: row.stockQty,
					amount: row.baseNetAmount,
					applicableCharges: given?.applicableCharges ? dec(given.applicableCharges) : ZERO,
					costCenterId: given?.costCenterId ?? row.costCenterId,
					onHandCharges: ZERO,
					usedCharges: ZERO,
				});
			}
		}

		const taxes: Row[] = [];
		for (const [index, tax] of (input.taxes as Row[]).entries()) {
			const account = await this.transactions.ledgerAccount(
				m,
				company,
				tax.expenseAccountId,
				`Row ${index + 1}: expense account`,
			);
			if (account.accountType === "Stock") {
				throw invalid(`Row ${index + 1}: Account ${account.name} cannot be used for landed cost charges`);
			}
			const amount = dec(tax.amount);
			if (!amount.gt(0)) throw invalid(`Row ${index + 1}: Amount must be greater than zero`);
			taxes.push({ expenseAccountId: account.id, description: tax.description, amount });
		}
		const total = taxes.reduce((sum, tax) => sum.plus(tax.amount), ZERO);
		this.distribute(input.distributeChargesBasedOn, total, items);
		await writeDocument(
			m,
			LANDED_COST_TABLES,
			doc,
			{
				postingDate: input.postingDate,
				distributeChargesBasedOn: input.distributeChargesBasedOn,
				totalTaxesAndCharges: total,
			},
			{ receipts, items, taxes },
		);
	}

	// Each row's share of the charges, by its quantity or amount, or as typed (which must add up).
	private distribute(basedOn: string, total: Decimal, items: Row[]) {
		if (basedOn === "Distribute Manually") {
			const typed = items.reduce((sum, row) => sum.plus(row.applicableCharges), ZERO);
			if (!total.isZero() && !typed.eq(total)) {
				throw invalid(
					"Total Applicable Charges in Purchase Receipt Items table must be same as Total Taxes and Charges",
				);
			}
			return;
		}
		const weights = items.map((row) => (basedOn === "Qty" ? row.qty : row.amount));
		if (weights.reduce((sum, weight) => sum.plus(weight), ZERO).isZero()) {
			if (total.isZero()) return;
			throw invalid(
				`Total ${basedOn} of all items is zero. Set 'Distribute Charges Based On' to ${basedOn === "Qty" ? "Amount" : "Qty"}.`,
			);
		}
		distributeCharges(total, weights).forEach((share, n) => (items[n].applicableCharges = share));
	}

	// A submitted receipt (not a return; an invoice must update stock) and its stock rows.
	private async receipt(m: EntityManager, company: Company, type: ReceiptType, id: string, label: string) {
		const receiptDoc = await m.findOneBy(Document, { companyId: company.id, id, doctype: type });
		if (!receiptDoc) throw invalid(`${label}: ${type} does not exist`);
		if (receiptDoc.docstatus !== 1) throw invalid(`${label}: ${type} ${receiptDoc.name} must be submitted`);
		const header = (await m.findOneByOrFail(RECEIPTS[type].header, { id })) as Row;
		if (header.isReturn) throw invalid(`${label}: ${type} ${receiptDoc.name} is a return`);
		if (type === "Purchase Invoice" && !header.updateStock) {
			throw invalid(
				`${label}: Purchase Invoice ${receiptDoc.name} has no stock impact. Please create Landed Cost Vouchers against Invoices that have 'Update Stock' enabled.`,
			);
		}
		const all = (await m.find(RECEIPTS[type].rows, {
			where: { parentId: id },
			order: { idx: "ASC" },
		})) as Row[];
		const stockItems = new Set(
			(await m.find(Item, { where: { id: In(all.map((row) => row.itemId)), isStockItem: true } })).map(
				(item) => item.id,
			),
		);
		return { receiptDoc, header, rows: all.filter((row) => stockItems.has(row.itemId)) };
	}

	private async submit(m: EntityManager, doc: Document) {
		const { header, children } = await documentRows(
			m,
			"Landed Cost Voucher",
			LANDED_COST_TABLES,
			doc.id,
			true,
		);
		const voucher = header as LandedCostVoucher;
		const items = children.items as LandedCostItem[];
		const taxes = children.taxes as LandedCostTax[];
		if (!taxes.length) throw invalid("Add at least one charge");
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		await this.checks.fiscalYear(m, doc.companyId, voucher.postingDate);

		// Each receipt row's own stock ledger row: the receipt's inward rows follow its stock rows in order.
		const sources = new Map<string, StockLedgerEntry>();
		for (const [index, entry] of (children.receipts as LandedCostReceipt[]).entries()) {
			const type = entry.receiptDocumentType as ReceiptType;
			const { receiptDoc, rows } = await this.receipt(
				m,
				company,
				type,
				entry.receiptDocumentId,
				`Row ${index + 1}`,
			);
			const posted = await m.find(StockLedgerEntry, {
				where: { companyId: doc.companyId, voucherNo: receiptDoc.name, voucherType: type, isReversal: false },
				order: { id: "ASC" },
			});
			const inward = posted.filter((row) => row.actualQty.gt(0));
			rows.forEach((row, k) => {
				const sle = inward[k];
				if (!sle || sle.itemId !== row.itemId || sle.warehouseId !== row.warehouseId) {
					throw new Error(`Stock ledger rows of ${type} ${receiptDoc.name} do not match its items`);
				}
				sources.set(row.id, sle);
			});
		}
		const charged = items.filter((row) => !row.applicableCharges.isZero());
		const onHand = await this.stock.revalue(
			{
				companyId: doc.companyId,
				voucherNo: doc.name,
				voucherType: "Landed Cost Voucher",
				postingDate: voucher.postingDate,
				lines: charged.map((row) => ({
					itemId: row.itemId,
					warehouseId: row.warehouseId,
					sourceId: sources.get(row.receiptItemId)!.id,
					charge: row.applicableCharges,
				})),
			},
			m,
		);
		const lines = new GlLines();
		charged.forEach((row, k) => {
			row.onHandCharges = onHand[k];
			row.usedCharges = row.applicableCharges.minus(onHand[k]);
			lines.add(company.defaultInventoryAccountId, row.onHandCharges, null, {}, "default inventory account");
			lines.add(
				company.stockAdjustmentAccountId,
				row.usedCharges,
				row.costCenterId,
				{},
				"stock adjustment account",
			);
		});
		await m.save(LandedCostItem, charged);
		for (const tax of taxes) lines.add(tax.expenseAccountId, tax.amount.neg(), null);
		await this.gl.post(
			{
				companyId: doc.companyId,
				voucherNo: doc.name,
				voucherType: "Landed Cost Voucher",
				postingDate: voucher.postingDate,
				currency: company.currency,
				lines: await lines.toGl(m, company),
			},
			m,
		);
	}
}

import { ManufacturingExtendedService } from "../manufacturing/manufacturing-extended.service";
import { PurchaseInvoicePaymentSchedule, PurchaseOrderPaymentSchedule } from "./entities/buying.entity";
import { paymentSchedule, settledSchedule } from "../transactions/payment-schedule";
import { applyPutaway } from "../stock-operations/putaway";
import { BusinessRuleException, validationError } from "../../common/errors";
import { Injectable, NotFoundException } from "@nestjs/common";
import { buyingSchemas, computeTotals, purchaseReceiptSchema, type BuyingDoctype } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { Company } from "../company/entities/company.entity";
import { DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { Account, AssetCategory, Item, Supplier } from "../setup/entities/masters.entity";
import {
	bodyOf,
	copyDocument,
	dec,
	DoctypeTables,
	documentRows,
	basePayableTotal,
	headerTotals,
	itemTotals,
	mappedTaxes,
	payableTotal,
	Row,
	storedTaxes,
	today,
	toTotalsTax,
	totalsOfRows,
	writeDocument,
	ZERO,
} from "../transactions/document-tables";
import { BUYING_SIDE, ItemFacts, TransactionsService } from "../transactions/transactions.service";
import {
	PurchaseInvoice,
	PurchaseInvoiceItem,
	PurchaseInvoiceTax,
	MaterialRequest,
	MaterialRequestItem,
	PurchaseOrder,
	PurchaseOrderItem,
	PurchaseOrderTax,
	PurchaseReceipt,
	PurchaseReceiptItem,
	PurchaseReceiptTax,
	RequestForQuotation,
	RequestForQuotationItem,
	RequestForQuotationSupplier,
	SupplierQuotation,
	SupplierQuotationItem,
	SupplierQuotationTax,
} from "./entities/buying.entity";

const invalid = (message: string) => new BusinessRuleException(message);

export type { ItemFacts, Row };
export { payableTotal, toTotalsTax };

// The buying documents and the purchase receipt (a stock document that shares their rules).
export type BuyingDocType = BuyingDoctype | "Purchase Receipt";

export const BUYING_TABLES: Record<BuyingDocType, DoctypeTables> = {
	"Request for Quotation": {
		header: RequestForQuotation,
		children: { items: RequestForQuotationItem, suppliers: RequestForQuotationSupplier },
		series: "PUR-RFQ",
	},
	"Supplier Quotation": {
		header: SupplierQuotation,
		children: { items: SupplierQuotationItem, taxes: SupplierQuotationTax },
		series: "PUR-SQTN",
	},
	"Purchase Order": {
		header: PurchaseOrder,
		children: {
			items: PurchaseOrderItem,
			taxes: PurchaseOrderTax,
			paymentSchedule: PurchaseOrderPaymentSchedule,
		},
		series: "PUR-ORD",
	},
	"Purchase Invoice": {
		header: PurchaseInvoice,
		children: {
			items: PurchaseInvoiceItem,
			taxes: PurchaseInvoiceTax,
			paymentSchedule: PurchaseInvoicePaymentSchedule,
		},
		series: "ACC-PINV",
	},
	"Purchase Receipt": {
		header: PurchaseReceipt,
		children: { items: PurchaseReceiptItem, taxes: PurchaseReceiptTax },
		series: "MAT-PRE",
	},
};

// A receipt's or delivery note's status from its billed and returned percentages.
export function deliveryStatus(header: Row) {
	if (header.isReturn) return "Return";
	if (dec(header.perReturned).gte(100)) return "Return Issued";
	return dec(header.perBilled).lt(100) ? "To Bill" : "Completed";
}

// A supplier on hold blocks what its hold type covers until the release date.
export function assertNotOnHold(supplier: Supplier, what: "Invoices" | "Orders") {
	const held = supplier.holdType === "All" || (what === "Invoices" && supplier.holdType === "Invoices");
	if (supplier.onHold && held && (!supplier.releaseDate || supplier.releaseDate > today())) {
		throw invalid(
			`Supplier ${supplier.name} is on hold${supplier.releaseDate ? ` until ${supplier.releaseDate}` : ""}`,
		);
	}
}

// Request for Quotation, Supplier Quotation, Purchase Order and Purchase Invoice: validation, totals, storage in
// typed tables, status and mapping one document to the next. Posting is in PurchaseInvoicePostingService.
@Injectable()
export class BuyingDocumentsService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly transactions: TransactionsService,
		private readonly extended: ManufacturingExtendedService,
	) {}

	store(doctype: BuyingDocType): DocumentStore {
		return {
			save: (m, doc, body) => this.save(m, doctype, doc, body),
			load: (m, doc) => this.load(m, doctype, doc),
			copy: (m, from, to) => this.copy(m, doctype, from, to),
		};
	}

	// The header and child rows of a document, as stored. Throws when it was never saved.
	rows(m: EntityManager, doctype: BuyingDocType, id: string, lock = false) {
		return documentRows(m, doctype, BUYING_TABLES[doctype], id, lock);
	}

	// The status shown on the form and the list, from the stored state and today's date.
	status(
		doctype: BuyingDocType,
		docstatus: number,
		header: Row | null,
		extra: { hasReturns?: boolean } = {},
	) {
		if (docstatus === 2) return "Cancelled";
		if (doctype === "Purchase Order" && header) {
			if (docstatus === 0) return header.approvalState === "Approved" ? "Draft" : header.approvalState;
			if (header.closed) return "Closed";
			if (header.onHold) return "On Hold";
			const received = dec(header.perReceived).gte(100);
			const billed = dec(header.perBilled).gte(100);
			if (received && billed) return "Completed";
			if (received) return "To Bill";
			if (billed) return "To Receive";
			return "To Receive and Bill";
		}
		if (docstatus === 0) return "Draft";
		if (doctype === "Purchase Receipt" && header) return deliveryStatus(header);
		if (doctype === "Supplier Quotation" && header?.validTill && header.validTill < today()) return "Expired";
		if (doctype === "Purchase Invoice" && header) {
			if (header.isReturn) return "Return";
			const outstanding = dec(header.outstandingAmount);
			if (outstanding.lte(0)) return extra.hasReturns ? "Debit Note Issued" : "Paid";
			return header.dueDate < today() ? "Overdue" : "Unpaid";
		}
		return "Submitted";
	}

	// For the list: each document's status, supplier, date and grand total.
	async summaries(doctype: BuyingDocType, docs: Document[]): Promise<Row[]> {
		const m = this.dataSource.manager;
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length ? await m.find(BUYING_TABLES[doctype].header, { where: { id: In(ids) } }) : [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		const supplierIds = [...new Set(headers.map((row) => row.supplierId).filter(Boolean))];
		const suppliers = supplierIds.length ? await m.find(Supplier, { where: { id: In(supplierIds) } }) : [];
		const supplierName = new Map(suppliers.map((row) => [row.id, row.name]));
		const returns =
			doctype === "Purchase Invoice" ? await this.invoicesWithReturns(m, ids) : new Set<string>();
		return docs.map((doc) => {
			const header = byId.get(doc.id) ?? null;
			return {
				...doc,
				status: this.status(doctype, doc.docstatus, header, { hasReturns: returns.has(doc.id) }),
				supplier: header?.supplierId ? supplierName.get(header.supplierId) : null,
				date: header?.postingDate ?? header?.transactionDate ?? null,
				grandTotal: header?.grandTotal ?? null,
				currency: header?.currency ?? null,
			};
		});
	}

	async invoicesWithReturns(m: EntityManager, ids: string[]): Promise<Set<string>> {
		if (!ids.length) return new Set();
		const rows: { id: string }[] = await m.query(
			`SELECT DISTINCT r."returnAgainstId" AS id FROM purchase_invoices r JOIN documents d ON d.id = r.id
			 WHERE d.docstatus = 1 AND r."returnAgainstId" = ANY($1::uuid[])`,
			[ids],
		);
		return new Set(rows.map((row) => row.id));
	}

	// The body as the form edits it: header fields, child rows (with their ids, which later documents link to) and
	// computed fields.
	async load(m: EntityManager, doctype: BuyingDocType, doc: Document): Promise<Row | null> {
		const header = await m.findOne(BUYING_TABLES[doctype].header, { where: { id: doc.id } });
		if (!header) return null;
		const { children } = await this.rows(m, doctype, doc.id);
		const hasReturns =
			doctype === "Purchase Invoice" && (await this.invoicesWithReturns(m, [doc.id])).has(doc.id);
		if (doctype === "Purchase Invoice") children.paymentSchedule = await settledSchedule(m, doctype, doc.id);
		return {
			...bodyOf(header, children),
			status: this.status(doctype, doc.docstatus, header, { hasReturns }),
		};
	}

	// An amendment starts as a copy of the cancelled document, without what submitting it changed.
	async copy(m: EntityManager, doctype: BuyingDocType, from: Document, to: Document): Promise<void> {
		await copyDocument(m, doctype, BUYING_TABLES[doctype], from, to, {
			header:
				doctype === "Purchase Order"
					? { approvalState: "Draft", onHold: false, closed: false }
					: doctype === "Purchase Receipt"
						? { perBilled: ZERO, perReturned: ZERO }
						: {},
			row: (row) => ({
				...(row.receivedQty !== undefined ? { receivedQty: ZERO, billedAmount: ZERO } : {}),
				...(row.billedAmount !== undefined ? { billedAmount: ZERO } : {}),
				...(row.returnedQty !== undefined ? { returnedQty: ZERO } : {}),
				...(row.quoteStatus !== undefined ? { quoteStatus: "Pending" } : {}),
			}),
		});
	}

	// Validates a draft's body, computes its totals and writes it.
	async save(m: EntityManager, doctype: BuyingDocType, doc: Document, body: unknown): Promise<void> {
		const schema = doctype === "Purchase Receipt" ? purchaseReceiptSchema : buyingSchemas[doctype];
		const parsed = schema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const tables = BUYING_TABLES[doctype];
		const existing = await m.findOne(tables.header, { where: { id: doc.id } });
		if (doctype === "Purchase Order" && existing?.approvalState === "Pending Approval") {
			throw new BusinessRuleException(`Purchase Order ${doc.name} is pending approval and cannot be changed`);
		}

		const { header, children } =
			doctype === "Request for Quotation"
				? await this.prepareRfq(m, company, input)
				: await this.preparePriced(m, company, doctype, input);

		await writeDocument(
			m,
			tables,
			doc,
			{
				...header,
				...(doctype === "Purchase Order"
					? { approvalState: existing?.approvalState ?? "Draft", perReceived: ZERO, perBilled: ZERO }
					: doctype === "Purchase Receipt"
						? { perBilled: ZERO, perReturned: ZERO }
						: {}),
			},
			children,
		);
	}

	// The facts and totals of a saved priced document, recomputed from its rows (what posting needs).
	async totalsOf(m: EntityManager, header: Row, items: Row[], taxes: Row[]) {
		const facts = await this.transactions.itemFacts(m, header.companyId, items);
		return { facts, totals: totalsOfRows(header, items, taxes, facts) };
	}

	private async prepareRfq(m: EntityManager, company: Company, input: Row) {
		const suppliers: Row[] = [];
		const seen = new Set<string>();
		for (const [index, row] of (input.suppliers as Row[]).entries()) {
			const supplier = await this.transactions.party(
				m,
				company,
				BUYING_SIDE,
				row.supplierId,
				`Supplier row ${index + 1}`,
			);
			if (seen.has(supplier.id)) throw invalid(`Supplier ${supplier.name} is listed twice`);
			seen.add(supplier.id);
			suppliers.push({
				supplierId: supplier.id,
				email: row.email ?? supplier.email,
				sendEmail: row.sendEmail,
			});
		}
		const items: Row[] = [];
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			if (!dec(row.qty).gt(0)) throw invalid(`${label}: Quantity must be greater than zero`);
			const checked = await this.transactions.itemRow(
				m,
				company,
				BUYING_SIDE,
				{},
				{ ...row, warehouseId: null },
				label,
				{
					isReturn: false,
					returnNoun: "",
					needsWarehouse: () => false,
				},
			);
			const { item } = checked;
			const { uomId, conversionFactor } = checked.fields;
			const scheduleDate = row.scheduleDate ?? input.scheduleDate;
			if (scheduleDate && scheduleDate < input.transactionDate) {
				throw invalid(`${label}: Required By date cannot be before the transaction date`);
			}
			const warehouseId = row.warehouseId ?? item.defaultWarehouseId;
			if (warehouseId) await this.transactions.warehouse(m, company, warehouseId, label);
			items.push({
				itemId: item.id,
				qty: dec(row.qty),
				uomId,
				conversionFactor,
				stockQty: dec(row.qty).mul(conversionFactor),
				warehouseId,
				scheduleDate,
				description: row.description ?? item.description,
			});
		}
		return {
			header: {
				transactionDate: input.transactionDate,
				scheduleDate: input.scheduleDate,
				messageForSupplier: input.messageForSupplier,
			},
			children: { items, suppliers },
		};
	}

	private async preparePriced(m: EntityManager, company: Company, doctype: BuyingDocType, input: Row) {
		const isInvoice = doctype === "Purchase Invoice";
		const isReceipt = doctype === "Purchase Receipt";
		const isOrder = doctype === "Purchase Order";
		const isReturn = (isInvoice || isReceipt) && input.isReturn;
		const returnNoun = isReceipt ? "return" : "debit note";
		const supplier = await this.transactions.party(m, company, BUYING_SIDE, input.supplierId);
		const date = isInvoice || isReceipt ? input.postingDate : input.transactionDate;
		const original =
			(isInvoice || isReceipt) && input.returnAgainstId
				? await this.transactions.returnAgainst(
						m,
						company,
						BUYING_SIDE,
						isReceipt ? PurchaseReceipt : PurchaseInvoice,
						doctype,
						returnNoun,
						input,
					)
				: null;
		const { currency, conversionRate } = await this.transactions.currency(
			m,
			company,
			BUYING_SIDE,
			supplier,
			input,
			date,
		);
		await this.transactions.priceList(m, company, BUYING_SIDE, input.buyingPriceListId);
		if (input.setWarehouseId)
			await this.transactions.warehouse(m, company, input.setWarehouseId, "Set Warehouse");
		const taxes = await this.transactions.taxes(m, company, BUYING_SIDE, input);

		// Dates.
		if (isInvoice) {
			await this.transactions.fiscalYear(m, company, input.postingDate);
			if (input.dueDate && input.dueDate < input.postingDate) {
				throw invalid("Due Date cannot be before Posting Date");
			}
		}
		if (isReceipt) {
			await this.transactions.fiscalYear(m, company, input.postingDate);
			if (input.postingDate > today()) throw invalid("Posting Date cannot be a future date");
		}
		if (doctype === "Supplier Quotation" && input.validTill && input.validTill < date) {
			throw invalid("Valid till date cannot be before transaction date");
		}
		if (isOrder && input.scheduleDate < date)
			throw invalid("Required By date cannot be before the order date");

		// Items, split over their putaway rules first when asked.
		if (isReceipt && input.applyPutawayRule && !isReturn) {
			input.items = await applyPutaway(
				m,
				company.id,
				(input.items as Row[]).map((row) => ({
					...row,
					warehouseId: row.warehouseId ?? input.setWarehouseId,
				})),
				{ warehouse: "warehouseId" },
			);
		}
		const rows: Row[] = [];
		const facts: ItemFacts[] = [];
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			// A row drawing on a blanket order takes its rate when it has none.
			if (isOrder && row.blanketOrderId) {
				const blanket = await this.extended.blanketRow(
					m,
					company.id,
					row.blanketOrderId,
					{ type: "Purchasing", partyId: supplier.id, date },
					row.itemId,
					label,
				);
				row.rate ??= blanket.rate.toString();
			}
			const checked = await this.transactions.itemRow(m, company, BUYING_SIDE, input, row, label, {
				isReturn,
				returnNoun,
				needsWarehouse: () => isOrder || isReceipt || (isInvoice && input.updateStock),
			});
			const { item } = checked;
			const tracked: Row = {};
			if (isReceipt) {
				Object.assign(
					tracked,
					await this.transactions.tracking(m, company, item, row, checked.fields, label, !isReturn),
				);
			} else if (isInvoice && input.updateStock && (item.hasBatchNo || item.hasSerialNo)) {
				throw invalid(
					`${label}: ${item.name} has batches or serial numbers; receive it on a Purchase Receipt instead`,
				);
			}
			const scheduleDate = isOrder ? (row.scheduleDate ?? input.scheduleDate) : undefined;
			if (isOrder && scheduleDate < date) {
				throw invalid(`${label}: Required By date cannot be before the order date`);
			}

			const linked: Row = {};
			const link = { side: BUYING_SIDE, partyId: supplier.id, currency, itemId: item.id, label };
			if (doctype === "Supplier Quotation" && row.requestForQuotationItemId) {
				linked.requestForQuotationItemId = await this.rfqLink(m, company, supplier, item, row, label);
			}
			if (isOrder && row.supplierQuotationItemId) {
				const source = {
					doctype: "Supplier Quotation",
					rows: SupplierQuotationItem,
					header: SupplierQuotation,
				};
				linked.supplierQuotationItemId = (
					await this.transactions.sourceLink(m, company, source, row.supplierQuotationItemId, link)
				).id;
			}
			if (isOrder && row.materialRequestItemId) {
				linked.materialRequestItemId = await this.requestLink(
					m,
					company,
					item,
					row.materialRequestItemId,
					label,
				);
			}
			if ((isInvoice || isReceipt) && row.purchaseOrderItemId) {
				const source = {
					doctype: "Purchase Order",
					rows: PurchaseOrderItem,
					header: PurchaseOrder,
					isOrder: true,
				};
				linked.purchaseOrderItemId = (
					await this.transactions.sourceLink(m, company, source, row.purchaseOrderItemId, link)
				).id;
			}
			if (isInvoice && row.purchaseReceiptItemId) {
				if (input.updateStock) {
					throw invalid(`${label}: an invoice of a Purchase Receipt's rows cannot update stock`);
				}
				const source = { doctype: "Purchase Receipt", rows: PurchaseReceiptItem, header: PurchaseReceipt };
				const received = await this.transactions.sourceLink(
					m,
					company,
					source,
					row.purchaseReceiptItemId,
					link,
				);
				const receipt = await m.findOneByOrFail(PurchaseReceipt, { id: received.parentId });
				if (receipt.isReturn) throw invalid(`${label}: a returned Purchase Receipt cannot be invoiced`);
				linked.purchaseReceiptItemId = received.id;
			}
			if (original) {
				linked.returnAgainstItemId = await this.transactions.returnRow(
					m,
					isReceipt ? PurchaseReceiptItem : PurchaseInvoiceItem,
					original,
					item,
					row,
					label,
					doctype,
				);
			}
			if (isInvoice) linked.projectId = await this.transactions.project(m, company, row.projectId, label);
			rows.push({
				...checked.fields,
				...tracked,
				expenseAccountId: row.expenseAccountId,
				...(isOrder ? { scheduleDate, blanketOrderId: row.blanketOrderId ?? null } : {}),
				...linked,
			});
			facts.push(checked.facts);
		}

		const totals = computeTotals({
			items: rows.map((row, n) => ({
				qty: row.qty,
				rate: row.rate,
				priceListRate: row.priceListRate,
				discountPercentage: row.discountPercentage,
				conversionFactor: row.conversionFactor,
				isStockItem: facts[n].isStockItem,
				itemTaxRates: facts[n].itemTaxRates,
			})),
			taxes: taxes.map(toTotalsTax),
			conversionRate,
			disableRoundedTotal: input.disableRoundedTotal,
		});

		const header: Row = {
			supplierId: supplier.id,
			currency,
			conversionRate,
			buyingPriceListId: input.buyingPriceListId,
			setWarehouseId: input.setWarehouseId,
			taxesAndChargesTemplateId: input.taxesAndChargesTemplateId,
			disableRoundedTotal: input.disableRoundedTotal,
			remarks: input.remarks,
			...headerTotals(totals),
		};
		if (doctype === "Supplier Quotation") {
			Object.assign(header, {
				transactionDate: input.transactionDate,
				validTill: input.validTill,
				quotationNumber: input.quotationNumber,
			});
		}
		if (isOrder) Object.assign(header, { transactionDate: date, scheduleDate: input.scheduleDate });
		if (isReceipt) {
			if (!facts.some((fact) => fact.isStockItem || fact.item.isFixedAsset)) {
				throw invalid("Purchase Receipt must have at least one stock item or fixed asset");
			}
			for (const [n, row] of rows.entries()) {
				if (facts[n].item.isFixedAsset)
					await this.expenseAccount(m, company, input, facts[n], row, `Row ${n + 1}`);
				if (row.purchaseOrderItemId && !isReturn) {
					const ordered = await m.findOneByOrFail(PurchaseOrderItem, { id: row.purchaseOrderItemId });
					this.transactions.sameRate(
						ordered,
						totals.items[n].rate,
						row.conversionFactor,
						`Row ${n + 1}`,
						"Purchase Order",
					);
				}
			}
			Object.assign(header, {
				postingDate: input.postingDate,
				isReturn: input.isReturn,
				returnAgainstId: input.returnAgainstId,
				applyPutawayRule: input.applyPutawayRule && !isReturn,
			});
		}
		// Purchase invoice: the payable account, expense accounts (perpetual inventory) and the same rate as the order.
		if (isInvoice) {
			const creditToId = supplier.payableAccountId ?? company.defaultPayableAccountId;
			const creditTo = creditToId
				? await m.findOneBy(Account, { companyId: company.id, id: creditToId })
				: null;
			if (!creditTo || creditTo.isGroup || creditTo.accountType !== "Payable") {
				throw invalid(
					"Set a Payable ledger account on the supplier or as the company's default payable account",
				);
			}
			for (const [n, row] of rows.entries()) {
				row.expenseAccountId = await this.expenseAccount(m, company, input, facts[n], row, `Row ${n + 1}`);
				if (row.purchaseOrderItemId) {
					const ordered = await m.findOneByOrFail(PurchaseOrderItem, { id: row.purchaseOrderItemId });
					this.transactions.sameRate(
						ordered,
						totals.items[n].rate,
						row.conversionFactor,
						`Row ${n + 1}`,
						"Purchase Order",
					);
				}
				if (row.purchaseReceiptItemId && !isReturn) {
					const received = await m.findOneByOrFail(PurchaseReceiptItem, { id: row.purchaseReceiptItemId });
					this.transactions.sameRate(
						received,
						totals.items[n].rate,
						row.conversionFactor,
						`Row ${n + 1}`,
						"Purchase Receipt",
					);
				}
			}
			Object.assign(header, {
				postingDate: input.postingDate,
				dueDate: input.dueDate,
				billNo: input.billNo,
				billDate: input.billDate,
				updateStock: input.updateStock,
				isReturn: input.isReturn,
				returnAgainstId: input.returnAgainstId,
				creditToId: creditTo.id,
				// What the party owes in the company currency; the ledger keeps it once submitted.
				outstandingAmount: isReturn && original ? ZERO : basePayableTotal(header as never),
			});
		}

		// The payment schedule (and an invoice's due date, its last term's).
		let scheduleRows: Row[] = [];
		if (isOrder || isInvoice) {
			const scheduled = isReturn
				? null
				: await paymentSchedule(m, {
						companyId: company.id,
						templateId: input.paymentTermsTemplateId,
						partyTemplateId: supplier.paymentTermsTemplateId,
						typed: input.paymentSchedule,
						date,
						dueDate: isInvoice ? input.dueDate : null,
						isInvoice,
						grandTotal: payableTotal(totals),
						baseGrandTotal: basePayableTotal(header as never),
					});
			header.paymentTermsTemplateId = scheduled?.templateId ?? null;
			scheduleRows = scheduled?.rows ?? [];
			if (isInvoice) header.dueDate = scheduled?.dueDate ?? input.dueDate ?? input.postingDate;
		}

		const items = rows.map((row, n) => {
			const out: Row = { ...row, ...itemTotals(totals, n) };
			if (isOrder) Object.assign(out, { receivedQty: ZERO, billedAmount: ZERO });
			if (isInvoice) out.returnedQty = ZERO;
			if (isReceipt) Object.assign(out, { billedAmount: ZERO, returnedQty: ZERO });
			if (!isInvoice) delete out.expenseAccountId;
			return out;
		});
		return {
			header,
			children: {
				items,
				taxes: storedTaxes(taxes, totals),
				...(isOrder || isInvoice ? { paymentSchedule: scheduleRows } : {}),
			},
		};
	}

	// Perpetual inventory: a stock item posts to inventory when the invoice updates stock, else to Stock Received But
	// Not Billed; any other item to its expense account (the row's, else the company's default).
	private async expenseAccount(
		m: EntityManager,
		company: Company,
		input: Row,
		facts: ItemFacts,
		row: Row,
		label: string,
	) {
		let id: string | null;
		let what: string;
		if (facts.item.isFixedAsset && row.purchaseReceiptItemId) {
			// Billing a received asset clears what the receipt credited.
			id = company.assetReceivedButNotBilledId;
			what = "Asset Received But Not Billed account";
		} else if (facts.item.isFixedAsset) {
			// A fixed asset is bought onto its category's CWIP account (when it uses CWIP) or fixed asset account.
			const category = facts.item.assetCategoryId
				? await m.findOneBy(AssetCategory, { companyId: company.id, id: facts.item.assetCategoryId })
				: null;
			if (category?.enableCwipAccounting) {
				id = category.capitalWorkInProgressAccountId ?? company.capitalWorkInProgressAccountId;
				what = "asset category's or company's Capital Work in Progress account";
			} else {
				id = category?.fixedAssetAccountId ?? null;
				what = "asset category's fixed asset account";
			}
		} else if (facts.isStockItem && input.updateStock) {
			id = company.defaultInventoryAccountId;
			what = "default inventory account";
		} else if (facts.isStockItem) {
			id = company.stockReceivedButNotBilledId;
			what = "Stock Received But Not Billed account";
		} else {
			id = row.expenseAccountId ?? company.defaultExpenseAccountId;
			what = "expense account";
		}
		const account = id ? await m.findOneBy(Account, { companyId: company.id, id }) : null;
		if (!account) throw invalid(`${label}: set the company's ${what}`);
		if (account.isGroup || account.disabled)
			throw invalid(`${label}: ${account.name} must be an enabled ledger account`);
		return account.id;
	}

	// A row of a submitted purchase material request, of the same item.
	private async requestLink(m: EntityManager, company: Company, item: Item, id: string, label: string) {
		const requested = await m.findOneBy(MaterialRequestItem, { companyId: company.id, id });
		if (!requested) throw invalid(`${label}: the linked Material Request row does not exist`);
		const doc = await m.findOneByOrFail(Document, { id: requested.parentId });
		const request = await m.findOneByOrFail(MaterialRequest, { id: requested.parentId });
		if (doc.docstatus !== 1) throw invalid(`${label}: Material Request ${doc.name} is not submitted`);
		if (request.materialRequestType !== "Purchase") {
			throw invalid(`${label}: Material Request ${doc.name} is not for purchase`);
		}
		if (requested.itemId !== item.id)
			throw invalid(`${label}: the item differs from Material Request ${doc.name}`);
		return requested.id;
	}

	private async rfqLink(
		m: EntityManager,
		company: Company,
		supplier: Supplier,
		item: Item,
		row: Row,
		label: string,
	) {
		const rfqItem = await m.findOneBy(RequestForQuotationItem, {
			companyId: company.id,
			id: row.requestForQuotationItemId,
		});
		if (!rfqItem) throw invalid(`${label}: the linked Request for Quotation row does not exist`);
		const doc = await m.findOneByOrFail(Document, { id: rfqItem.parentId });
		if (doc.docstatus !== 1) throw invalid(`${label}: Request for Quotation ${doc.name} is not submitted`);
		if (rfqItem.itemId !== item.id)
			throw invalid(`${label}: the item differs from Request for Quotation ${doc.name}`);
		if (
			!(await m.existsBy(RequestForQuotationSupplier, {
				parentId: rfqItem.parentId,
				supplierId: supplier.id,
			}))
		) {
			throw invalid(`Supplier ${supplier.name} is not on Request for Quotation ${doc.name}`);
		}
		return rfqItem.id;
	}

	// The ids of the stock and fixed asset items among the rows (what a receipt or delivery note carries).
	async goodsItems(m: EntityManager, rows: Row[]) {
		const items = rows.length ? await m.find(Item, { where: { id: In(rows.map((row) => row.itemId)) } }) : [];
		return new Set(items.filter((item) => item.isStockItem || item.isFixedAsset).map((item) => item.id));
	}

	// A receipt's billed and returned percentages, from its rows.
	async refreshReceiptProgress(m: EntityManager, receiptId: string) {
		const receipt = await m.findOneByOrFail(PurchaseReceipt, { id: receiptId });
		const rows = await m.find(PurchaseReceiptItem, { where: { parentId: receiptId } });
		Object.assign(receipt, this.transactions.deliveryProgress(rows));
		await m.save(PurchaseReceipt, receipt);
	}

	// Received and billed percentages of an order, from its rows. Received counts stock items only.
	refreshOrderProgress(m: EntityManager, orderId: string) {
		return this.transactions.refreshOrderProgress(
			m,
			{ header: PurchaseOrder, rows: PurchaseOrderItem },
			orderId,
			{ qty: "receivedQty", percent: "perReceived" },
		);
	}

	// Bodies for a new draft made from a submitted source document.
	async mapped(
		m: EntityManager,
		target: BuyingDocType,
		source: BuyingDocType | "Material Request",
		doc: Document,
		options: { supplierId?: string },
	): Promise<{ body: Row; series?: string }> {
		if (doc.docstatus !== 1) throw new BusinessRuleException(`${source} ${doc.name} is not submitted`);
		if (target === "Purchase Order" && source === "Material Request") {
			const header = await m.findOneByOrFail(MaterialRequest, { id: doc.id });
			const rows = await m.find(MaterialRequestItem, { where: { parentId: doc.id }, order: { idx: "ASC" } });
			if (header.materialRequestType !== "Purchase")
				throw invalid(`Material Request ${doc.name} is not for purchase`);
			if (!options.supplierId) throw invalid(`Choose a supplier for the Purchase Order`);
			const items = rows
				.map((row) => ({ row, left: row.stockQty.minus(row.orderedQty).div(row.conversionFactor) }))
				.filter(({ left }) => left.gt(0))
				.map(({ row, left }) => ({
					itemId: row.itemId,
					uomId: row.uomId,
					qty: left.toDecimalPlaces(4, Decimal.ROUND_DOWN).toString(),
					warehouseId: row.warehouseId,
					scheduleDate: row.scheduleDate && row.scheduleDate > today() ? row.scheduleDate : today(),
					materialRequestItemId: row.id,
				}));
			if (!items.length) throw invalid(`Material Request ${doc.name} is fully ordered`);
			const scheduleDate = items.reduce(
				(first, row) => (row.scheduleDate < first ? row.scheduleDate : first),
				items[0].scheduleDate,
			);
			return {
				body: { supplierId: options.supplierId, transactionDate: today(), scheduleDate, items },
			};
		}
		const { header, children } = await this.rows(m, source as BuyingDocType, doc.id);
		const taxes = mappedTaxes(children.taxes ?? []);
		const priced = (row: Row) => ({
			itemId: row.itemId,
			uomId: row.uomId,
			rate: row.rate.toString(),
			priceListRate: row.priceListRate?.toString() ?? null,
			discountPercentage: row.discountPercentage?.toString() ?? null,
			itemTaxTemplateId: row.itemTaxTemplateId,
			warehouseId: row.warehouseId,
			costCenterId: row.costCenterId,
			description: row.description,
		});
		const pricedHeader = {
			supplierId: header.supplierId,
			paymentTermsTemplateId: header.paymentTermsTemplateId ?? null,
			currency: header.currency,
			conversionRate: header.conversionRate?.toString(),
			buyingPriceListId: header.buyingPriceListId,
			setWarehouseId: header.setWarehouseId,
			taxesAndChargesTemplateId: header.taxesAndChargesTemplateId,
			disableRoundedTotal: header.disableRoundedTotal,
			taxes,
		};

		if (target === "Supplier Quotation" && source === "Request for Quotation") {
			const supplierId = options.supplierId;
			if (!supplierId || !children.suppliers.some((row) => row.supplierId === supplierId)) {
				throw invalid(`Choose one of the suppliers on Request for Quotation ${doc.name}`);
			}
			return {
				body: {
					supplierId,
					transactionDate: today(),
					items: children.items.map((row) => ({
						itemId: row.itemId,
						qty: row.qty.toString(),
						uomId: row.uomId,
						warehouseId: row.warehouseId,
						description: row.description,
						requestForQuotationItemId: row.id,
					})),
				},
			};
		}
		if (target === "Purchase Order" && source === "Supplier Quotation") {
			return {
				body: {
					...pricedHeader,
					transactionDate: today(),
					scheduleDate: today(),
					items: children.items.map((row) => ({
						...priced(row),
						qty: row.qty.toString(),
						supplierQuotationItemId: row.id,
					})),
				},
			};
		}
		if (target === "Purchase Invoice" && source === "Purchase Order") {
			if (header.onHold || header.closed) {
				throw invalid(`Purchase Order ${doc.name} is ${header.onHold ? "on hold" : "closed"}`);
			}
			// What is left to bill, by amount, as ERPNext maps it.
			const items = children.items
				.map((row) => {
					const left = row.amount.minus(row.billedAmount);
					const qty = row.rate.isZero() ? row.qty : left.div(row.rate).toDecimalPlaces(4, Decimal.ROUND_DOWN);
					return { row, qty };
				})
				.filter(({ qty }) => qty.gt(0))
				.map(({ row, qty }) => ({ ...priced(row), qty: qty.toString(), purchaseOrderItemId: row.id }));
			if (!items.length) throw invalid(`Purchase Order ${doc.name} is fully billed`);
			return { body: { ...pricedHeader, postingDate: today(), items } };
		}
		if (target === "Purchase Receipt" && source === "Purchase Order") {
			if (header.onHold || header.closed) {
				throw invalid(`Purchase Order ${doc.name} is ${header.onHold ? "on hold" : "closed"}`);
			}
			// What is left to receive of the stock and fixed asset rows.
			const goods = await this.goodsItems(m, children.items);
			const items = children.items
				.filter((row) => goods.has(row.itemId))
				.map((row) => ({ row, left: row.stockQty.minus(row.receivedQty).div(row.conversionFactor) }))
				.filter(({ left }) => left.gt(0))
				.map(({ row, left }) => ({
					...priced(row),
					qty: left.toDecimalPlaces(4, Decimal.ROUND_DOWN).toString(),
					purchaseOrderItemId: row.id,
				}));
			if (!items.length) throw invalid(`Purchase Order ${doc.name} is fully received`);
			return { body: { ...pricedHeader, postingDate: today(), items } };
		}
		if (target === "Purchase Invoice" && source === "Purchase Receipt") {
			if (header.isReturn) throw invalid(`Purchase Receipt ${doc.name} is a return`);
			// What is left to bill, by amount.
			const items = children.items
				.map((row) => {
					const left = row.amount.minus(row.billedAmount);
					const qty = row.rate.isZero() ? row.qty : left.div(row.rate).toDecimalPlaces(4, Decimal.ROUND_DOWN);
					return { row, qty };
				})
				.filter(({ qty }) => qty.gt(0))
				.map(({ row, qty }) => ({
					...priced(row),
					qty: qty.toString(),
					purchaseOrderItemId: row.purchaseOrderItemId,
					purchaseReceiptItemId: row.id,
				}));
			if (!items.length) throw invalid(`Purchase Receipt ${doc.name} is fully billed`);
			return { body: { ...pricedHeader, postingDate: today(), updateStock: false, items } };
		}
		if (target === "Purchase Receipt" && source === "Purchase Receipt") {
			if (header.isReturn) throw invalid(`Purchase Receipt ${doc.name} is itself a return`);
			const items = children.items
				.map((row) => ({ row, left: row.stockQty.minus(row.returnedQty).div(row.conversionFactor) }))
				.filter(({ left }) => left.gt(0))
				.map(({ row, left }) => ({
					...priced(row),
					qty: left.neg().toDecimalPlaces(4).toString(),
					batchId: row.batchId,
					serialNos: row.serialNos ?? [],
					purchaseOrderItemId: row.purchaseOrderItemId,
					returnAgainstItemId: row.id,
				}));
			if (!items.length) throw invalid(`Everything on Purchase Receipt ${doc.name} has been returned`);
			return {
				series: "MAT-PR-RET",
				body: {
					...pricedHeader,
					taxes: mappedTaxes(children.taxes ?? [], true),
					postingDate: today(),
					isReturn: true,
					returnAgainstId: header.id,
					items,
				},
			};
		}
		if (target === "Purchase Invoice" && source === "Purchase Invoice") {
			if (header.isReturn) throw invalid(`Purchase Invoice ${doc.name} is itself a debit note`);
			const items = children.items
				.map((row) => ({ row, left: row.stockQty.minus(row.returnedQty).div(row.conversionFactor) }))
				.filter(({ left }) => left.gt(0))
				.map(({ row, left }) => ({
					...priced(row),
					qty: left.neg().toDecimalPlaces(4).toString(),
					expenseAccountId: row.expenseAccountId,
					purchaseOrderItemId: row.purchaseOrderItemId,
					returnAgainstItemId: row.id,
				}));
			if (!items.length) throw invalid(`Everything on Purchase Invoice ${doc.name} has been returned`);
			return {
				series: "ACC-PINV-RET",
				body: {
					...pricedHeader,
					taxes: mappedTaxes(children.taxes ?? [], true),
					postingDate: today(),
					isReturn: true,
					returnAgainstId: header.id,
					updateStock: header.updateStock,
					items,
				},
			};
		}
		throw new NotFoundException(`A ${target} cannot be made from a ${source}`);
	}
}

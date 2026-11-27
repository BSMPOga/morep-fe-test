import { ManufacturingExtendedService } from "../manufacturing/manufacturing-extended.service";
import {
	QuotationPaymentSchedule,
	SalesInvoicePaymentSchedule,
	SalesInvoiceTimesheet,
	SalesOrderPaymentSchedule,
} from "./entities/selling.entity";
import { paymentSchedule, settledSchedule } from "../transactions/payment-schedule";
import { Injectable, NotFoundException } from "@nestjs/common";
import { computeTotals, deliveryNoteSchema, sellingSchemas, type SellingDoctype } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { AssetsPostingService } from "../assets/assets-posting.service";
import { ProjectsService } from "../projects/projects.service";
import { Company } from "../company/entities/company.entity";
import { DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { deliveryStatus } from "../buying/buying-documents.service";
import { Customer, Item } from "../setup/entities/masters.entity";
import {
	bodyOf,
	copyDocument,
	dec,
	DoctypeTables,
	documentRows,
	basePayableTotal,
	payableTotal,
	headerTotals,
	itemTotals,
	mappedTaxes,
	Row,
	storedTaxes,
	today,
	toTotalsTax,
	totalsOfRows,
	writeDocument,
	ZERO,
} from "../transactions/document-tables";
import { ItemFacts, SELLING_SIDE, TransactionsService } from "../transactions/transactions.service";
import {
	DeliveryNote,
	DeliveryNoteItem,
	DeliveryNoteTax,
	Quotation,
	QuotationItem,
	QuotationTax,
	SalesInvoice,
	SalesInvoiceItem,
	SalesInvoiceTax,
	SalesOrder,
	SalesOrderItem,
	SalesOrderTax,
} from "./entities/selling.entity";
import { PricingService } from "./pricing.service";

const invalid = (message: string) => new BusinessRuleException(message);

// The selling documents and the delivery note (a stock document that shares their rules).
export type SellingDocType = SellingDoctype | "Delivery Note";

export const SELLING_TABLES: Record<SellingDocType, DoctypeTables> = {
	Quotation: {
		header: Quotation,
		children: { items: QuotationItem, taxes: QuotationTax, paymentSchedule: QuotationPaymentSchedule },
		series: "SAL-QTN",
	},
	"Sales Order": {
		header: SalesOrder,
		children: { items: SalesOrderItem, taxes: SalesOrderTax, paymentSchedule: SalesOrderPaymentSchedule },
		series: "SAL-ORD",
	},
	"Sales Invoice": {
		header: SalesInvoice,
		children: {
			items: SalesInvoiceItem,
			taxes: SalesInvoiceTax,
			paymentSchedule: SalesInvoicePaymentSchedule,
			timesheets: SalesInvoiceTimesheet,
		},
		series: "ACC-SINV",
	},
	"Delivery Note": {
		header: DeliveryNote,
		children: { items: DeliveryNoteItem, taxes: DeliveryNoteTax },
		series: "MAT-DN",
	},
};

// Quotation, Sales Order and Sales Invoice: validation, pricing, totals, storage, status and mapping one document to
// the next. Posting is in SellingPostingService.
@Injectable()
export class SellingDocumentsService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly transactions: TransactionsService,
		private readonly pricing: PricingService,
		private readonly assets: AssetsPostingService,
		private readonly projects: ProjectsService,
		private readonly extended: ManufacturingExtendedService,
	) {}

	store(doctype: SellingDocType): DocumentStore {
		return {
			save: (m, doc, body) => this.save(m, doctype, doc, body),
			load: (m, doc) => this.load(m, doctype, doc),
			copy: (m, from, to) => this.copy(m, doctype, from, to),
		};
	}

	rows(m: EntityManager, doctype: SellingDocType, id: string, lock = false) {
		return documentRows(m, doctype, SELLING_TABLES[doctype], id, lock);
	}

	// The status shown on the form and the list, from the stored state and today's date.
	status(
		doctype: SellingDocType,
		docstatus: number,
		header: Row | null,
		extra: { hasReturns?: boolean; ordered?: "all" | "some" | "none" } = {},
	) {
		if (docstatus === 2) return "Cancelled";
		if (doctype === "Sales Order" && header) {
			if (docstatus === 0) return header.approvalState === "Approved" ? "Draft" : header.approvalState;
			if (header.closed) return "Closed";
			if (header.onHold) return "On Hold";
			const delivered = dec(header.perDelivered).gte(100);
			const billed = dec(header.perBilled).gte(100);
			if (delivered && billed) return "Completed";
			if (delivered) return "To Bill";
			if (billed) return "To Deliver";
			return "To Deliver and Bill";
		}
		if (docstatus === 0) return "Draft";
		if (doctype === "Delivery Note" && header) return deliveryStatus(header);
		if (doctype === "Quotation" && header) {
			if (extra.ordered === "all") return "Ordered";
			if (extra.ordered === "some") return "Partially Ordered";
			if (header.validTill && header.validTill < today()) return "Expired";
			return "Open";
		}
		if (doctype === "Sales Invoice" && header) {
			if (header.isReturn) return "Return";
			const outstanding = dec(header.outstandingAmount);
			if (outstanding.lte(0)) return extra.hasReturns ? "Credit Note Issued" : "Paid";
			return header.dueDate < today() ? "Overdue" : "Unpaid";
		}
		return "Submitted";
	}

	// How much of each quotation is on submitted sales orders.
	private async ordered(m: EntityManager, ids: string[]): Promise<Map<string, "all" | "some" | "none">> {
		if (!ids.length) return new Map();
		const rows: { id: string; total: number; ordered: number }[] = await m.query(
			`SELECT q."parentId" AS id, COUNT(*)::int AS total,
			 COUNT(*) FILTER (WHERE EXISTS (
				SELECT 1 FROM sales_order_items s JOIN documents d ON d.id = s."parentId"
				WHERE s."quotationItemId" = q.id AND d.docstatus = 1))::int AS ordered
			 FROM quotation_items q WHERE q."parentId" = ANY($1::uuid[]) GROUP BY q."parentId"`,
			[ids],
		);
		return new Map(
			rows.map((row) => [row.id, row.ordered === 0 ? "none" : row.ordered === row.total ? "all" : "some"]),
		);
	}

	async invoicesWithReturns(m: EntityManager, ids: string[]): Promise<Set<string>> {
		if (!ids.length) return new Set();
		const rows: { id: string }[] = await m.query(
			`SELECT DISTINCT r."returnAgainstId" AS id FROM sales_invoices r JOIN documents d ON d.id = r.id
			 WHERE d.docstatus = 1 AND r."returnAgainstId" = ANY($1::uuid[])`,
			[ids],
		);
		return new Set(rows.map((row) => row.id));
	}

	private async statusExtras(m: EntityManager, doctype: SellingDocType, ids: string[]) {
		const returns = doctype === "Sales Invoice" ? await this.invoicesWithReturns(m, ids) : new Set<string>();
		const ordered = doctype === "Quotation" ? await this.ordered(m, ids) : new Map();
		return (id: string) => ({ hasReturns: returns.has(id), ordered: ordered.get(id) });
	}

	// For the list: each document's status, customer, date and grand total.
	async summaries(doctype: SellingDocType, docs: Document[]): Promise<Row[]> {
		const m = this.dataSource.manager;
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length
			? await m.find(SELLING_TABLES[doctype].header, { where: { id: In(ids) } })
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		const customerIds = [...new Set(headers.map((row) => row.customerId))];
		const customers = customerIds.length ? await m.find(Customer, { where: { id: In(customerIds) } }) : [];
		const customerName = new Map(customers.map((row) => [row.id, row.name]));
		const extras = await this.statusExtras(m, doctype, ids);
		return docs.map((doc) => {
			const header = byId.get(doc.id) ?? null;
			return {
				...doc,
				status: this.status(doctype, doc.docstatus, header, extras(doc.id)),
				customer: header ? customerName.get(header.customerId) : null,
				date: header?.postingDate ?? header?.transactionDate ?? null,
				grandTotal: header?.grandTotal ?? null,
				currency: header?.currency ?? null,
			};
		});
	}

	async load(m: EntityManager, doctype: SellingDocType, doc: Document): Promise<Row | null> {
		const header = await m.findOne(SELLING_TABLES[doctype].header, { where: { id: doc.id } });
		if (!header) return null;
		const { children } = await this.rows(m, doctype, doc.id);
		const extras = await this.statusExtras(m, doctype, [doc.id]);
		if (doctype === "Sales Invoice") children.paymentSchedule = await settledSchedule(m, doctype, doc.id);
		return {
			...bodyOf(header, children),
			status: this.status(doctype, doc.docstatus, header, extras(doc.id)),
		};
	}

	async copy(m: EntityManager, doctype: SellingDocType, from: Document, to: Document): Promise<void> {
		await copyDocument(m, doctype, SELLING_TABLES[doctype], from, to, {
			header:
				doctype === "Sales Order"
					? { approvalState: "Draft", onHold: false, closed: false }
					: doctype === "Delivery Note"
						? { perBilled: ZERO, perReturned: ZERO }
						: {},
			row: (row) => ({
				...(row.deliveredQty !== undefined ? { deliveredQty: ZERO, billedAmount: ZERO } : {}),
				...(row.pickedQty !== undefined ? { pickedQty: ZERO } : {}),
				...(row.billedAmount !== undefined ? { billedAmount: ZERO } : {}),
				...(row.returnedQty !== undefined ? { returnedQty: ZERO, incomingRate: null } : {}),
			}),
		});
	}

	async save(m: EntityManager, doctype: SellingDocType, doc: Document, body: unknown): Promise<void> {
		const schema = doctype === "Delivery Note" ? deliveryNoteSchema : sellingSchemas[doctype];
		const parsed = schema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const tables = SELLING_TABLES[doctype];
		const existing = await m.findOne(tables.header, { where: { id: doc.id } });
		if (doctype === "Sales Order" && existing?.approvalState === "Pending Approval") {
			throw invalid(`Sales Order ${doc.name} is pending approval and cannot be changed`);
		}
		const { header, children } = await this.prepare(m, company, doctype, input);
		await writeDocument(
			m,
			tables,
			doc,
			{
				...header,
				...(doctype === "Sales Order"
					? { approvalState: existing?.approvalState ?? "Draft", perDelivered: ZERO, perBilled: ZERO }
					: doctype === "Delivery Note"
						? { perBilled: ZERO, perReturned: ZERO }
						: {}),
			},
			children,
		);
	}

	// The facts and totals of a saved document, recomputed from its rows (what posting needs).
	async totalsOf(m: EntityManager, header: Row, items: Row[], taxes: Row[]) {
		const facts = await this.transactions.itemFacts(m, header.companyId, items);
		return { facts, totals: totalsOfRows(header, items, taxes, facts) };
	}

	private async prepare(m: EntityManager, company: Company, doctype: SellingDocType, input: Row) {
		const isInvoice = doctype === "Sales Invoice";
		const isDelivery = doctype === "Delivery Note";
		const isOrder = doctype === "Sales Order";
		const isReturn = (isInvoice || isDelivery) && input.isReturn;
		const returnNoun = isDelivery ? "return" : "credit note";
		const customer = await this.transactions.party(m, company, SELLING_SIDE, input.customerId);
		const date = isInvoice || isDelivery ? input.postingDate : input.transactionDate;
		const original =
			(isInvoice || isDelivery) && input.returnAgainstId
				? await this.transactions.returnAgainst(
						m,
						company,
						SELLING_SIDE,
						isDelivery ? DeliveryNote : SalesInvoice,
						doctype,
						returnNoun,
						input,
					)
				: null;
		const { currency, conversionRate } = await this.transactions.currency(
			m,
			company,
			SELLING_SIDE,
			customer,
			input,
			date,
		);
		input.sellingPriceListId ??= customer.defaultPriceListId;
		const priceList = await this.transactions.priceList(m, company, SELLING_SIDE, input.sellingPriceListId);
		if (input.setWarehouseId)
			await this.transactions.warehouse(m, company, input.setWarehouseId, "Set Warehouse");
		const taxes = await this.transactions.taxes(m, company, SELLING_SIDE, input);

		if (isInvoice) {
			await this.transactions.fiscalYear(m, company, input.postingDate);
			if (input.dueDate && input.dueDate < input.postingDate) {
				throw invalid("Due Date cannot be before Posting Date");
			}
		}
		if (isDelivery) {
			await this.transactions.fiscalYear(m, company, input.postingDate);
			if (input.postingDate > today()) throw invalid("Posting Date cannot be a future date");
		}
		if (doctype === "Quotation" && input.validTill && input.validTill < date) {
			throw invalid("Valid till date cannot be before transaction date");
		}
		if (isOrder && input.deliveryDate < date) throw invalid("Delivery date cannot be before the order date");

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
					{ type: "Selling", partyId: customer.id, date },
					row.itemId,
					label,
				);
				row.rate ??= blanket.rate.toString();
			}
			const checked = await this.transactions.itemRow(m, company, SELLING_SIDE, input, row, label, {
				isReturn,
				returnNoun,
				needsWarehouse: () => isOrder || isDelivery || (isInvoice && input.updateStock),
			});
			const { item } = checked;
			const tracked: Row = {};
			if (isDelivery && item.isStockItem) {
				Object.assign(
					tracked,
					await this.transactions.tracking(m, company, item, row, checked.fields, label, false),
				);
			} else if (isInvoice && input.updateStock && (item.hasBatchNo || item.hasSerialNo)) {
				throw invalid(
					`${label}: ${item.name} has batches or serial numbers; deliver it on a Delivery Note instead`,
				);
			}
			const deliveryDate = isOrder ? (row.deliveryDate ?? input.deliveryDate) : undefined;
			if (isOrder && deliveryDate < date)
				throw invalid(`${label}: Delivery date cannot be before the order date`);

			const linked: Row = {};
			const link = { side: SELLING_SIDE, partyId: customer.id, currency, itemId: item.id, label };
			if (isOrder && row.quotationItemId) {
				const source = { doctype: "Quotation", rows: QuotationItem, header: Quotation };
				linked.quotationItemId = (
					await this.transactions.sourceLink(m, company, source, row.quotationItemId, link)
				).id;
			}
			if ((isInvoice || isDelivery) && row.salesOrderItemId) {
				const source = { doctype: "Sales Order", rows: SalesOrderItem, header: SalesOrder, isOrder: true };
				linked.salesOrderItemId = (
					await this.transactions.sourceLink(m, company, source, row.salesOrderItemId, link)
				).id;
			}
			if (isInvoice && row.timesheetId) {
				if (isReturn) throw invalid(`${label}: a credit note cannot bill a timesheet`);
				await this.projects.checkTimesheetRow(m, company.id, row.timesheetId, label);
				linked.timesheetId = row.timesheetId;
			}
			if (isInvoice && row.deliveryNoteItemId) {
				if (input.updateStock) {
					throw invalid(`${label}: an invoice of a Delivery Note's rows cannot update stock`);
				}
				const source = { doctype: "Delivery Note", rows: DeliveryNoteItem, header: DeliveryNote };
				const delivered = await this.transactions.sourceLink(
					m,
					company,
					source,
					row.deliveryNoteItemId,
					link,
				);
				const note = await m.findOneByOrFail(DeliveryNote, { id: delivered.parentId });
				if (note.isReturn) throw invalid(`${label}: a returned Delivery Note cannot be invoiced`);
				linked.deliveryNoteItemId = delivered.id;
			}
			if (isDelivery && row.assetId) throw invalid(`${label}: assets are sold on a Sales Invoice`);
			if (isInvoice && row.assetId && !original) {
				await this.assets.checkSale(m, company, { ...row, itemId: item.id }, label, Boolean(isReturn), date);
				linked.assetId = row.assetId;
			}
			if (original && isDelivery) {
				linked.returnAgainstItemId = await this.transactions.returnRow(
					m,
					DeliveryNoteItem,
					original,
					item,
					row,
					label,
					doctype,
				);
			} else if (original) {
				linked.returnAgainstItemId = await this.transactions.returnRow(
					m,
					SalesInvoiceItem,
					original,
					item,
					row,
					label,
					"Sales Invoice",
				);
				const sold = await m.findOneBy(SalesInvoiceItem, { id: linked.returnAgainstItemId });
				// A row that sold an asset returns that asset.
				if (sold?.assetId || row.assetId) {
					await this.assets.checkReturn(m, sold?.assetId ?? null, row, label, date);
					linked.assetId = sold!.assetId;
				}
			}

			// The list rate (from the price list when not typed), then the pricing rule, if any applies.
			const fields = checked.fields;
			fields.discountAmount = row.discountAmount ? dec(row.discountAmount) : null;
			if (!fields.priceListRate && priceList) {
				fields.priceListRate = await this.pricing.listRate(
					m,
					company,
					item,
					priceList.id,
					fields.uomId,
					fields.conversionFactor,
				);
			}
			fields.pricingRuleId = null;
			if (!input.ignorePricingRule && !original) {
				const rule = await this.pricing.ruleFor(
					m,
					company,
					customer,
					item,
					fields.qty.mul(fields.conversionFactor),
					date,
					label,
				);
				if (rule) this.pricing.apply(rule, fields);
			}
			rows.push({
				...fields,
				...tracked,
				incomeAccountId: row.incomeAccountId,
				expenseAccountId: row.expenseAccountId,
				...(isOrder ? { deliveryDate, blanketOrderId: row.blanketOrderId ?? null } : {}),
				...(isDelivery ? { pickListItemId: row.pickListItemId ?? null } : {}),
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
				discountAmount: row.discountAmount,
				conversionFactor: row.conversionFactor,
				isStockItem: facts[n].isStockItem,
				itemTaxRates: facts[n].itemTaxRates,
			})),
			taxes: taxes.map(toTotalsTax),
			conversionRate,
			disableRoundedTotal: input.disableRoundedTotal,
		});

		const header: Row = {
			customerId: customer.id,
			currency,
			conversionRate,
			sellingPriceListId: input.sellingPriceListId,
			setWarehouseId: input.setWarehouseId,
			taxesAndChargesTemplateId: input.taxesAndChargesTemplateId,
			ignorePricingRule: input.ignorePricingRule,
			disableRoundedTotal: input.disableRoundedTotal,
			remarks: input.remarks,
			...headerTotals(totals),
		};
		if (isOrder || isInvoice) header.projectId = await this.transactions.project(m, company, input.projectId);
		if (doctype === "Quotation") Object.assign(header, { transactionDate: date, validTill: input.validTill });
		if (isOrder) Object.assign(header, { transactionDate: date, deliveryDate: input.deliveryDate });
		if (isDelivery) {
			for (const [n, row] of rows.entries()) {
				const label = `Row ${n + 1}`;
				// Cost of Goods Sold: the row's, else the company's default expense account.
				row.expenseAccountId = facts[n].isStockItem
					? (
							await this.transactions.ledgerAccount(
								m,
								company,
								row.expenseAccountId ?? company.defaultExpenseAccountId,
								`${label}: Cost of Goods Sold account (or the company's default expense account)`,
							)
						).id
					: null;
				if (row.salesOrderItemId && !isReturn) {
					const ordered = await m.findOneByOrFail(SalesOrderItem, { id: row.salesOrderItemId });
					this.transactions.sameRate(
						ordered,
						totals.items[n].rate,
						row.conversionFactor,
						label,
						"Sales Order",
					);
				}
			}
			Object.assign(header, {
				postingDate: input.postingDate,
				isReturn: input.isReturn,
				returnAgainstId: input.returnAgainstId,
			});
		}
		if (isInvoice) {
			// The receivable (the customer's, else the company's), income and Cost of Goods Sold accounts, and the
			// same rate as the order.
			const debitTo = await this.transactions.ledgerAccount(
				m,
				company,
				customer.receivableAccountId ?? company.defaultReceivableAccountId,
				"customer's or the company's default receivable account",
				"Receivable",
			);
			for (const [n, row] of rows.entries()) {
				const label = `Row ${n + 1}`;
				row.incomeAccountId = (
					await this.transactions.ledgerAccount(
						m,
						company,
						row.incomeAccountId ?? company.defaultIncomeAccountId,
						`${label}: income account (or the company's default income account)`,
					)
				).id;
				row.expenseAccountId =
					facts[n].isStockItem && input.updateStock
						? (
								await this.transactions.ledgerAccount(
									m,
									company,
									company.defaultExpenseAccountId,
									"company's default Cost of Goods Sold account",
								)
							).id
						: null;
				if (row.salesOrderItemId) {
					const ordered = await m.findOneByOrFail(SalesOrderItem, { id: row.salesOrderItemId });
					this.transactions.sameRate(
						ordered,
						totals.items[n].rate,
						row.conversionFactor,
						label,
						"Sales Order",
					);
				}
			}
			Object.assign(header, {
				postingDate: input.postingDate,
				dueDate: input.dueDate,
				updateStock: input.updateStock,
				isReturn: input.isReturn,
				returnAgainstId: input.returnAgainstId,
				debitToId: debitTo.id,
				// What the party owes in the company currency; the ledger keeps it once submitted.
				outstandingAmount: isReturn && original ? ZERO : basePayableTotal(header as never),
			});
		}

		// The payment schedule (and an invoice's due date, its last term's).
		let scheduleRows: Row[] = [];
		if (!isDelivery) {
			const scheduled = isReturn
				? null
				: await paymentSchedule(m, {
						companyId: company.id,
						templateId: input.paymentTermsTemplateId,
						partyTemplateId: customer.paymentTermsTemplateId,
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
			if (isOrder) Object.assign(out, { deliveredQty: ZERO, billedAmount: ZERO, pickedQty: ZERO });
			if (isInvoice) Object.assign(out, { returnedQty: ZERO, incomingRate: null });
			else delete out.incomeAccountId;
			if (isDelivery) Object.assign(out, { billedAmount: ZERO, returnedQty: ZERO, incomingRate: null });
			else if (!isInvoice) delete out.expenseAccountId;
			return out;
		});
		return {
			header,
			children: {
				items,
				taxes: storedTaxes(taxes, totals),
				...(isDelivery ? {} : { paymentSchedule: scheduleRows }),
				// Timesheet logs the invoice bills.
				...(isInvoice
					? {
							timesheets: await this.projects.invoiceTimesheets(
								m,
								company.id,
								isReturn ? [] : input.timesheets,
							),
						}
					: {}),
			},
		};
	}

	private async stockItems(m: EntityManager, rows: Row[]) {
		const items = rows.length ? await m.find(Item, { where: { id: In(rows.map((row) => row.itemId)) } }) : [];
		return new Set(items.filter((item) => item.isStockItem).map((item) => item.id));
	}

	// A delivery note's billed and returned percentages, from its rows.
	async refreshDeliveryProgress(m: EntityManager, noteId: string) {
		const note = await m.findOneByOrFail(DeliveryNote, { id: noteId });
		const rows = await m.find(DeliveryNoteItem, { where: { parentId: noteId } });
		Object.assign(note, this.transactions.deliveryProgress(rows));
		await m.save(DeliveryNote, note);
	}

	// Delivered and billed percentages of an order. Delivered counts stock items only.
	refreshOrderProgress(m: EntityManager, orderId: string) {
		return this.transactions.refreshOrderProgress(m, { header: SalesOrder, rows: SalesOrderItem }, orderId, {
			qty: "deliveredQty",
			percent: "perDelivered",
		});
	}

	// Bodies for a new draft made from a submitted source document.
	async mapped(
		m: EntityManager,
		target: SellingDocType,
		source: SellingDocType,
		doc: Document,
	): Promise<{ body: Row; series?: string }> {
		if (doc.docstatus !== 1) throw invalid(`${source} ${doc.name} is not submitted`);
		const { header, children } = await this.rows(m, source, doc.id);
		const priced = (row: Row) => ({
			itemId: row.itemId,
			uomId: row.uomId,
			rate: row.rate.toString(),
			priceListRate: row.priceListRate?.toString() ?? null,
			discountPercentage: row.discountPercentage?.toString() ?? null,
			discountAmount: row.discountAmount?.toString() ?? null,
			itemTaxTemplateId: row.itemTaxTemplateId,
			warehouseId: row.warehouseId,
			costCenterId: row.costCenterId,
			description: row.description,
		});
		const sellingHeader = {
			customerId: header.customerId,
			paymentTermsTemplateId: header.paymentTermsTemplateId ?? null,
			currency: header.currency,
			conversionRate: header.conversionRate?.toString(),
			sellingPriceListId: header.sellingPriceListId,
			setWarehouseId: header.setWarehouseId,
			taxesAndChargesTemplateId: header.taxesAndChargesTemplateId,
			// The rates were settled on the source; a pricing rule changed since must not move them.
			ignorePricingRule: true,
			disableRoundedTotal: header.disableRoundedTotal,
			taxes: mappedTaxes(children.taxes),
		};

		if (target === "Sales Order" && source === "Quotation") {
			if (header.validTill && header.validTill < today()) throw invalid(`Quotation ${doc.name} has expired`);
			return {
				body: {
					...sellingHeader,
					transactionDate: today(),
					deliveryDate: today(),
					items: children.items.map((row) => ({
						...priced(row),
						qty: row.qty.toString(),
						quotationItemId: row.id,
					})),
				},
			};
		}
		if (target === "Sales Invoice" && source === "Sales Order") {
			if (header.onHold || header.closed) {
				throw invalid(`Sales Order ${doc.name} is ${header.onHold ? "on hold" : "closed"}`);
			}
			const items = children.items
				.map((row) => {
					const left = row.amount.minus(row.billedAmount);
					const qty = row.rate.isZero() ? row.qty : left.div(row.rate).toDecimalPlaces(4, Decimal.ROUND_DOWN);
					return { row, qty };
				})
				.filter(({ qty }) => qty.gt(0))
				.map(({ row, qty }) => ({ ...priced(row), qty: qty.toString(), salesOrderItemId: row.id }));
			if (!items.length) throw invalid(`Sales Order ${doc.name} is fully billed`);
			return { body: { ...sellingHeader, postingDate: today(), items } };
		}
		if (target === "Delivery Note" && source === "Sales Order") {
			if (header.onHold || header.closed) {
				throw invalid(`Sales Order ${doc.name} is ${header.onHold ? "on hold" : "closed"}`);
			}
			// What is left to deliver of the stock rows.
			const stock = await this.stockItems(m, children.items);
			const items = children.items
				.filter((row) => stock.has(row.itemId))
				.map((row) => ({ row, left: row.stockQty.minus(row.deliveredQty).div(row.conversionFactor) }))
				.filter(({ left }) => left.gt(0))
				.map(({ row, left }) => ({
					...priced(row),
					qty: left.toDecimalPlaces(4, Decimal.ROUND_DOWN).toString(),
					salesOrderItemId: row.id,
				}));
			if (!items.length) throw invalid(`Sales Order ${doc.name} is fully delivered`);
			return { body: { ...sellingHeader, postingDate: today(), items } };
		}
		if (target === "Sales Invoice" && source === "Delivery Note") {
			if (header.isReturn) throw invalid(`Delivery Note ${doc.name} is a return`);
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
					salesOrderItemId: row.salesOrderItemId,
					deliveryNoteItemId: row.id,
				}));
			if (!items.length) throw invalid(`Delivery Note ${doc.name} is fully billed`);
			return { body: { ...sellingHeader, postingDate: today(), updateStock: false, items } };
		}
		if (target === "Delivery Note" && source === "Delivery Note") {
			if (header.isReturn) throw invalid(`Delivery Note ${doc.name} is itself a return`);
			const items = children.items
				.map((row) => ({ row, left: row.stockQty.minus(row.returnedQty).div(row.conversionFactor) }))
				.filter(({ left }) => left.gt(0))
				.map(({ row, left }) => ({
					...priced(row),
					qty: left.neg().toDecimalPlaces(4).toString(),
					batchId: row.batchId,
					serialNos: row.serialNos ?? [],
					expenseAccountId: row.expenseAccountId,
					salesOrderItemId: row.salesOrderItemId,
					returnAgainstItemId: row.id,
				}));
			if (!items.length) throw invalid(`Everything on Delivery Note ${doc.name} has been returned`);
			return {
				series: "MAT-DN-RET",
				body: {
					...sellingHeader,
					taxes: mappedTaxes(children.taxes, true),
					postingDate: today(),
					isReturn: true,
					returnAgainstId: header.id,
					items,
				},
			};
		}
		if (target === "Sales Invoice" && source === "Sales Invoice") {
			if (header.isReturn) throw invalid(`Sales Invoice ${doc.name} is itself a credit note`);
			const items = children.items
				.map((row) => ({ row, left: row.stockQty.minus(row.returnedQty).div(row.conversionFactor) }))
				.filter(({ left }) => left.gt(0))
				.map(({ row, left }) => ({
					...priced(row),
					qty: left.neg().toDecimalPlaces(4).toString(),
					incomeAccountId: row.incomeAccountId,
					salesOrderItemId: row.salesOrderItemId,
					returnAgainstItemId: row.id,
					assetId: row.assetId,
				}));
			if (!items.length) throw invalid(`Everything on Sales Invoice ${doc.name} has been returned`);
			return {
				series: "ACC-SINV-RET",
				body: {
					...sellingHeader,
					taxes: mappedTaxes(children.taxes, true),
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

	// Items of the given ids, by id (for messages).
	async itemNames(m: EntityManager, ids: string[]) {
		const items = ids.length ? await m.find(Item, { where: { id: In(ids) } }) : [];
		return new Map(items.map((item) => [item.id, item.name]));
	}
}

import { ManufacturingExtendedService } from "../manufacturing/manufacturing-extended.service";
import { LandedCostService } from "../stock-operations/landed-cost.service";
import { QualityService } from "../stock-operations/quality.service";
import { PartyLedgerService } from "../platform/party-ledger.service";
import { BusinessRuleException } from "../../common/errors";
import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { Company } from "../company/entities/company.entity";
import { MailService } from "../mail/mail.service";
import { ManufacturingPostingService } from "../manufacturing/manufacturing-posting.service";
import { AuditService } from "../platform/audit.service";
import { DocumentHandler, DocumentLifecycleService } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { GlLedgerService } from "../platform/gl-ledger.service";
import { StockLedgerService } from "../platform/stock-ledger.service";
import { AssetCategory, Item, Supplier } from "../setup/entities/masters.entity";
import { LedgerChecksService } from "../setup/ledger-checks.service";
import { GlLines } from "../transactions/gl-lines";
import { assertNotOnHold, BuyingDocType, BuyingDocumentsService } from "./buying-documents.service";
import {
	PurchaseInvoice,
	PurchaseInvoiceItem,
	PurchaseOrder,
	PurchaseOrderItem,
	PurchaseReceipt,
	PurchaseReceiptItem,
	RequestForQuotationItem,
	RequestForQuotationSupplier,
	SupplierQuotationItem,
} from "./entities/buying.entity";

const ZERO = new Decimal(0);
const invalid = (message: string) => new BusinessRuleException(message);

// What submitting and cancelling a buying document does, and the purchase order's approval, hold and close actions.
@Injectable()
export class BuyingPostingService {
	private readonly logger = new Logger(BuyingPostingService.name);

	constructor(
		private readonly dataSource: DataSource,
		private readonly documents: BuyingDocumentsService,
		private readonly lifecycle: DocumentLifecycleService,
		private readonly gl: GlLedgerService,
		private readonly ledger: PartyLedgerService,
		private readonly stock: StockLedgerService,
		private readonly checks: LedgerChecksService,
		private readonly audit: AuditService,
		private readonly mail: MailService,
		private readonly manufacturing: ManufacturingPostingService,
		private readonly quality: QualityService,
		private readonly landed: LandedCostService,
		private readonly extended: ManufacturingExtendedService,
	) {}

	handler(doctype: BuyingDocType): DocumentHandler {
		switch (doctype) {
			case "Request for Quotation":
				return {
					onSubmit: (m, doc) => this.documents.rows(m, doctype, doc.id).then(() => undefined),
					onCancel: (m, doc) =>
						this.refuseIfLinked(
							m,
							doc,
							"Supplier Quotation",
							SupplierQuotationItem,
							"requestForQuotationItemId",
							RequestForQuotationItem,
						),
				};
			case "Supplier Quotation":
				return {
					onSubmit: (m, doc) => this.markQuoted(m, doc, "Received"),
					onCancel: async (m, doc) => {
						await this.refuseIfLinked(
							m,
							doc,
							"Purchase Order",
							PurchaseOrderItem,
							"supplierQuotationItemId",
							SupplierQuotationItem,
						);
						await this.markQuoted(m, doc, "Pending");
					},
				};
			case "Purchase Order":
				return {
					// Orders are submitted by approval only (see approve).
					onSubmit: () => {
						throw new BusinessRuleException(
							"Purchase Order needs approval. Request approval, then a Purchase Manager approves it.",
						);
					},
					onCancel: async (m, doc) => {
						await this.refuseIfLinked(
							m,
							doc,
							"Purchase Invoice",
							PurchaseInvoiceItem,
							"purchaseOrderItemId",
							PurchaseOrderItem,
						);
						const rows = await m.find(PurchaseOrderItem, { where: { parentId: doc.id } });
						await this.manufacturing.orderRequests(m, rows, -1);
						await this.extended.orderBlanket(m, rows, -1);
					},
				};
			case "Purchase Invoice":
				return {
					onSubmit: (m, doc) => this.submitInvoice(m, doc),
					onCancel: (m, doc) => this.cancelInvoice(m, doc),
				};
			case "Purchase Receipt":
				return {
					onSubmit: (m, doc) => this.submitReceipt(m, doc),
					onCancel: (m, doc) => this.cancelReceipt(m, doc),
				};
		}
	}

	// Purchase Receipt

	// Stock rows go into stock at their valuation rate (a return takes them out at FIFO), fixed asset rows onto the
	// CWIP or fixed asset account; the order rows are received.
	private async submitReceipt(m: EntityManager, doc: Document) {
		const { header, children } = await this.documents.rows(m, "Purchase Receipt", doc.id, true);
		const receipt = header as PurchaseReceipt;
		const items = children.items as PurchaseReceiptItem[];
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const supplier = await m.findOneByOrFail(Supplier, { id: receipt.supplierId });
		if (supplier.disabled) throw invalid(`Supplier ${supplier.name} is disabled`);
		assertNotOnHold(supplier, "Orders");
		await this.checks.fiscalYear(m, doc.companyId, receipt.postingDate);
		if (!receipt.isReturn) await this.quality.assertInspected(m, doc, items, "purchase");
		await this.receiveOnOrders(m, items, 1);
		if (receipt.returnAgainstId) await this.applyReceiptReturn(m, receipt, items, 1);

		const { facts, totals } = await this.documents.totalsOf(m, receipt, items, children.taxes);
		const stockRows = items.filter((_, n) => facts[n].isStockItem);
		for (const row of stockRows) {
			if (receipt.isReturn) continue;
			// Items that number their own batches or serials get them now.
			const tracked = await this.stock.autoTrack(m, doc.companyId, row, receipt.postingDate);
			if (tracked.batchId !== row.batchId || tracked.serialNos !== row.serialNos) {
				Object.assign(row, tracked);
				await m.save(PurchaseReceiptItem, row);
			}
		}
		const entries = stockRows.length
			? await this.stock.post(
					{
						companyId: doc.companyId,
						voucherNo: doc.name,
						voucherType: "Purchase Receipt",
						postingDate: receipt.postingDate,
						lines: stockRows.map((row) => ({
							itemId: row.itemId,
							warehouseId: row.warehouseId!,
							qty: row.stockQty,
							rate: receipt.isReturn ? undefined : row.valuationRate,
							batchId: row.batchId,
							serialNos: row.serialNos,
						})),
					},
					m,
				)
			: [];
		const stockValue = new Map(stockRows.map((row, k) => [row.id, entries[k].stockValueDifference]));

		const lines = new GlLines();
		for (const [n, row] of items.entries()) {
			if (facts[n].isStockItem) {
				const value = stockValue.get(row.id)!;
				lines.add(company.defaultInventoryAccountId, value, null, {}, "default inventory account");
				lines.add(
					company.stockReceivedButNotBilledId,
					row.baseNetAmount.neg(),
					row.costCenterId,
					{},
					"Stock Received But Not Billed account",
				);
				const difference = row.baseNetAmount.plus(row.itemTaxAmount).minus(value);
				lines.add(
					company.stockAdjustmentAccountId,
					difference,
					row.costCenterId,
					{},
					"stock adjustment account",
				);
			} else if (facts[n].item.isFixedAsset) {
				lines.add(await this.assetAccount(m, company, facts[n].item), row.baseNetAmount, row.costCenterId);
				lines.add(
					company.assetReceivedButNotBilledId,
					row.baseNetAmount.neg(),
					row.costCenterId,
					{},
					"Asset Received But Not Billed account",
				);
			}
		}
		// Valuation taxes: each tax account gives up the share capitalized into stock.
		children.taxes.forEach((tax, i) => {
			const capitalised = totals.items.reduce((sum, item) => sum.plus(item.valuationShares[i]), ZERO);
			lines.add(tax.accountHeadId, capitalised.neg(), tax.costCenterId);
		});
		lines.balance(company);
		const posted = await lines.toGl(m, company);
		if (!posted.length) return;
		await this.gl.post(
			{
				companyId: doc.companyId,
				voucherNo: doc.name,
				voucherType: "Purchase Receipt",
				postingDate: receipt.postingDate,
				currency: company.currency,
				lines: posted,
			},
			m,
		);
	}

	// Where a received fixed asset waits: its category's CWIP account when it uses CWIP, else its fixed asset account.
	private async assetAccount(m: EntityManager, company: Company, item: Item) {
		const category = await m.findOneByOrFail(AssetCategory, { id: item.assetCategoryId! });
		return category.enableCwipAccounting
			? (category.capitalWorkInProgressAccountId ?? company.capitalWorkInProgressAccountId)
			: category.fixedAssetAccountId;
	}

	private async cancelReceipt(m: EntityManager, doc: Document) {
		const [linked] = await m.query(
			`SELECT 'Return ' || d.name AS what FROM purchase_receipts r JOIN documents d ON d.id = r.id
			 WHERE r."returnAgainstId" = $1 AND d.docstatus = 1
			 UNION ALL
			 SELECT 'Purchase Invoice ' || d.name FROM purchase_invoice_items i JOIN documents d ON d.id = i."parentId"
			 JOIN purchase_receipt_items p ON p.id = i."purchaseReceiptItemId" WHERE p."parentId" = $1 AND d.docstatus = 1
			 UNION ALL
			 SELECT 'Asset ' || d.name FROM assets a JOIN documents d ON d.id = a.id
			 WHERE a."purchaseReceiptId" = $1 AND d.docstatus <> 2
			 LIMIT 1`,
			[doc.id],
		);
		if (linked)
			throw invalid(`Cannot cancel Purchase Receipt ${doc.name}: ${linked.what} is made against it`);
		await this.landed.assertNotLanded(m, doc);
		const { header, children } = await this.documents.rows(m, "Purchase Receipt", doc.id, true);
		const receipt = header as PurchaseReceipt;
		const items = children.items as PurchaseReceiptItem[];
		await this.receiveOnOrders(m, items, -1);
		if (receipt.returnAgainstId) await this.applyReceiptReturn(m, receipt, items, -1);
		await this.gl.reverse(doc.companyId, doc.name, m);
		await this.stock.reverse(doc.companyId, doc.name, m);
	}

	// A receipt receives its order rows (a return gives them back), never beyond what was ordered.
	private async receiveOnOrders(m: EntityManager, items: PurchaseReceiptItem[], direction: 1 | -1) {
		const orders = new Set<string>();
		for (const [index, row] of items.entries()) {
			if (!row.purchaseOrderItemId) continue;
			const ordered = await m.findOneOrFail(PurchaseOrderItem, {
				where: { id: row.purchaseOrderItemId },
				lock: { mode: "pessimistic_write" },
			});
			const order = await m.findOneByOrFail(PurchaseOrder, { id: ordered.parentId });
			const orderDoc = await m.findOneByOrFail(Document, { id: order.id });
			if (direction === 1 && row.stockQty.gt(0)) {
				if (orderDoc.docstatus !== 1) throw invalid(`Purchase Order ${orderDoc.name} is not submitted`);
				if (order.onHold || order.closed)
					throw invalid(`Purchase Order ${orderDoc.name} is ${order.onHold ? "on hold" : "closed"}`);
			}
			ordered.receivedQty = ordered.receivedQty.plus(row.stockQty.mul(direction));
			if (direction === 1 && ordered.receivedQty.gt(ordered.stockQty)) {
				const item = await m.findOneByOrFail(Item, { id: row.itemId });
				throw invalid(
					`Row ${index + 1}: cannot receive more than ordered on Purchase Order ${orderDoc.name} for item ${item.name}`,
				);
			}
			await m.save(PurchaseOrderItem, ordered);
			orders.add(order.id);
		}
		for (const id of orders) await this.documents.refreshOrderProgress(m, id);
	}

	// A return adds to its original rows' returned quantity, never past what was received.
	private async applyReceiptReturn(
		m: EntityManager,
		receipt: PurchaseReceipt,
		items: PurchaseReceiptItem[],
		direction: 1 | -1,
	) {
		const originalDoc = await m.findOneByOrFail(Document, { id: receipt.returnAgainstId! });
		if (direction === 1 && originalDoc.docstatus !== 1)
			throw invalid(`Purchase Receipt ${originalDoc.name} is not submitted`);
		for (const [index, row] of items.entries()) {
			const source = await m.findOneOrFail(PurchaseReceiptItem, {
				where: { id: row.returnAgainstItemId! },
				lock: { mode: "pessimistic_write" },
			});
			source.returnedQty = source.returnedQty.plus(row.stockQty.neg().mul(direction));
			if (direction === 1 && source.returnedQty.gt(source.stockQty)) {
				const item = await m.findOneByOrFail(Item, { id: row.itemId });
				const left = source.stockQty.minus(source.returnedQty).plus(row.stockQty.neg());
				throw invalid(
					`Row ${index + 1}: only ${left.toString()} of item ${item.name} can still be returned against ${originalDoc.name}`,
				);
			}
			await m.save(PurchaseReceiptItem, source);
		}
		await this.documents.refreshReceiptProgress(m, originalDoc.id);
	}

	// An invoice bills its receipt rows, never beyond their amount.
	private async billReceipts(m: EntityManager, items: PurchaseInvoiceItem[], direction: 1 | -1) {
		const receipts = new Set<string>();
		for (const [index, row] of items.entries()) {
			if (!row.purchaseReceiptItemId) continue;
			const received = await m.findOneOrFail(PurchaseReceiptItem, {
				where: { id: row.purchaseReceiptItemId },
				lock: { mode: "pessimistic_write" },
			});
			const receiptDoc = await m.findOneByOrFail(Document, { id: received.parentId });
			if (direction === 1 && receiptDoc.docstatus !== 1)
				throw invalid(`Purchase Receipt ${receiptDoc.name} is not submitted`);
			received.billedAmount = received.billedAmount.plus(row.amount.mul(direction));
			if (direction === 1 && received.billedAmount.gt(received.amount)) {
				const item = await m.findOneByOrFail(Item, { id: row.itemId });
				throw invalid(
					`Row ${index + 1}: this invoice is over the Purchase Receipt ${receiptDoc.name} by ${received.billedAmount.minus(received.amount).toFixed(2)} for item ${item.name}`,
				);
			}
			await m.save(PurchaseReceiptItem, received);
			receipts.add(received.parentId);
		}
		for (const id of receipts) await this.documents.refreshReceiptProgress(m, id);
	}

	// Mails a submitted request to each supplier that has an email and is set to receive it. Runs after the submit
	// has committed; a failed mail is logged, not undone.
	async afterSubmit(doctype: BuyingDocType, doc: Document): Promise<void> {
		if (doctype !== "Request for Quotation") return;
		const m = this.dataSource.manager;
		const { header, children } = await this.documents.rows(m, doctype, doc.id);
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const items = await m.find(Item, { where: { id: In(children.items.map((row) => row.itemId)) } });
		const itemName = new Map(items.map((item) => [item.id, item.itemName]));
		const lines = children.items
			.map((row) => `- ${itemName.get(row.itemId)}: ${row.qty.toString()}`)
			.join("\n");
		for (const row of children.suppliers) {
			if (!row.sendEmail || !row.email) continue;
			const text = `${header.messageForSupplier ?? `${company.name} requests a quotation for:`}\n\n${lines}\n\nReference: ${doc.name}`;
			try {
				await this.mail.send({
					to: row.email,
					subject: `Request for Quotation ${doc.name} from ${company.name}`,
					text,
					html: `<pre>${text.replace(/[&<>]/g, (char) => `&#${char.charCodeAt(0)};`)}</pre>`,
				});
			} catch (error) {
				this.logger.warn(`Could not mail ${doc.name} to ${row.email}: ${String(error)}`);
			}
		}
	}

	// Purchase order approval: a draft waits for a Purchase Manager, who submits or rejects it.
	async requestApproval(companyId: string, name: string, actorId: string) {
		return this.dataSource.transaction(async (m) => {
			const { doc, order } = await this.lockOrder(m, companyId, name);
			if (doc.docstatus !== 0) throw new BusinessRuleException(`Purchase Order ${name} is not a draft`);
			if (order.approvalState === "Pending Approval")
				throw new BusinessRuleException(`Purchase Order ${name} is already pending approval`);
			assertNotOnHold(await m.findOneByOrFail(Supplier, { id: order.supplierId }), "Orders");
			order.approvalState = "Pending Approval";
			await m.save(PurchaseOrder, order);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "request approval",
				entityType: "Purchase Order",
				entityId: name,
			});
		});
	}

	async reject(companyId: string, name: string, actorId: string) {
		return this.dataSource.transaction(async (m) => {
			const { order } = await this.pendingOrder(m, companyId, name);
			order.approvalState = "Rejected";
			await m.save(PurchaseOrder, order);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "reject",
				entityType: "Purchase Order",
				entityId: name,
			});
		});
	}

	approve(companyId: string, name: string, actorId: string) {
		return this.lifecycle.submit(
			companyId,
			"Purchase Order",
			name,
			{
				onSubmit: async (m) => {
					const { order } = await this.pendingOrder(m, companyId, name);
					assertNotOnHold(await m.findOneByOrFail(Supplier, { id: order.supplierId }), "Orders");
					order.approvalState = "Approved";
					await m.save(PurchaseOrder, order);
					await this.documents.refreshOrderProgress(m, order.id);
					const rows = await m.find(PurchaseOrderItem, { where: { parentId: order.id } });
					await this.manufacturing.orderRequests(m, rows, 1);
					await this.extended.orderBlanket(m, rows, 1);
					await this.audit.record(m, {
						companyId,
						actorId,
						action: "approve",
						entityType: "Purchase Order",
						entityId: name,
					});
				},
				onCancel: async () => undefined,
			},
			actorId,
		);
	}

	// Hold / resume and close / reopen a submitted order.
	async setOrderFlag(
		companyId: string,
		name: string,
		flag: "onHold" | "closed",
		value: boolean,
		actorId: string,
	) {
		return this.dataSource.transaction(async (m) => {
			const { doc, order } = await this.lockOrder(m, companyId, name);
			if (doc.docstatus !== 1) throw new BusinessRuleException(`Purchase Order ${name} is not submitted`);
			order[flag] = value;
			await m.save(PurchaseOrder, order);
			const action = flag === "onHold" ? (value ? "hold" : "resume") : value ? "close" : "reopen";
			await this.audit.record(m, {
				companyId,
				actorId,
				action,
				entityType: "Purchase Order",
				entityId: name,
			});
		});
	}

	private async lockOrder(m: EntityManager, companyId: string, name: string) {
		const doc = await m.findOne(Document, {
			where: { companyId, doctype: "Purchase Order", name },
			lock: { mode: "pessimistic_write" },
		});
		if (!doc) throw new NotFoundException(`Purchase Order ${name} not found`);
		const { header } = await this.documents.rows(m, "Purchase Order", doc.id, true);
		return { doc, order: header as PurchaseOrder };
	}

	private async pendingOrder(m: EntityManager, companyId: string, name: string) {
		const found = await this.lockOrder(m, companyId, name);
		if (found.doc.docstatus !== 0 || found.order.approvalState !== "Pending Approval") {
			throw new BusinessRuleException(`Purchase Order ${name} is not pending approval`);
		}
		return found;
	}

	// A document cannot be cancelled while a submitted later document links to one of its rows.
	private async refuseIfLinked(
		m: EntityManager,
		doc: Document,
		laterDoctype: string,
		laterRows: typeof SupplierQuotationItem | typeof PurchaseOrderItem | typeof PurchaseInvoiceItem,
		linkField: string,
		ownRows: typeof RequestForQuotationItem | typeof SupplierQuotationItem | typeof PurchaseOrderItem,
	) {
		const table = m.getRepository(laterRows).metadata.tableName;
		const own = m.getRepository(ownRows).metadata.tableName;
		const [linked] = await m.query(
			`SELECT d.name FROM "${table}" r JOIN documents d ON d.id = r."parentId"
			 JOIN "${own}" o ON o.id = r."${linkField}"
			 WHERE o."parentId" = $1 AND d.docstatus = 1 LIMIT 1`,
			[doc.id],
		);
		if (linked)
			throw new BusinessRuleException(
				`Cannot cancel ${doc.doctype} ${doc.name}: ${laterDoctype} ${linked.name} is submitted against it`,
			);
	}

	// A submitted supplier quotation marks its supplier Received on the requests it quotes; cancelling sets Pending.
	private async markQuoted(m: EntityManager, doc: Document, status: "Received" | "Pending") {
		const { header, children } = await this.documents.rows(m, "Supplier Quotation", doc.id);
		const rfqItemIds = children.items.map((row) => row.requestForQuotationItemId).filter(Boolean);
		if (!rfqItemIds.length) return;
		const rfqItems = await m.find(RequestForQuotationItem, { where: { id: In(rfqItemIds) } });
		for (const parentId of new Set(rfqItems.map((row) => row.parentId))) {
			await m.update(
				RequestForQuotationSupplier,
				{ parentId, supplierId: header.supplierId },
				{ quoteStatus: status },
			);
		}
	}

	private async submitInvoice(m: EntityManager, doc: Document) {
		const { header, children } = await this.documents.rows(m, "Purchase Invoice", doc.id, true);
		const invoice = header as PurchaseInvoice;
		const items = children.items as PurchaseInvoiceItem[];
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const supplier = await m.findOneByOrFail(Supplier, { id: invoice.supplierId });
		if (supplier.disabled) throw invalid(`Supplier ${supplier.name} is disabled`);
		assertNotOnHold(supplier, "Invoices");
		await this.checks.fiscalYear(m, doc.companyId, invoice.postingDate);

		if (invoice.updateStock && !invoice.isReturn)
			await this.quality.assertInspected(m, doc, items, "purchase");
		await this.applyToOrders(m, invoice, items, 1);
		await this.billReceipts(m, items, 1);
		if (invoice.returnAgainstId) await this.applyReturn(m, invoice, items, 1);

		const { facts, totals } = await this.documents.totalsOf(m, invoice, items, children.taxes);

		// Stock first: the GL debits inventory with what the stock ledger valued.
		const stockRows = items.filter((row, n) => invoice.updateStock && facts[n].isStockItem);
		const entries = stockRows.length
			? await this.stock.post(
					{
						companyId: doc.companyId,
						voucherNo: doc.name,
						voucherType: "Purchase Invoice",
						postingDate: invoice.postingDate,
						lines: stockRows.map((row) => ({
							itemId: row.itemId,
							warehouseId: row.warehouseId!,
							qty: row.stockQty,
							rate: row.valuationRate,
						})),
					},
					m,
				)
			: [];
		const stockValue = new Map(stockRows.map((row, k) => [row.id, entries[k].stockValueDifference]));

		const lines = new GlLines();
		const against = invoice.returnAgainstId
			? (await m.findOneByOrFail(Document, { id: invoice.returnAgainstId })).name
			: doc.name;
		// The supplier is credited what they are owed, in company currency.
		const basePayable =
			invoice.roundingAdjustment.isZero() || invoice.roundedTotal.isZero()
				? invoice.baseGrandTotal
				: invoice.baseRoundedTotal;
		lines.add(invoice.creditToId, basePayable.neg(), null, {
			supplierId: supplier.id,
			againstVoucherType: "Purchase Invoice",
			againstVoucherNo: against,
		});
		items.forEach((row, n) => {
			if (facts[n].isStockItem && invoice.updateStock) {
				const value = stockValue.get(row.id)!;
				lines.add(row.expenseAccountId!, value, row.costCenterId);
				const difference = row.baseNetAmount.plus(row.itemTaxAmount).minus(value);
				if (!difference.isZero())
					lines.add(
						company.stockAdjustmentAccountId,
						difference,
						row.costCenterId,
						{},
						"stock adjustment account",
					);
			} else if (facts[n].isStockItem) {
				lines.add(row.expenseAccountId!, row.baseNetAmount.plus(row.itemTaxAmount), row.costCenterId, {
					projectId: row.projectId,
				});
			} else {
				lines.add(row.expenseAccountId!, row.baseNetAmount, row.costCenterId, { projectId: row.projectId });
			}
		});
		children.taxes.forEach((tax, i) => {
			const sign = tax.addDeductTax === "Deduct" ? -1 : 1;
			if (tax.category !== "Valuation")
				lines.add(tax.accountHeadId, tax.baseTaxAmount.mul(sign), tax.costCenterId);
			const capitalised = totals.items.reduce((sum, item) => sum.plus(item.valuationShares[i]), ZERO);
			if (!capitalised.isZero()) lines.add(tax.accountHeadId, capitalised.neg(), tax.costCenterId);
		});
		if (!invoice.baseRoundingAdjustment.isZero() && !invoice.roundedTotal.isZero()) {
			lines.add(
				company.roundOffAccountId,
				invoice.baseRoundingAdjustment,
				company.roundOffCostCenterId,
				{},
				"round off account",
			);
		}
		lines.balance(company);

		await this.gl.post(
			{
				companyId: doc.companyId,
				voucherNo: doc.name,
				voucherType: "Purchase Invoice",
				postingDate: invoice.postingDate,
				currency: company.currency,
				lines: await lines.toGl(m, company),
			},
			m,
		);
		await this.refreshOutstanding(m, doc, invoice);
	}

	// The invoice's outstanding amount (and a credit or debit note's original's) from the party ledger.
	private async refreshOutstanding(m: EntityManager, doc: Document, invoice: PurchaseInvoice) {
		const refs = [{ type: doc.doctype, name: doc.name }];
		if (invoice.returnAgainstId) {
			const original = await m.findOneByOrFail(Document, { id: invoice.returnAgainstId });
			refs.push({ type: original.doctype, name: original.name });
		}
		await this.ledger.refresh(m, doc.companyId, refs);
	}

	private async cancelInvoice(m: EntityManager, doc: Document) {
		const [debitNote] = await m.query(
			`SELECT d.name FROM purchase_invoices r JOIN documents d ON d.id = r.id
			 WHERE r."returnAgainstId" = $1 AND d.docstatus = 1 LIMIT 1`,
			[doc.id],
		);
		if (debitNote)
			throw new BusinessRuleException(
				`Cannot cancel Purchase Invoice ${doc.name}: Debit Note ${debitNote.name} is submitted against it`,
			);
		const { header, children } = await this.documents.rows(m, "Purchase Invoice", doc.id, true);
		const invoice = header as PurchaseInvoice;
		const items = children.items as PurchaseInvoiceItem[];
		if (invoice.updateStock) await this.landed.assertNotLanded(m, doc);
		await this.applyToOrders(m, invoice, items, -1);
		await this.billReceipts(m, items, -1);
		if (invoice.returnAgainstId) await this.applyReturn(m, invoice, items, -1);
		await this.ledger.assertNotAllocated(m, doc.companyId, { type: doc.doctype, name: doc.name });
		await this.gl.reverse(doc.companyId, doc.name, m);
		await this.refreshOutstanding(m, doc, invoice);
		if (invoice.updateStock) await this.stock.reverse(doc.companyId, doc.name, m);
	}

	// An invoice bills its order rows (and receives them when it updates stock). Allowances are zero: an order row
	// cannot be billed or received beyond what was ordered.
	private async applyToOrders(
		m: EntityManager,
		invoice: PurchaseInvoice,
		items: PurchaseInvoiceItem[],
		direction: 1 | -1,
	) {
		const orders = new Set<string>();
		for (const [index, row] of items.entries()) {
			if (!row.purchaseOrderItemId) continue;
			const ordered = await m.findOneOrFail(PurchaseOrderItem, {
				where: { id: row.purchaseOrderItemId },
				lock: { mode: "pessimistic_write" },
			});
			const order = await m.findOneByOrFail(PurchaseOrder, { id: ordered.parentId });
			const orderDoc = await m.findOneByOrFail(Document, { id: order.id });
			if (direction === 1) {
				if (orderDoc.docstatus !== 1) throw invalid(`Purchase Order ${orderDoc.name} is not submitted`);
				if (order.onHold || order.closed)
					throw invalid(`Purchase Order ${orderDoc.name} is ${order.onHold ? "on hold" : "closed"}`);
			}
			const item = await m.findOneByOrFail(Item, { id: row.itemId });
			ordered.billedAmount = ordered.billedAmount.plus(row.amount.mul(direction));
			if (direction === 1 && ordered.billedAmount.gt(ordered.amount)) {
				throw invalid(
					`Row ${index + 1}: this invoice is over the Purchase Order ${orderDoc.name} by ${ordered.billedAmount.minus(ordered.amount).toFixed(2)} for item ${item.name}`,
				);
			}
			if (invoice.updateStock && item.isStockItem) {
				ordered.receivedQty = ordered.receivedQty.plus(row.stockQty.mul(direction));
				if (direction === 1 && ordered.receivedQty.gt(ordered.stockQty)) {
					throw invalid(
						`Row ${index + 1}: cannot receive more than ordered on Purchase Order ${orderDoc.name} for item ${item.name}`,
					);
				}
			}
			await m.save(PurchaseOrderItem, ordered);
			orders.add(order.id);
		}
		for (const id of orders) await this.documents.refreshOrderProgress(m, id);
	}

	// A debit note adds to its original rows' returned quantity (never past what was invoiced) and reduces the
	// original invoice's outstanding amount.
	private async applyReturn(
		m: EntityManager,
		invoice: PurchaseInvoice,
		items: PurchaseInvoiceItem[],
		direction: 1 | -1,
	) {
		const original = await m.findOneOrFail(PurchaseInvoice, {
			where: { id: invoice.returnAgainstId! },
			lock: { mode: "pessimistic_write" },
		});
		const originalDoc = await m.findOneByOrFail(Document, { id: original.id });
		if (direction === 1 && originalDoc.docstatus !== 1)
			throw invalid(`Purchase Invoice ${originalDoc.name} is not submitted`);
		for (const [index, row] of items.entries()) {
			const source = await m.findOneOrFail(PurchaseInvoiceItem, {
				where: { id: row.returnAgainstItemId! },
				lock: { mode: "pessimistic_write" },
			});
			source.returnedQty = source.returnedQty.plus(row.stockQty.neg().mul(direction));
			if (direction === 1 && source.returnedQty.gt(source.stockQty)) {
				const item = await m.findOneByOrFail(Item, { id: row.itemId });
				const left = source.stockQty.minus(source.returnedQty).plus(row.stockQty.neg());
				throw invalid(
					`Row ${index + 1}: only ${left.toString()} of item ${item.name} can still be returned against ${originalDoc.name}`,
				);
			}
			await m.save(PurchaseInvoiceItem, source);
		}
	}
}

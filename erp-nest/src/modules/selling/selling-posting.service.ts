import { ManufacturingExtendedService } from "../manufacturing/manufacturing-extended.service";
import { QualityService } from "../stock-operations/quality.service";
import { PickListService } from "../stock-operations/pick-list.service";
import { PackingService } from "../stock-operations/packing.service";
import { PartyLedgerService } from "../platform/party-ledger.service";
import { Injectable, NotFoundException } from "@nestjs/common";
import Decimal from "decimal.js";
import { DataSource, EntityManager } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { AssetsPostingService } from "../assets/assets-posting.service";
import { ProjectsService } from "../projects/projects.service";
import { Company } from "../company/entities/company.entity";
import { AuditService } from "../platform/audit.service";
import { DocumentHandler, DocumentLifecycleService } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { GlLedgerService } from "../platform/gl-ledger.service";
import { StockLedgerService } from "../platform/stock-ledger.service";
import { Customer, CustomerGroup, Item } from "../setup/entities/masters.entity";
import { PreferencesService } from "../setup/preferences.service";
import { basePayableTotal, ZERO } from "../transactions/document-tables";
import { GlLines } from "../transactions/gl-lines";
import { SellingDocType, SellingDocumentsService } from "./selling-documents.service";
import {
	DeliveryNote,
	DeliveryNoteItem,
	SalesInvoice,
	SalesInvoiceItem,
	SalesOrder,
	SalesOrderItem,
	SalesInvoiceTimesheet,
} from "./entities/selling.entity";

const invalid = (message: string) => new BusinessRuleException(message);

// What submitting and cancelling a selling document does, and the sales order's approval, hold and close actions.
@Injectable()
export class SellingPostingService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly documents: SellingDocumentsService,
		private readonly lifecycle: DocumentLifecycleService,
		private readonly gl: GlLedgerService,
		private readonly ledger: PartyLedgerService,
		private readonly stock: StockLedgerService,
		private readonly preferences: PreferencesService,
		private readonly audit: AuditService,
		private readonly assets: AssetsPostingService,
		private readonly projects: ProjectsService,
		private readonly quality: QualityService,
		private readonly packing: PackingService,
		private readonly pickLists: PickListService,
		private readonly extended: ManufacturingExtendedService,
	) {}

	handler(doctype: SellingDocType): DocumentHandler {
		switch (doctype) {
			case "Quotation":
				return {
					onSubmit: (m, doc) => this.documents.rows(m, doctype, doc.id).then(() => undefined),
					onCancel: (m, doc) =>
						this.refuseIfLinked(
							m,
							doc,
							"Sales Order",
							"sales_order_items",
							"quotationItemId",
							"quotation_items",
						),
				};
			case "Sales Order":
				return {
					// Submitting directly is allowed only when the company's preference does not ask for approval.
					onSubmit: async (m, doc) => {
						const order = await this.lockOrder(m, doc);
						if (await this.needsApproval(m, order)) {
							throw invalid("Sales Order needs approval. Request approval, then a manager approves it.");
						}
						await this.submitOrder(m, doc, order);
					},
					onCancel: async (m, doc) => {
						await this.refuseIfLinked(
							m,
							doc,
							"Sales Invoice",
							"sales_invoice_items",
							"salesOrderItemId",
							"sales_order_items",
						);
						await this.extended.orderBlanket(
							m,
							await m.find(SalesOrderItem, { where: { parentId: doc.id } }),
							-1,
						);
					},
				};
			case "Sales Invoice":
				return {
					onSubmit: (m, doc) => this.submitInvoice(m, doc),
					onCancel: (m, doc) => this.cancelInvoice(m, doc),
				};
			case "Delivery Note":
				return {
					onSubmit: (m, doc) => this.submitDelivery(m, doc),
					onCancel: (m, doc) => this.cancelDelivery(m, doc),
				};
		}
	}

	// Delivery Note

	// Stock rows leave at FIFO (a return comes back at what the original delivered it at) against Cost of Goods Sold;
	// the order rows are delivered.
	private async submitDelivery(m: EntityManager, doc: Document) {
		const { header, children } = await this.documents.rows(m, "Delivery Note", doc.id, true);
		const note = header as DeliveryNote;
		const items = children.items as DeliveryNoteItem[];
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const customer = await m.findOneByOrFail(Customer, { id: note.customerId });
		if (customer.disabled) throw invalid(`Customer ${customer.name} is disabled`);
		const { facts } = await this.documents.totalsOf(m, note, items, children.taxes);
		if (!note.isReturn) {
			await this.quality.assertInspected(m, doc, items, "delivery");
			await this.packing.assertPacked(m, doc, items);
			await this.pickLists.applyMoved(m, doc.companyId, this.moved(items), 1);
		}
		await this.deliverOnOrders(m, items, 1);
		if (note.returnAgainstId) await this.applyDeliveryReturn(m, note, items, 1);
		if (!note.isReturn) {
			// Only what is not already on an order counts against the credit limit (the order counted it).
			const fresh = items
				.filter((row) => !row.salesOrderItemId)
				.reduce((sum, row) => sum.plus(row.baseNetAmount), ZERO);
			if (fresh.gt(0) && !customer.bypassCreditLimitCheck) {
				const share = fresh.div(note.baseNetTotal.isZero() ? 1 : note.baseNetTotal);
				await this.checkCreditLimit(m, customer, basePayableTotal(note).mul(share));
			}
		}

		const stockRows = items.filter((_, n) => facts[n].isStockItem);
		const lines: { row: DeliveryNoteItem; rate?: Decimal }[] = [];
		for (const row of stockRows) {
			if (!note.isReturn) {
				lines.push({ row });
				continue;
			}
			const original = await m.findOneByOrFail(DeliveryNoteItem, { id: row.returnAgainstItemId! });
			lines.push({ row, rate: original.incomingRate ?? ZERO });
		}
		const entries = lines.length
			? await this.stock.post(
					{
						companyId: doc.companyId,
						voucherNo: doc.name,
						voucherType: "Delivery Note",
						postingDate: note.postingDate,
						lines: lines.map(({ row, rate }) => ({
							itemId: row.itemId,
							warehouseId: row.warehouseId!,
							qty: row.stockQty.neg(),
							rate,
							batchId: row.batchId,
							serialNos: row.serialNos,
						})),
					},
					m,
				)
			: [];
		const glLines = new GlLines();
		for (const [k, { row }] of lines.entries()) {
			const value = entries[k].stockValueDifference;
			if (!note.isReturn) {
				row.incomingRate = value.neg().div(row.stockQty);
				await m.save(DeliveryNoteItem, row);
			}
			// The stock value difference is negative for a delivery: Cost of Goods Sold up, inventory down.
			glLines.add(row.expenseAccountId, value.neg(), row.costCenterId, {}, "Cost of Goods Sold account");
			glLines.add(company.defaultInventoryAccountId, value, null, {}, "default inventory account");
		}
		const posted = await glLines.toGl(m, company);
		if (!posted.length) return;
		await this.gl.post(
			{
				companyId: doc.companyId,
				voucherNo: doc.name,
				voucherType: "Delivery Note",
				postingDate: note.postingDate,
				currency: company.currency,
				lines: posted,
			},
			m,
		);
	}

	private async cancelDelivery(m: EntityManager, doc: Document) {
		const [linked] = await m.query(
			`SELECT 'Return ' || d.name AS what FROM delivery_notes r JOIN documents d ON d.id = r.id
			 WHERE r."returnAgainstId" = $1 AND d.docstatus = 1
			 UNION ALL
			 SELECT 'Sales Invoice ' || d.name FROM sales_invoice_items i JOIN documents d ON d.id = i."parentId"
			 JOIN delivery_note_items n ON n.id = i."deliveryNoteItemId" WHERE n."parentId" = $1 AND d.docstatus = 1
			 LIMIT 1`,
			[doc.id],
		);
		if (linked) throw invalid(`Cannot cancel Delivery Note ${doc.name}: ${linked.what} is made against it`);
		const { header, children } = await this.documents.rows(m, "Delivery Note", doc.id, true);
		const note = header as DeliveryNote;
		const items = children.items as DeliveryNoteItem[];
		if (!note.isReturn) await this.pickLists.applyMoved(m, doc.companyId, this.moved(items), -1);
		await this.packing.cancelSlips(m, doc);
		await this.deliverOnOrders(m, items, -1);
		if (note.returnAgainstId) await this.applyDeliveryReturn(m, note, items, -1);
		await this.gl.reverse(doc.companyId, doc.name, m);
		await this.stock.reverse(doc.companyId, doc.name, m);
	}

	// The pick list rows a delivery note's rows deliver, in stock units.
	private moved(items: DeliveryNoteItem[]) {
		return items.map((row) => ({
			pickListItemId: row.pickListItemId,
			itemId: row.itemId,
			qty: row.stockQty,
		}));
	}

	// A delivery note delivers its order rows (a return gives them back), never beyond what was ordered.
	private async deliverOnOrders(m: EntityManager, items: DeliveryNoteItem[], direction: 1 | -1) {
		const orders = new Set<string>();
		for (const [index, row] of items.entries()) {
			if (!row.salesOrderItemId) continue;
			const ordered = await m.findOneOrFail(SalesOrderItem, {
				where: { id: row.salesOrderItemId },
				lock: { mode: "pessimistic_write" },
			});
			const order = await m.findOneByOrFail(SalesOrder, { id: ordered.parentId });
			const orderDoc = await m.findOneByOrFail(Document, { id: order.id });
			if (direction === 1 && row.stockQty.gt(0)) {
				if (orderDoc.docstatus !== 1) throw invalid(`Sales Order ${orderDoc.name} is not submitted`);
				if (order.onHold || order.closed) {
					throw invalid(`Sales Order ${orderDoc.name} is ${order.onHold ? "on hold" : "closed"}`);
				}
			}
			ordered.deliveredQty = ordered.deliveredQty.plus(row.stockQty.mul(direction));
			if (direction === 1 && ordered.deliveredQty.gt(ordered.stockQty)) {
				const item = await m.findOneByOrFail(Item, { id: row.itemId });
				throw invalid(
					`Row ${index + 1}: cannot deliver more than ordered on Sales Order ${orderDoc.name} for item ${item.name}`,
				);
			}
			await m.save(SalesOrderItem, ordered);
			orders.add(order.id);
		}
		for (const id of orders) await this.documents.refreshOrderProgress(m, id);
	}

	// A return adds to its original rows' returned quantity, never past what was delivered.
	private async applyDeliveryReturn(
		m: EntityManager,
		note: DeliveryNote,
		items: DeliveryNoteItem[],
		direction: 1 | -1,
	) {
		const originalDoc = await m.findOneByOrFail(Document, { id: note.returnAgainstId! });
		if (direction === 1 && originalDoc.docstatus !== 1)
			throw invalid(`Delivery Note ${originalDoc.name} is not submitted`);
		for (const [index, row] of items.entries()) {
			const source = await m.findOneOrFail(DeliveryNoteItem, {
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
			await m.save(DeliveryNoteItem, source);
		}
		await this.documents.refreshDeliveryProgress(m, originalDoc.id);
	}

	// An invoice bills its delivery note rows, never beyond their amount.
	private async billDeliveries(m: EntityManager, items: SalesInvoiceItem[], direction: 1 | -1) {
		const notes = new Set<string>();
		for (const [index, row] of items.entries()) {
			if (!row.deliveryNoteItemId) continue;
			const delivered = await m.findOneOrFail(DeliveryNoteItem, {
				where: { id: row.deliveryNoteItemId },
				lock: { mode: "pessimistic_write" },
			});
			const noteDoc = await m.findOneByOrFail(Document, { id: delivered.parentId });
			if (direction === 1 && noteDoc.docstatus !== 1)
				throw invalid(`Delivery Note ${noteDoc.name} is not submitted`);
			delivered.billedAmount = delivered.billedAmount.plus(row.amount.mul(direction));
			if (direction === 1 && delivered.billedAmount.gt(delivered.amount)) {
				const item = await m.findOneByOrFail(Item, { id: row.itemId });
				throw invalid(
					`Row ${index + 1}: this invoice is over the Delivery Note ${noteDoc.name} by ${delivered.billedAmount.minus(delivered.amount).toFixed(2)} for item ${item.name}`,
				);
			}
			await m.save(DeliveryNoteItem, delivered);
			notes.add(delivered.parentId);
		}
		for (const id of notes) await this.documents.refreshDeliveryProgress(m, id);
	}

	// The approval the preference asks for: always, or above an amount (base grand total).
	private async needsApproval(m: EntityManager, order: SalesOrder) {
		const preferences = await this.preferences.get(order.companyId, m);
		if (preferences.salesOrderApproval === "Always") return true;
		if (preferences.salesOrderApproval === "Above Amount") {
			return order.baseGrandTotal.gt(preferences.salesOrderApprovalAmount ?? 0);
		}
		return false;
	}

	private async submitOrder(m: EntityManager, doc: Document, order: SalesOrder) {
		const customer = await m.findOneByOrFail(Customer, { id: order.customerId });
		if (customer.disabled) throw invalid(`Customer ${customer.name} is disabled`);
		if (!customer.bypassCreditLimitCheck)
			await this.checkCreditLimit(m, customer, order.baseGrandTotal, doc.id);
		order.approvalState = "Approved";
		await m.save(SalesOrder, order);
		await this.documents.refreshOrderProgress(m, order.id);
		await this.extended.orderBlanket(m, await m.find(SalesOrderItem, { where: { parentId: order.id } }), 1);
	}

	async requestApproval(companyId: string, name: string, actorId: string) {
		return this.dataSource.transaction(async (m) => {
			const { doc, order } = await this.findOrder(m, companyId, name);
			if (doc.docstatus !== 0) throw invalid(`Sales Order ${name} is not a draft`);
			if (order.approvalState === "Pending Approval")
				throw invalid(`Sales Order ${name} is already pending approval`);
			if (!(await this.needsApproval(m, order))) {
				throw invalid(`Sales Order ${name} does not need approval. Submit it.`);
			}
			order.approvalState = "Pending Approval";
			await m.save(SalesOrder, order);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "request approval",
				entityType: "Sales Order",
				entityId: name,
			});
		});
	}

	async reject(companyId: string, name: string, actorId: string) {
		return this.dataSource.transaction(async (m) => {
			const { order } = await this.pendingOrder(m, companyId, name);
			order.approvalState = "Rejected";
			await m.save(SalesOrder, order);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "reject",
				entityType: "Sales Order",
				entityId: name,
			});
		});
	}

	approve(companyId: string, name: string, actorId: string) {
		return this.lifecycle.submit(
			companyId,
			"Sales Order",
			name,
			{
				onSubmit: async (m, doc) => {
					const { order } = await this.pendingOrder(m, companyId, name);
					await this.submitOrder(m, doc, order);
					await this.audit.record(m, {
						companyId,
						actorId,
						action: "approve",
						entityType: "Sales Order",
						entityId: name,
					});
				},
				onCancel: async () => undefined,
			},
			actorId,
		);
	}

	async setOrderFlag(
		companyId: string,
		name: string,
		flag: "onHold" | "closed",
		value: boolean,
		actorId: string,
	) {
		return this.dataSource.transaction(async (m) => {
			const { doc, order } = await this.findOrder(m, companyId, name);
			if (doc.docstatus !== 1) throw invalid(`Sales Order ${name} is not submitted`);
			order[flag] = value;
			await m.save(SalesOrder, order);
			const action = flag === "onHold" ? (value ? "hold" : "resume") : value ? "close" : "reopen";
			await this.audit.record(m, { companyId, actorId, action, entityType: "Sales Order", entityId: name });
		});
	}

	private async lockOrder(m: EntityManager, doc: Document) {
		const { header } = await this.documents.rows(m, "Sales Order", doc.id, true);
		return header as SalesOrder;
	}

	private async findOrder(m: EntityManager, companyId: string, name: string) {
		const doc = await m.findOne(Document, {
			where: { companyId, doctype: "Sales Order", name },
			lock: { mode: "pessimistic_write" },
		});
		if (!doc) throw new NotFoundException(`Sales Order ${name} not found`);
		return { doc, order: await this.lockOrder(m, doc) };
	}

	private async pendingOrder(m: EntityManager, companyId: string, name: string) {
		const found = await this.findOrder(m, companyId, name);
		if (found.doc.docstatus !== 0 || found.order.approvalState !== "Pending Approval") {
			throw invalid(`Sales Order ${name} is not pending approval`);
		}
		return found;
	}

	// ERPNext's credit limit: the customer's (else its group's) limit against its receivable balance in the GL, the
	// unbilled part of its submitted orders, and this document. Off when the company's preference says so.
	private async checkCreditLimit(
		m: EntityManager,
		customer: Customer,
		amount: Decimal,
		excludeOrderId?: string,
	) {
		const preferences = await this.preferences.get(customer.companyId, m);
		if (!preferences.enforceCreditLimit) return;
		let limit = customer.creditLimit;
		if (!limit?.gt(0) && customer.customerGroupId) {
			limit = (await m.findOneBy(CustomerGroup, { id: customer.customerGroupId }))?.creditLimit ?? null;
		}
		if (!limit?.gt(0)) return;
		const [ledger] = await m.query(
			`SELECT COALESCE(SUM(debit - credit), 0)::text AS balance FROM gl_entries WHERE "customerId" = $1`,
			[customer.id],
		);
		const [orders] = await m.query(
			`SELECT COALESCE(SUM(o."baseGrandTotal" * (100 - LEAST(o."perBilled", 100)) / 100), 0)::text AS unbilled
			 FROM sales_orders o JOIN documents d ON d.id = o.id
			 WHERE o."customerId" = $1 AND d.docstatus = 1 AND NOT o.closed AND o.id <> $2`,
			[customer.id, excludeOrderId ?? "00000000-0000-0000-0000-000000000000"],
		);
		const outstanding = new Decimal(ledger.balance).plus(orders.unbilled);
		if (outstanding.plus(amount).gt(limit)) {
			throw invalid(
				`Credit limit crossed for customer ${customer.name}: outstanding ${outstanding.toFixed(2)}, this document ${amount.toFixed(2)}, limit ${limit.toFixed(2)}`,
			);
		}
	}

	// A document cannot be cancelled while a submitted later document links to one of its rows.
	private async refuseIfLinked(
		m: EntityManager,
		doc: Document,
		laterDoctype: string,
		laterRows: string,
		linkField: string,
		ownRows: string,
	) {
		const [linked] = await m.query(
			`SELECT d.name FROM "${laterRows}" r JOIN documents d ON d.id = r."parentId"
			 JOIN "${ownRows}" o ON o.id = r."${linkField}"
			 WHERE o."parentId" = $1 AND d.docstatus = 1 LIMIT 1`,
			[doc.id],
		);
		if (linked) {
			throw invalid(
				`Cannot cancel ${doc.doctype} ${doc.name}: ${laterDoctype} ${linked.name} is submitted against it`,
			);
		}
	}

	private async submitInvoice(m: EntityManager, doc: Document) {
		const { header, children } = await this.documents.rows(m, "Sales Invoice", doc.id, true);
		const invoice = header as SalesInvoice;
		const items = children.items as SalesInvoiceItem[];
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const customer = await m.findOneByOrFail(Customer, { id: invoice.customerId });
		if (customer.disabled) throw invalid(`Customer ${customer.name} is disabled`);
		const { facts } = await this.documents.totalsOf(m, invoice, items, children.taxes);
		if (invoice.updateStock && !invoice.isReturn)
			await this.quality.assertInspected(m, doc, items, "delivery");

		await this.applyToOrders(m, invoice, items, facts, 1);
		await this.billDeliveries(m, items, 1);
		await this.projects.bill(m, items, 1);
		await this.projects.billLogs(m, children.timesheets as SalesInvoiceTimesheet[], 1);
		if (invoice.returnAgainstId) await this.applyReturn(m, invoice, items, 1);
		// Only what is not already on an order counts against the credit limit (the order counted it).
		if (!invoice.isReturn) {
			const fresh = items
				.filter((row) => !row.salesOrderItemId)
				.reduce((sum, row) => sum.plus(row.baseNetAmount), ZERO);
			if (fresh.gt(0)) {
				const share = fresh.div(invoice.baseNetTotal.isZero() ? 1 : invoice.baseNetTotal);
				await this.checkCreditLimit(m, customer, basePayableTotal(invoice).mul(share));
			}
		}

		// Stock: delivered from the warehouse at FIFO; a credit note brings it back at what the invoice delivered it.
		const stockRows = items.filter((row, n) => invoice.updateStock && facts[n].isStockItem);
		const returnCosts = new Map<string, Decimal>();
		for (const row of stockRows) {
			if (!invoice.isReturn) continue;
			const cost = row.returnAgainstItemId
				? (await m.findOneByOrFail(SalesInvoiceItem, { id: row.returnAgainstItemId })).incomingRate
				: await this.currentValuation(m, invoice.companyId, row.itemId, row.warehouseId!);
			if (!cost) {
				const item = await m.findOneByOrFail(Item, { id: row.itemId });
				throw invalid(`No valuation rate for item ${item.name}: it has no stock history to return it at`);
			}
			returnCosts.set(row.id, cost);
		}
		const entries = stockRows.length
			? await this.stock.post(
					{
						companyId: doc.companyId,
						voucherNo: doc.name,
						voucherType: "Sales Invoice",
						postingDate: invoice.postingDate,
						lines: stockRows.map((row) => ({
							itemId: row.itemId,
							warehouseId: row.warehouseId!,
							qty: row.stockQty.neg(),
							rate: returnCosts.get(row.id),
						})),
					},
					m,
				)
			: [];
		const stockValue = new Map(stockRows.map((row, k) => [row.id, entries[k].stockValueDifference]));
		for (const row of stockRows) {
			if (invoice.isReturn) continue;
			row.incomingRate = stockValue.get(row.id)!.neg().div(row.stockQty);
			await m.save(SalesInvoiceItem, row);
		}

		// The invoice's project goes on its GL rows (the project dimension).
		const lines = new GlLines(invoice.projectId);
		const against = invoice.returnAgainstId
			? (await m.findOneByOrFail(Document, { id: invoice.returnAgainstId })).name
			: doc.name;
		lines.add(invoice.debitToId, basePayableTotal(invoice), null, {
			customerId: customer.id,
			againstVoucherType: "Sales Invoice",
			againstVoucherNo: against,
		});
		for (const row of items) {
			// A sold asset leaves the books against what it sold for, instead of an income line.
			if (row.assetId) {
				if (invoice.isReturn)
					await this.assets.regain(m, company, row.assetId, row.baseNetAmount.neg(), lines);
				else await this.assets.sell(m, company, row.assetId, invoice.postingDate, row.baseNetAmount, lines);
				continue;
			}
			lines.add(row.incomeAccountId, row.baseNetAmount.neg(), row.costCenterId);
			const value = stockValue.get(row.id);
			// The stock value difference is negative for a delivery: Cost of Goods Sold up, inventory down.
			if (value) {
				lines.add(row.expenseAccountId, value.neg(), row.costCenterId);
				lines.add(company.defaultInventoryAccountId, value, null, {}, "default inventory account");
			}
		}
		for (const tax of children.taxes) lines.add(tax.accountHeadId, tax.baseTaxAmount.neg(), tax.costCenterId);
		if (!invoice.baseRoundingAdjustment.isZero() && !invoice.roundedTotal.isZero()) {
			lines.add(
				company.roundOffAccountId,
				invoice.baseRoundingAdjustment.neg(),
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
				voucherType: "Sales Invoice",
				postingDate: invoice.postingDate,
				currency: company.currency,
				lines: await lines.toGl(m, company),
			},
			m,
		);
		await this.refreshOutstanding(m, doc, invoice);
	}

	// The invoice's outstanding amount (and a credit or debit note's original's) from the party ledger.
	private async refreshOutstanding(m: EntityManager, doc: Document, invoice: SalesInvoice) {
		const refs = [{ type: doc.doctype, name: doc.name }];
		if (invoice.returnAgainstId) {
			const original = await m.findOneByOrFail(Document, { id: invoice.returnAgainstId });
			refs.push({ type: original.doctype, name: original.name });
		}
		await this.ledger.refresh(m, doc.companyId, refs);
	}

	// The item's current value per unit in the warehouse, for a credit note that is against no invoice.
	private async currentValuation(m: EntityManager, companyId: string, itemId: string, warehouseId: string) {
		const [row] = await m.query(
			`SELECT "qtyAfter"::text AS qty, "valueAfter"::text AS value FROM stock_ledger_entries
			 WHERE "companyId" = $1 AND "itemId" = $2 AND "warehouseId" = $3 ORDER BY id DESC LIMIT 1`,
			[companyId, itemId, warehouseId],
		);
		if (!row || new Decimal(row.qty).lte(0)) return null;
		return new Decimal(row.value).div(row.qty);
	}

	private async cancelInvoice(m: EntityManager, doc: Document) {
		const [creditNote] = await m.query(
			`SELECT d.name FROM sales_invoices r JOIN documents d ON d.id = r.id
			 WHERE r."returnAgainstId" = $1 AND d.docstatus = 1 LIMIT 1`,
			[doc.id],
		);
		if (creditNote) {
			throw invalid(
				`Cannot cancel Sales Invoice ${doc.name}: Credit Note ${creditNote.name} is submitted against it`,
			);
		}
		const { header, children } = await this.documents.rows(m, "Sales Invoice", doc.id, true);
		const invoice = header as SalesInvoice;
		const items = children.items as SalesInvoiceItem[];
		const { facts } = await this.documents.totalsOf(m, invoice, items, children.taxes);
		await this.applyToOrders(m, invoice, items, facts, -1);
		await this.billDeliveries(m, items, -1);
		await this.projects.bill(m, items, -1);
		await this.projects.billLogs(m, children.timesheets as SalesInvoiceTimesheet[], -1);
		if (invoice.returnAgainstId) await this.applyReturn(m, invoice, items, -1);
		await this.ledger.assertNotAllocated(m, doc.companyId, { type: doc.doctype, name: doc.name });
		await this.gl.reverse(doc.companyId, doc.name, m);
		await this.refreshOutstanding(m, doc, invoice);
		const sold = items.filter((row) => row.assetId);
		const saleDate =
			invoice.isReturn && sold.length
				? (await m.findOneByOrFail(SalesInvoice, { id: invoice.returnAgainstId! })).postingDate
				: null;
		for (const row of sold) {
			if (saleDate) await this.assets.resell(m, row.assetId!, saleDate);
			else await this.assets.unsell(m, row.assetId!);
		}
		if (invoice.updateStock) await this.stock.reverse(doc.companyId, doc.name, m);
	}

	// An invoice bills its order rows (and delivers them when it updates stock), never beyond what was ordered.
	private async applyToOrders(
		m: EntityManager,
		invoice: SalesInvoice,
		items: SalesInvoiceItem[],
		facts: { isStockItem: boolean }[],
		direction: 1 | -1,
	) {
		const orders = new Set<string>();
		for (const [index, row] of items.entries()) {
			if (!row.salesOrderItemId) continue;
			const ordered = await m.findOneOrFail(SalesOrderItem, {
				where: { id: row.salesOrderItemId },
				lock: { mode: "pessimistic_write" },
			});
			const order = await m.findOneByOrFail(SalesOrder, { id: ordered.parentId });
			const orderDoc = await m.findOneByOrFail(Document, { id: order.id });
			if (direction === 1) {
				if (orderDoc.docstatus !== 1) throw invalid(`Sales Order ${orderDoc.name} is not submitted`);
				if (order.onHold || order.closed) {
					throw invalid(`Sales Order ${orderDoc.name} is ${order.onHold ? "on hold" : "closed"}`);
				}
			}
			const item = await m.findOneByOrFail(Item, { id: row.itemId });
			ordered.billedAmount = ordered.billedAmount.plus(row.amount.mul(direction));
			if (direction === 1 && ordered.billedAmount.gt(ordered.amount)) {
				throw invalid(
					`Row ${index + 1}: this invoice is over the Sales Order ${orderDoc.name} by ${ordered.billedAmount.minus(ordered.amount).toFixed(2)} for item ${item.name}`,
				);
			}
			if (invoice.updateStock && facts[index].isStockItem) {
				ordered.deliveredQty = ordered.deliveredQty.plus(row.stockQty.mul(direction));
				if (direction === 1 && ordered.deliveredQty.gt(ordered.stockQty)) {
					throw invalid(
						`Row ${index + 1}: cannot deliver more than ordered on Sales Order ${orderDoc.name} for item ${item.name}`,
					);
				}
			}
			await m.save(SalesOrderItem, ordered);
			orders.add(order.id);
		}
		for (const id of orders) await this.documents.refreshOrderProgress(m, id);
	}

	// A credit note adds to its original rows' returned quantity (never past what was invoiced) and reduces the
	// original invoice's outstanding amount.
	private async applyReturn(
		m: EntityManager,
		invoice: SalesInvoice,
		items: SalesInvoiceItem[],
		direction: 1 | -1,
	) {
		const original = await m.findOneOrFail(SalesInvoice, {
			where: { id: invoice.returnAgainstId! },
			lock: { mode: "pessimistic_write" },
		});
		const originalDoc = await m.findOneByOrFail(Document, { id: original.id });
		if (direction === 1 && originalDoc.docstatus !== 1)
			throw invalid(`Sales Invoice ${originalDoc.name} is not submitted`);
		for (const [index, row] of items.entries()) {
			const source = await m.findOneOrFail(SalesInvoiceItem, {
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
			await m.save(SalesInvoiceItem, source);
		}
	}
}

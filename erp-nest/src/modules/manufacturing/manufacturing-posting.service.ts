import { planOperations } from "./capacity";
import { Injectable, NotFoundException } from "@nestjs/common";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In, Not } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { MaterialRequest, MaterialRequestItem, PurchaseOrderItem } from "../buying/entities/buying.entity";
import { Company } from "../company/entities/company.entity";
import { NamingSeriesService } from "../naming-series/naming-series.service";
import { AuditService } from "../platform/audit.service";
import { DocumentHandler } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { Item, Workstation } from "../setup/entities/masters.entity";
import { Row, today, ZERO } from "../transactions/document-tables";
import {
	Bom,
	JobCard,
	ProductionPlan,
	ProductionPlanItem,
	ProductionPlanMaterialItem,
	WorkOrder,
	WorkOrderItem,
	WorkOrderOperation,
} from "./entities/manufacturing.entity";
import {
	MANUFACTURING_TABLES,
	ManufacturingDocType,
	ManufacturingDocumentsService,
} from "./manufacturing-documents.service";

const invalid = (message: string) => new BusinessRuleException(message);

// A stock entry row, as the work order sees it.
export interface ManufacturingRow {
	itemId: string;
	// An alternative item's work order item.
	originalItemId?: string | null;
	transferQty: Decimal;
	// The row's value once posted.
	amount?: Decimal;
	sWarehouseId: string | null;
	tWarehouseId: string | null;
	isFinishedItem: boolean;
	isScrapItem: boolean;
}

// What submitting and cancelling a manufacturing document does, a work order's stop and resume, the documents a
// production plan makes, and what stock entries and purchase orders do to work orders and material requests.
@Injectable()
export class ManufacturingPostingService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly documents: ManufacturingDocumentsService,
		private readonly naming: NamingSeriesService,
		private readonly audit: AuditService,
	) {}

	handler(doctype: ManufacturingDocType): DocumentHandler {
		switch (doctype) {
			case "BOM":
				return { onSubmit: (m, doc) => this.submitBom(m, doc), onCancel: (m, doc) => this.cancelBom(m, doc) };
			case "Work Order":
				return {
					onSubmit: (m, doc) => this.submitWorkOrder(m, doc),
					onCancel: (m, doc) => this.cancelWorkOrder(m, doc),
				};
			case "Job Card":
				return {
					onSubmit: (m, doc) => this.jobCard(m, doc, 1),
					onCancel: (m, doc) => this.jobCard(m, doc, -1),
				};
			case "Production Plan":
				return {
					onSubmit: (m, doc) => this.documents.rows(m, doctype, doc.id).then(() => undefined),
					onCancel: (m, doc) => this.cancelPlan(m, doc),
				};
			case "Material Request":
				return {
					onSubmit: (m, doc) => this.documents.rows(m, doctype, doc.id).then(() => undefined),
					onCancel: (m, doc) =>
						this.refuse(
							m,
							`SELECT 'Purchase Order ' || d.name AS name FROM purchase_order_items r JOIN documents d ON d.id = r."parentId"
						 JOIN material_request_items i ON i.id = r."materialRequestItemId"
						 WHERE i."parentId" = $1 AND d.docstatus = 1
						 UNION ALL
						 SELECT 'Stock Entry ' || d.name FROM stock_entry_items r JOIN documents d ON d.id = r."parentId"
						 JOIN material_request_items i ON i.id = r."materialRequestItemId"
						 WHERE i."parentId" = $1 AND d.docstatus = 1
						 UNION ALL
						 SELECT 'Work Order ' || d.name FROM work_orders w JOIN documents d ON d.id = w.id
						 JOIN material_request_items i ON i.id = w."materialRequestItemId"
						 WHERE i."parentId" = $1 AND d.docstatus = 1 LIMIT 1`,
							doc,
							"",
						),
				};
		}
	}

	private async refuse(m: EntityManager, sql: string, doc: Document, what: string) {
		const [row] = await m.query(sql, [doc.id]);
		if (row)
			throw invalid(
				`Cannot cancel ${doc.doctype} ${doc.name}: ${what ? `${what} ` : ""}${row.name} is made against it`,
			);
	}

	// BOM

	// A default BOM is the item's only one; its sub-assembly BOMs must still be submitted and active.
	private async submitBom(m: EntityManager, doc: Document) {
		const { header, children } = await this.documents.rows(m, "BOM", doc.id, true);
		const bom = header as Bom;
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		for (const row of children.items) if (row.bomId) await this.documents.submittedBom(m, company, row.bomId);
		if (bom.isDefault) {
			await m.update(
				Bom,
				{ companyId: doc.companyId, itemId: bom.itemId, id: Not(bom.id) },
				{ isDefault: false },
			);
		}
	}

	private async cancelBom(m: EntityManager, doc: Document) {
		const [order] = await m.query(
			`SELECT d.name FROM work_orders w JOIN documents d ON d.id = w.id WHERE w."bomId" = $1 AND d.docstatus = 1 LIMIT 1`,
			[doc.id],
		);
		if (order) throw invalid(`Cannot cancel BOM ${doc.name}: Work Order ${order.name} uses it`);
		const [parent] = await m.query(
			`SELECT d.name FROM bom_items i JOIN documents d ON d.id = i."parentId" WHERE i."bomId" = $1 AND d.docstatus = 1 LIMIT 1`,
			[doc.id],
		);
		if (parent) throw invalid("Cannot deactivate or cancel BOM as it is linked with other BOMs");
		await m.update(Bom, { id: doc.id }, { isDefault: false });
	}

	// Work Order

	// Submitting needs both warehouses and a live BOM, and makes a draft job card for each operation.
	private async submitWorkOrder(m: EntityManager, doc: Document) {
		const { header, children } = await this.documents.rows(m, "Work Order", doc.id, true);
		const order = header as WorkOrder;
		if (!order.wipWarehouseId) throw invalid("Work-in-Progress Warehouse is required before Submit");
		if (!order.fgWarehouseId) throw invalid("Target Warehouse is required before Submit");
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		await this.documents.submittedBom(m, company, order.bomId);
		// Capacity planning: each operation gets its slot on its workstation; its job card takes the times.
		const operations = children.operations as WorkOrderOperation[];
		await planOperations(m, order.id, operations, order.plannedStartDate);
		await m.save(WorkOrderOperation, operations);
		await this.orderRequestRow(m, order.materialRequestItemId, order.qty, 1);
		for (const operation of operations) {
			const card = await this.newDocument(m, doc.companyId, "Job Card");
			await m.insert(JobCard, {
				id: card.id,
				companyId: doc.companyId,
				workOrderId: order.id,
				workOrderOperationId: operation.id,
				operationId: operation.operationId,
				workstationId: operation.workstationId,
				forQuantity: order.qty,
				totalCompletedQty: ZERO,
				totalTimeInMins: ZERO,
				expectedStartTime: operation.plannedStartTime,
				expectedEndTime: operation.plannedEndTime,
			});
		}
	}

	private async cancelWorkOrder(m: EntityManager, doc: Document) {
		const order = await m.findOneByOrFail(WorkOrder, { id: doc.id });
		if (order.stopped) throw invalid("Stopped Work Order cannot be cancelled, Unstop it first to cancel");
		if (order.closed) throw invalid("Closed Work Order cannot be cancelled");
		const [entry] = await m.query(
			`SELECT d.name FROM stock_entries s JOIN documents d ON d.id = s.id WHERE s."workOrderId" = $1 AND d.docstatus = 1 LIMIT 1`,
			[doc.id],
		);
		if (entry) throw invalid(`Cannot cancel because submitted Stock Entry ${entry.name} exists`);
		await this.refuse(
			m,
			`SELECT d.name FROM job_cards c JOIN documents d ON d.id = c.id WHERE c."workOrderId" = $1 AND d.docstatus = 1 LIMIT 1`,
			doc,
			"Job Card",
		);
		await this.orderRequestRow(m, order.materialRequestItemId, order.qty, -1);
		await m.update(
			WorkOrderOperation,
			{ parentId: order.id },
			{ plannedStartTime: null, plannedEndTime: null },
		);
		const drafts = await m.find(JobCard, { where: { workOrderId: doc.id } });
		if (drafts.length) await m.update(Document, { id: In(drafts.map((card) => card.id)) }, { docstatus: 2 });
	}

	// Stop or resume a submitted work order.
	setStopped(companyId: string, name: string, stopped: boolean, actorId: string) {
		return this.dataSource.transaction(async (m) => {
			const doc = await this.documents.findWorkOrder(m, companyId, name);
			if (doc.docstatus !== 1) throw invalid("Only a submitted Work Order can be stopped or resumed");
			const order = await m.findOneOrFail(WorkOrder, {
				where: { id: doc.id },
				lock: { mode: "pessimistic_write" },
			});
			if (stopped && order.producedQty.gte(order.qty))
				throw invalid(`Work Order ${name} is already Completed`);
			if (!stopped && !order.stopped) throw invalid(`Work Order ${name} is not stopped`);
			if (order.closed) throw invalid(`Work Order ${name} is closed`);
			order.stopped = stopped;
			await m.save(WorkOrder, order);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: stopped ? "stop" : "resume",
				entityType: "Work Order",
				entityId: name,
			});
		});
	}

	// Closing a submitted work order that is not complete: no more stock entries or job cards (ERPNext's Close).
	close(companyId: string, name: string, actorId: string) {
		return this.dataSource.transaction(async (m) => {
			const doc = await this.documents.findWorkOrder(m, companyId, name);
			if (doc.docstatus !== 1) throw invalid("Only a submitted Work Order can be closed");
			const order = await m.findOneOrFail(WorkOrder, {
				where: { id: doc.id },
				lock: { mode: "pessimistic_write" },
			});
			if (order.closed) throw invalid(`Work Order ${name} is already closed`);
			if (order.producedQty.gte(order.qty)) throw invalid(`Work Order ${name} is already Completed`);
			order.closed = true;
			order.stopped = false;
			await m.save(WorkOrder, order);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "close",
				entityType: "Work Order",
				entityId: name,
			});
		});
	}

	// A material request row's ordered quantity, from the work orders and stock entries made for it (never past what
	// was requested).
	async orderRequestRow(m: EntityManager, rowId: string | null | undefined, qty: Decimal, direction: 1 | -1) {
		if (!rowId) return;
		const row = await m.findOneOrFail(MaterialRequestItem, {
			where: { id: rowId },
			lock: { mode: "pessimistic_write" },
		});
		const requestDoc = await m.findOneByOrFail(Document, { id: row.parentId });
		if (direction === 1 && requestDoc.docstatus !== 1)
			throw invalid(`Material Request ${requestDoc.name} is not submitted`);
		row.orderedQty = row.orderedQty.plus(qty.mul(direction));
		if (direction === 1 && row.orderedQty.gt(row.stockQty)) {
			throw invalid(`Material Request ${requestDoc.name} does not have that much left to order`);
		}
		await m.save(MaterialRequestItem, Object.assign(row, { orderedQty: Decimal.max(row.orderedQty, 0) }));
		await this.documents.refreshRequest(m, row.parentId);
	}

	// What a submitted work order's stock entry does to it: a transfer adds to what is transferred, a manufacture to
	// what is produced and consumed (never beyond what was ordered). Cancelling takes it back.
	async applyStockEntry(
		m: EntityManager,
		workOrderId: string,
		purpose: string,
		fgCompletedQty: Decimal,
		rows: ManufacturingRow[],
		direction: 1 | -1,
		// A manufacture's share of material consumed by separate entries.
		consumedShare: Decimal = ZERO,
	) {
		const order = await m.findOneOrFail(WorkOrder, {
			where: { id: workOrderId },
			lock: { mode: "pessimistic_write" },
		});
		const doc = await m.findOneByOrFail(Document, { id: order.id });
		if (direction === 1) {
			if (doc.docstatus !== 1) throw invalid(`Work Order ${doc.name} is not submitted`);
			if (order.stopped) throw invalid(`Transaction not allowed against stopped Work Order ${doc.name}`);
			if (order.closed) throw invalid(`Transaction not allowed against closed Work Order ${doc.name}`);
		}
		const items = await m.find(WorkOrderItem, { where: { parentId: order.id } });
		const byItem = new Map(items.map((row) => [row.itemId, row]));
		const itemOf = (row: ManufacturingRow) => byItem.get(row.originalItemId ?? row.itemId);
		if (purpose === "Material Consumption for Manufacture") {
			for (const row of rows) {
				const item = itemOf(row);
				if (!item) continue;
				item.consumedQty = item.consumedQty.plus(row.transferQty.mul(direction));
				if (direction === 1 && item.consumedQty.gt(item.transferredQty)) {
					const name = (await m.findOneByOrFail(Item, { id: item.itemId })).name;
					throw invalid(`Cannot consume more ${name} than was transferred to Work Order ${doc.name}`);
				}
				order.consumedMaterialCost = order.consumedMaterialCost.plus((row.amount ?? ZERO).mul(direction));
			}
			await m.save(WorkOrderItem, items);
			await m.save(WorkOrder, order);
			return;
		}
		const amount = fgCompletedQty.mul(direction);
		if (purpose === "Material Transfer for Manufacture") {
			order.materialTransferredForManufacturing = order.materialTransferredForManufacturing.plus(amount);
			for (const row of rows) {
				const item = itemOf(row);
				if (item) item.transferredQty = item.transferredQty.plus(row.transferQty.mul(direction));
			}
		} else {
			order.producedQty = order.producedQty.plus(amount);
			if (direction === 1 && order.producedQty.gt(order.qty)) {
				throw invalid(
					`Cannot produce more Item ${(await m.findOneByOrFail(Item, { id: order.productionItemId })).name} than the Work Order quantity ${order.qty.toString()}`,
				);
			}
			for (const row of rows) {
				if (row.isFinishedItem || row.isScrapItem) continue;
				const item = itemOf(row);
				if (item) item.consumedQty = item.consumedQty.plus(row.transferQty.mul(direction));
			}
			order.capitalizedMaterialCost = order.capitalizedMaterialCost.plus(consumedShare.mul(direction));
		}
		await m.save(WorkOrderItem, items);
		await m.save(WorkOrder, order);
	}

	// Job Card

	// Submitting needs the completed quantity to equal the quantity to manufacture; it adds the quantity and the time
	// to the work order's operation. Cancelling takes them off.
	private async jobCard(m: EntityManager, doc: Document, direction: 1 | -1) {
		const card = (await this.documents.rows(m, "Job Card", doc.id, true)).header as JobCard;
		if (direction === 1 && !card.totalCompletedQty.eq(card.forQuantity)) {
			throw invalid(
				`Total Completed Qty (${card.totalCompletedQty.toString()}) must be equal to the Qty to Manufacture (${card.forQuantity.toString()}).`,
			);
		}
		const orderDoc = await m.findOneByOrFail(Document, { id: card.workOrderId });
		const order = await m.findOneByOrFail(WorkOrder, { id: card.workOrderId });
		if (direction === 1 && (orderDoc.docstatus !== 1 || order.stopped || order.closed)) {
			throw invalid(`Work Order ${orderDoc.name} is not open for job cards`);
		}
		const operation = await m.findOneOrFail(WorkOrderOperation, {
			where: { id: card.workOrderOperationId },
			lock: { mode: "pessimistic_write" },
		});
		operation.completedQty = operation.completedQty.plus(card.totalCompletedQty.mul(direction));
		operation.actualTimeInMins = operation.actualTimeInMins.plus(card.totalTimeInMins.mul(direction));
		// The job card's time at the workstation's hour rate.
		const workstation = await m.findOneByOrFail(Workstation, { id: card.workstationId });
		operation.actualOperatingCost = operation.actualOperatingCost.plus(
			card.totalTimeInMins.div(60).mul(workstation.hourRate).toDecimalPlaces(2).mul(direction),
		);
		if (direction === 1 && operation.completedQty.gt(order.qty)) {
			throw invalid(
				`Operation of Work Order ${orderDoc.name} cannot be completed beyond ${order.qty.toString()}`,
			);
		}
		await m.save(WorkOrderOperation, operation);
	}

	// Production Plan

	private async cancelPlan(m: EntityManager, doc: Document) {
		await this.refuse(
			m,
			`SELECT d.name FROM work_orders w JOIN documents d ON d.id = w.id
			 JOIN production_plan_items p ON p.id = w."productionPlanItemId" WHERE p."parentId" = $1 AND d.docstatus <> 2 LIMIT 1`,
			doc,
			"Work Order",
		);
		await this.refuse(
			m,
			`SELECT d.name FROM material_requests r JOIN documents d ON d.id = r.id
			 WHERE r."productionPlanId" = $1 AND d.docstatus <> 2 LIMIT 1`,
			doc,
			"Material Request",
		);
	}

	// Draft work orders for what each plan row has not yet on one (finished goods into the row's warehouse).
	makeWorkOrders(companyId: string, name: string, actorId: string) {
		return this.dataSource.transaction(async (m) => {
			const { doc, children } = await this.lockPlan(m, companyId, name);
			const made: string[] = [];
			for (const row of children.items as ProductionPlanItem[]) {
				const [{ qty }] = await m.query(
					`SELECT COALESCE(SUM(w.qty), 0)::text AS qty FROM work_orders w JOIN documents d ON d.id = w.id
					 WHERE w."productionPlanItemId" = $1 AND d.docstatus <> 2`,
					[row.id],
				);
				const left = row.plannedQty.minus(qty);
				if (!left.gt(0)) continue;
				const order = await this.newDocument(m, companyId, "Work Order", actorId, {
					productionItemId: row.itemId,
					bomId: row.bomId,
					qty: left.toString(),
					fgWarehouseId: row.warehouseId,
					plannedStartDate: row.plannedStartDate ?? today(),
					salesOrderItemId: row.salesOrderItemId,
					productionPlanItemId: row.id,
				});
				made.push(order.name);
			}
			if (!made.length)
				throw invalid(`Work Orders are already made for every item of Production Plan ${doc.name}`);
			return { workOrders: made };
		});
	}

	// A draft purchase material request for the plan's raw material shortages.
	makeMaterialRequest(companyId: string, name: string, actorId: string) {
		return this.dataSource.transaction(async (m) => {
			const { doc, header, children } = await this.lockPlan(m, companyId, name);
			const [existing] = await m.query(
				`SELECT d.name FROM material_requests r JOIN documents d ON d.id = r.id
				 WHERE r."productionPlanId" = $1 AND d.docstatus <> 2 LIMIT 1`,
				[doc.id],
			);
			if (existing) throw invalid(`Material Request ${existing.name} is already made for this plan`);
			const short = (children.materialItems as ProductionPlanMaterialItem[]).filter((row) =>
				row.quantity.gt(0),
			);
			if (!short.length) throw invalid(`Production Plan ${doc.name} has no raw material to request`);
			const request = await this.newDocument(m, companyId, "Material Request", actorId, {
				materialRequestType: "Purchase",
				transactionDate: today(),
				setWarehouseId: (header as ProductionPlan).forWarehouseId,
				items: short.map((row) => ({
					itemId: row.itemId,
					qty: row.quantity.toString(),
					warehouseId: row.warehouseId,
				})),
			});
			await m.update(MaterialRequest, { id: request.id }, { productionPlanId: doc.id });
			return { materialRequest: request.name };
		});
	}

	private async lockPlan(m: EntityManager, companyId: string, name: string) {
		const doc = await m.findOne(Document, {
			where: { companyId, doctype: "Production Plan", name },
			lock: { mode: "pessimistic_write" },
		});
		if (!doc) throw new NotFoundException(`Production Plan ${name} not found`);
		if (doc.docstatus !== 1) throw invalid(`Production Plan ${name} is not submitted`);
		return { doc, ...(await this.documents.rows(m, "Production Plan", doc.id)) };
	}

	// A new draft in the caller's transaction, saved from a body when one is given.
	private async newDocument(
		m: EntityManager,
		companyId: string,
		doctype: ManufacturingDocType,
		actorId?: string,
		body?: Row,
	) {
		const year = new Date().getUTCFullYear();
		const name = await this.naming.next(m, companyId, `${MANUFACTURING_TABLES[doctype].series}-${year}`);
		const doc = await m.save(Document, m.create(Document, { companyId, doctype, name }));
		if (body) await this.documents.save(m, doctype, doc, body);
		await this.audit.record(m, { companyId, actorId, action: "create", entityType: doctype, entityId: name });
		return doc;
	}

	// Material Request

	// Purchase order rows order their material request rows (never beyond what was requested); cancelling gives it
	// back.
	async orderRequests(m: EntityManager, rows: PurchaseOrderItem[], direction: 1 | -1) {
		const requests = new Set<string>();
		for (const [index, row] of rows.entries()) {
			if (!row.materialRequestItemId) continue;
			const requested = await m.findOneOrFail(MaterialRequestItem, {
				where: { id: row.materialRequestItemId },
				lock: { mode: "pessimistic_write" },
			});
			requested.orderedQty = requested.orderedQty.plus(row.stockQty.mul(direction));
			if (direction === 1 && requested.orderedQty.gt(requested.stockQty)) {
				const requestDoc = await m.findOneByOrFail(Document, { id: requested.parentId });
				throw invalid(
					`Row ${index + 1}: cannot order more than requested on Material Request ${requestDoc.name}`,
				);
			}
			await m.save(MaterialRequestItem, requested);
			requests.add(requested.parentId);
		}
		for (const id of requests) await this.documents.refreshRequest(m, id);
	}
}

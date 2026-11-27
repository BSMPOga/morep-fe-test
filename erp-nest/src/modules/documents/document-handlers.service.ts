import {
	MANUFACTURING_EXTENDED_TABLES,
	ManufacturingExtendedService,
} from "../manufacturing/manufacturing-extended.service";
import { BANK_TRANSACTION_TABLES, BankingService } from "../accounts/banking.service";
import { Injectable } from "@nestjs/common";
import {
	ACCOUNTS_DOCTYPES,
	type AccountsDoctype,
	ASSET_DOCTYPES,
	ASSET_MAPPINGS,
	type AssetDoctype,
	BUYING_DOCTYPES,
	BUYING_MAPPINGS,
	documentPayloadSchemas,
	SELLING_DOCTYPES,
	SELLING_MAPPINGS,
	STOCK_MAPPINGS,
	MANUFACTURING_MAPPINGS,
	PROJECT_MAPPINGS,
	ACCOUNTS_MAPPINGS,
	STOCK_OPERATIONS_DOCTYPES,
	STOCK_OPERATIONS_MAPPINGS,
	type StockOperationsDoctype,
	BANKING_MAPPINGS,
	MANUFACTURING_EXTENDED_DOCTYPES,
	type ManufacturingExtendedDoctype,
	type Action,
	type Resource,
} from "../../shared";
import { EntityManager } from "typeorm";
import { ACCOUNTS_TABLES, AccountsDocumentsService } from "../accounts/accounts-documents.service";
import { AccountsPostingService } from "../accounts/accounts-posting.service";
import { ASSET_TABLES, AssetsDocumentsService } from "../assets/assets-documents.service";
import { AssetsPostingService } from "../assets/assets-posting.service";
import { BUYING_TABLES, BuyingDocType, BuyingDocumentsService } from "../buying/buying-documents.service";
import { BuyingPostingService } from "../buying/buying-posting.service";
import { BUYING_MODULE } from "../buying/buying.controller";

import { DocumentHandler, DocumentStore } from "../platform/document-lifecycle.service";
import {
	SELLING_TABLES,
	SellingDocType,
	SellingDocumentsService,
} from "../selling/selling-documents.service";
import { SellingPostingService } from "../selling/selling-posting.service";
import { Document } from "../platform/entities/document.entity";
import { STOCK_TABLES, StockDocType, StockDocumentsService } from "../stock/stock-documents.service";
import { StockPostingService } from "../stock/stock-posting.service";
import {
	MANUFACTURING_TABLES,
	ManufacturingDocType,
	ManufacturingDocumentsService,
} from "../manufacturing/manufacturing-documents.service";
import { ManufacturingPostingService } from "../manufacturing/manufacturing-posting.service";
import { ProjectsService, TIMESHEET_TABLES } from "../projects/projects.service";
import { EXPENSE_CLAIM_TABLES, ProjectHrService, SALARY_SLIP_TABLES } from "../projects/project-hr.service";
import { LANDED_COST_TABLES, LandedCostService } from "../stock-operations/landed-cost.service";
import { PACKING_SLIP_TABLES, PackingService, SHIPMENT_TABLES } from "../stock-operations/packing.service";
import { PICK_LIST_TABLES, PickListService } from "../stock-operations/pick-list.service";
import { QUALITY_TABLES, QualityService } from "../stock-operations/quality.service";

// What the generic document routes need to know about a doctype.
export interface DoctypeSpec {
	module: Resource;
	handler: DocumentHandler;
	// Typed tables for the body; without one the body is the document's `payload`.
	store?: DocumentStore;
	// The naming series prefix, such as "PUR-ORD".
	series?: string;
	// Runs after a submit has committed (mails).
	afterSubmit?(doc: Document): Promise<void>;
	// List rows with their status and summary fields.
	summaries?(docs: Document[]): Promise<Record<string, unknown>[]>;
	// Actions beyond the lifecycle (approve, hold, close, ...), by URL name, each with the permission it needs.
	actions?: Record<string, DoctypeAction>;
	// New drafts of this doctype made from a submitted document of another: source doctype -> body.
	makeFrom?: Record<string, MakeFrom>;
}

export interface DoctypeAction {
	resource: Resource;
	action: Action;
	run(companyId: string, name: string, actorId: string, body: Record<string, unknown>): Promise<unknown>;
}

// Options a mapping takes from the request (the supplier of an RFQ, the purchase invoice row of an asset, a work
// order's stock entry purpose and quantity).
export interface MakeFromOptions {
	supplierId?: string;
	purchaseInvoiceItemId?: string;
	locationId?: string;
	purpose?: string;
	qty?: string;
	// A sales invoice from a timesheet: the service item and the customer.
	itemId?: string;
	customerId?: string;
	// A stock entry from a pick list: the warehouse the picked stock goes to.
	warehouseId?: string;
	// A journal entry from a bank transaction: the account on the other side.
	accountId?: string;
	// A stock entry from a transfer request: the warehouse the stock leaves.
	fromWarehouseId?: string;
}
export type MakeFrom = (
	m: EntityManager,
	source: Document,
	options: MakeFromOptions,
) => Promise<{ body: Record<string, unknown>; series?: string }>;

// Order approval, hold and close, the same for purchase and sales orders.
interface OrderActions {
	requestApproval(companyId: string, name: string, actorId: string): Promise<unknown>;
	approve(companyId: string, name: string, actorId: string): Promise<unknown>;
	reject(companyId: string, name: string, actorId: string): Promise<unknown>;
	setOrderFlag(
		companyId: string,
		name: string,
		flag: "onHold" | "closed",
		value: boolean,
		actorId: string,
	): Promise<unknown>;
}

const orderActions = (service: OrderActions, resource: Resource): Record<string, DoctypeAction> => {
	const flag = (field: "onHold" | "closed", value: boolean): DoctypeAction => ({
		resource,
		action: "write",
		run: (companyId, name, actorId) => service.setOrderFlag(companyId, name, field, value, actorId),
	});
	return {
		"request-approval": { resource, action: "write", run: (c, n, a) => service.requestApproval(c, n, a) },
		approve: { resource, action: "approve", run: (c, n, a) => service.approve(c, n, a) },
		reject: { resource, action: "approve", run: (c, n, a) => service.reject(c, n, a) },
		hold: flag("onHold", true),
		resume: flag("onHold", false),
		close: flag("closed", true),
		reopen: flag("closed", false),
	};
};

// Permissions follow ERPNext: invoices belong to Accounts, the rest to Buying or Selling.
const SELLING_MODULE: Record<SellingDocType, Resource> = {
	Quotation: "selling",
	"Sales Order": "selling",
	"Sales Invoice": "accounts",
	"Delivery Note": "stock",
};

// Every mapping into a doctype, from any module's list.
const MAPPINGS: readonly { target: string; source: string }[] = [
	...BUYING_MAPPINGS,
	...SELLING_MAPPINGS,
	...STOCK_MAPPINGS,
	...MANUFACTURING_MAPPINGS,
	...PROJECT_MAPPINGS,
	...ACCOUNTS_MAPPINGS,
	...STOCK_OPERATIONS_MAPPINGS,
	...BANKING_MAPPINGS,
];
const sourcesOf = (target: string) =>
	MAPPINGS.filter((row) => row.target === target).map((row) => row.source);

// Posting rules per doctype. A business module adds its doctypes here: the payload schema, and what submit and
// cancel post. Only the posting code knows the ledgers, so the lifecycle stays generic.
@Injectable()
export class DocumentHandlersService {
	constructor(
		private readonly accounts: AccountsDocumentsService,
		private readonly accountsPosting: AccountsPostingService,
		private readonly buying: BuyingDocumentsService,
		private readonly buyingPosting: BuyingPostingService,
		private readonly selling: SellingDocumentsService,
		private readonly sellingPosting: SellingPostingService,
		private readonly assets: AssetsDocumentsService,
		private readonly assetsPosting: AssetsPostingService,
		private readonly stockDocuments: StockDocumentsService,
		private readonly stockPosting: StockPostingService,
		private readonly manufacturing: ManufacturingDocumentsService,
		private readonly manufacturingPosting: ManufacturingPostingService,
		private readonly projects: ProjectsService,
		private readonly quality: QualityService,
		private readonly landed: LandedCostService,
		private readonly pickLists: PickListService,
		private readonly packing: PackingService,
		private readonly banking: BankingService,
		private readonly projectHr: ProjectHrService,
		private readonly extended: ManufacturingExtendedService,
	) {}

	spec(doctype: string): DoctypeSpec | undefined {
		if ((MANUFACTURING_EXTENDED_DOCTYPES as readonly string[]).includes(doctype)) {
			const extendedDoctype = doctype as ManufacturingExtendedDoctype;
			return {
				module: "manufacturing",
				handler: this.extended.handler(extendedDoctype),
				store: this.extended.store(extendedDoctype),
				series: MANUFACTURING_EXTENDED_TABLES[extendedDoctype].series,
				summaries: (docs) => this.extended.summaries(extendedDoctype, docs),
				makeFrom:
					extendedDoctype === "Subcontracting Receipt"
						? { "Subcontracting Order": (m, source) => this.extended.receiptFromOrder(m, source) }
						: undefined,
			};
		}
		if (doctype === "Bank Transaction") {
			const write = (run: DoctypeAction["run"]): DoctypeAction => ({
				resource: "accounts",
				action: "write",
				run,
			});
			return {
				module: "accounts",
				handler: this.banking.handler(),
				store: this.banking.store(),
				series: BANK_TRANSACTION_TABLES.series,
				summaries: (docs) => this.banking.summaries(docs),
				actions: {
					reconcile: write((c, n, a, body) => this.banking.reconcile(c, n, a, body)),
					unreconcile: write((c, n, a, body) => this.banking.unreconcile(c, n, a, body)),
				},
			};
		}
		if ((STOCK_OPERATIONS_DOCTYPES as readonly string[]).includes(doctype)) {
			return this.stockOperations(doctype as StockOperationsDoctype);
		}
		if ((ACCOUNTS_DOCTYPES as readonly string[]).includes(doctype)) {
			const accountsDoctype = doctype as AccountsDoctype;
			return {
				module: "accounts",
				handler: this.accountsPosting.handler(accountsDoctype),
				store: this.accounts.store(accountsDoctype),
				series: ACCOUNTS_TABLES[accountsDoctype].series,
				summaries: (docs) => this.accounts.summaries(accountsDoctype, docs),
				makeFrom: Object.fromEntries(
					sourcesOf(accountsDoctype).map((from): [string, MakeFrom] => [
						from,
						from === "Bank Transaction"
							? (m, source, options) =>
									this.banking.voucherFrom(
										m,
										source,
										accountsDoctype as "Payment Entry" | "Journal Entry",
										options,
									)
							: (m, source) => this.accounts.paymentFromInvoice(m, source),
					]),
				),
			};
		}
		if ((ASSET_DOCTYPES as readonly string[]).includes(doctype)) {
			const assetDoctype = doctype as AssetDoctype;
			const submit = (run: DoctypeAction["run"]): DoctypeAction => ({
				resource: "assets",
				action: "submit",
				run,
			});
			return {
				module: "assets",
				handler: this.assetsPosting.handler(assetDoctype),
				store: this.assets.store(assetDoctype),
				series: ASSET_TABLES[assetDoctype].series,
				summaries: (docs) => this.assets.summaries(assetDoctype, docs),
				actions:
					assetDoctype === "Asset"
						? {
								depreciate: submit((c, n, a) => this.assetsPosting.depreciate(c, n, a)),
								scrap: submit((c, n, a, body) => this.assetsPosting.scrap(c, n, a, body)),
								restore: submit((c, n, a) => this.assetsPosting.restore(c, n, a)),
							}
						: undefined,
				makeFrom: Object.fromEntries(
					ASSET_MAPPINGS.filter((row) => row.target === assetDoctype).map((row) => [
						row.source,
						(m, source, options) => this.assets.fromPurchase(m, source, options),
					]),
				),
			};
		}
		if (doctype === "Stock Entry" || doctype === "Stock Reconciliation") {
			const stockDoctype = doctype as StockDocType;
			return {
				module: "stock",
				handler: this.stockPosting.handler(stockDoctype),
				store: this.stockDocuments.store(stockDoctype),
				series: STOCK_TABLES[stockDoctype].series,
				summaries: (docs) => this.stockDocuments.summaries(stockDoctype, docs),
				makeFrom:
					stockDoctype === "Stock Entry"
						? {
								"Work Order": (m, source, options) =>
									this.manufacturing.stockEntryFromWorkOrder(m, source, options),
								"Pick List": (m, source, options) =>
									this.pickLists.stockEntryFrom(m, source, options.warehouseId),
								"Material Request": (m, source, options) =>
									this.extended.stockEntryFromRequest(m, source, options.fromWarehouseId),
								"Subcontracting Order": (m, source) => this.extended.sendFromOrder(m, source),
							}
						: undefined,
			};
		}
		if (doctype === "Expense Claim") {
			return {
				module: "projects",
				handler: this.projectHr.claimHandler(),
				store: this.projectHr.claimStore(),
				series: EXPENSE_CLAIM_TABLES.series,
				summaries: (docs) => this.projectHr.claimSummaries(docs),
				actions: {
					pay: {
						resource: "accounts",
						action: "submit",
						run: (c, n, a, body) => this.projectHr.payClaim(c, n, a, body),
					},
				},
			};
		}
		if (doctype === "Salary Slip") {
			return {
				module: "projects",
				handler: this.projectHr.slipHandler(),
				store: this.projectHr.slipStore(),
				series: SALARY_SLIP_TABLES.series,
				summaries: (docs) => this.projectHr.slipSummaries(docs),
			};
		}
		if (doctype === "Timesheet") {
			return {
				module: "projects",
				handler: this.projects.handler(),
				store: this.projects.store(),
				series: TIMESHEET_TABLES.series,
				summaries: (docs) => this.projects.summaries(docs),
			};
		}
		if (["BOM", "Work Order", "Job Card", "Production Plan", "Material Request"].includes(doctype)) {
			const manufacturingDoctype = doctype as ManufacturingDocType;
			const act = (action: Action, run: DoctypeAction["run"]): DoctypeAction => ({
				resource: "manufacturing",
				action,
				run,
			});
			return {
				module: manufacturingDoctype === "Material Request" ? "stock" : "manufacturing",
				handler: this.manufacturingPosting.handler(manufacturingDoctype),
				store: this.manufacturing.store(manufacturingDoctype),
				series: MANUFACTURING_TABLES[manufacturingDoctype].series,
				summaries: (docs) => this.manufacturing.summaries(manufacturingDoctype, docs),
				actions:
					manufacturingDoctype === "Work Order"
						? {
								stop: act("write", (c, n, a) => this.manufacturingPosting.setStopped(c, n, true, a)),
								close: act("write", (c, n, a) => this.manufacturingPosting.close(c, n, a)),
								resume: act("write", (c, n, a) => this.manufacturingPosting.setStopped(c, n, false, a)),
							}
						: manufacturingDoctype === "Production Plan"
							? {
									"make-work-orders": act("create", (c, n, a) =>
										this.manufacturingPosting.makeWorkOrders(c, n, a),
									),
									"make-material-request": act("create", (c, n, a) =>
										this.manufacturingPosting.makeMaterialRequest(c, n, a),
									),
								}
							: undefined,
				makeFrom:
					manufacturingDoctype === "Production Plan"
						? {
								"Sales Order": (m, source) => this.manufacturing.planFromSalesOrder(m, source),
								"Master Production Schedule": (m, source) => this.extended.planFromSchedule(m, source),
							}
						: manufacturingDoctype === "Work Order"
							? { "Material Request": (m, source) => this.extended.workOrderFromRequest(m, source) }
							: undefined,
			};
		}
		if ((BUYING_DOCTYPES as readonly string[]).includes(doctype) || doctype === "Purchase Receipt") {
			const buyingDoctype = doctype as BuyingDocType;
			return {
				module: buyingDoctype === "Purchase Receipt" ? "stock" : BUYING_MODULE[buyingDoctype],
				handler: this.buyingPosting.handler(buyingDoctype),
				store: this.buying.store(buyingDoctype),
				series: BUYING_TABLES[buyingDoctype].series,
				afterSubmit: (doc) => this.buyingPosting.afterSubmit(buyingDoctype, doc),
				summaries: (docs) => this.buying.summaries(buyingDoctype, docs),
				actions: buyingDoctype === "Purchase Order" ? orderActions(this.buyingPosting, "buying") : undefined,
				makeFrom: Object.fromEntries(
					sourcesOf(buyingDoctype).map((from): [string, MakeFrom] => [
						from,
						from === "Blanket Order"
							? (m, source, options) =>
									this.extended.orderFromBlanket(m, source, "Purchase Order", options.warehouseId)
							: (m, source, options) =>
									this.buying.mapped(m, buyingDoctype, from as BuyingDocType, source, options),
					]),
				),
			};
		}
		if ((SELLING_DOCTYPES as readonly string[]).includes(doctype) || doctype === "Delivery Note") {
			const sellingDoctype = doctype as SellingDocType;
			return {
				module: SELLING_MODULE[sellingDoctype],
				handler: this.sellingPosting.handler(sellingDoctype),
				store: this.selling.store(sellingDoctype),
				series: SELLING_TABLES[sellingDoctype].series,
				summaries: (docs) => this.selling.summaries(sellingDoctype, docs),
				actions: sellingDoctype === "Sales Order" ? orderActions(this.sellingPosting, "selling") : undefined,
				makeFrom: Object.fromEntries(
					sourcesOf(sellingDoctype).map((from): [string, MakeFrom] => [
						from,
						from === "Timesheet"
							? (m, source, options) => this.projects.invoiceFromTimesheet(m, source, options)
							: from === "Blanket Order"
								? (m, source, options) =>
										this.extended.orderFromBlanket(m, source, "Sales Order", options.warehouseId)
								: from === "Pick List"
									? (m, source) =>
											this.pickLists.deliveryNoteFrom(m, source, (order) =>
												this.selling.mapped(m, "Delivery Note", "Sales Order", order),
											)
									: (m, source) => this.selling.mapped(m, sellingDoctype, from as SellingDocType, source),
					]),
				),
			};
		}
		return undefined;
	}

	// Quality inspections, landed cost vouchers, pick lists, packing slips and shipments (resource stock).
	private stockOperations(doctype: StockOperationsDoctype): DoctypeSpec {
		const write = (run: DoctypeAction["run"]): DoctypeAction => ({ resource: "stock", action: "write", run });
		switch (doctype) {
			case "Quality Inspection":
				return {
					module: "stock",
					handler: this.quality.handler(),
					store: this.quality.store(),
					series: QUALITY_TABLES.series,
					summaries: (docs) => this.quality.summaries(docs),
				};
			case "Landed Cost Voucher":
				return {
					module: "stock",
					handler: this.landed.handler(),
					store: this.landed.store(),
					series: LANDED_COST_TABLES.series,
					summaries: (docs) => this.landed.summaries(docs),
					makeFrom: Object.fromEntries(
						sourcesOf(doctype).map((from): [string, MakeFrom] => [
							from,
							(m, source) => this.landed.fromReceipt(m, source),
						]),
					),
				};
			case "Pick List":
				return {
					module: "stock",
					handler: this.pickLists.handler(),
					store: this.pickLists.store(),
					series: PICK_LIST_TABLES.series,
					summaries: (docs) => this.pickLists.summaries(docs),
					makeFrom: { "Sales Order": (m, source) => this.pickLists.fromSalesOrder(m, source) },
				};
			case "Packing Slip":
				return {
					module: "stock",
					handler: this.packing.packingHandler(),
					store: this.packing.packingStore(),
					series: PACKING_SLIP_TABLES.series,
					summaries: (docs) => this.packing.packingSummaries(docs),
				};
			case "Shipment":
				return {
					module: "stock",
					handler: this.packing.shipmentHandler(),
					store: this.packing.shipmentStore(),
					series: SHIPMENT_TABLES.series,
					summaries: (docs) => this.packing.shipmentSummaries(docs),
					actions: {
						book: write((c, n, a, body) => this.packing.book(c, n, a, body)),
						track: write((c, n, a, body) => this.packing.track(c, n, a, body)),
					},
					makeFrom: { "Delivery Note": (m, source) => this.packing.shipmentFrom(m, source) },
				};
		}
	}

	schemaFor(doctype: string) {
		return documentPayloadSchemas[doctype as keyof typeof documentPayloadSchemas];
	}
}

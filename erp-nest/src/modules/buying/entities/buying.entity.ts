import Decimal from "decimal.js";
import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { factorColumn } from "../../../core/money";
import {
	Account,
	Batch,
	Child,
	Item,
	Project,
	PriceList,
	PurchaseTaxTemplate,
	Supplier,
	Uom,
	Warehouse,
} from "../../setup/entities/masters.entity";

// The buying documents, on the shared transaction bases.
import {
	DocumentHeader,
	linkId,
	money,
	restrict,
	text,
	TransactionHeader,
	TransactionItem,
	TransactionTax,
	PaymentScheduleRow,
} from "../../transactions/entities/transaction.entity";

// Supplier quotations, purchase orders and purchase invoices: a supplier, a buying price list and purchase taxes.
export abstract class PricedHeader extends TransactionHeader {
	@Column({ type: "uuid" })
	supplierId!: string;

	@ManyToOne(() => Supplier, restrict)
	@JoinColumn({ name: "supplierId" })
	supplier?: Supplier;

	@Column(linkId)
	buyingPriceListId!: string | null;

	@ManyToOne(() => PriceList, restrict)
	@JoinColumn({ name: "buyingPriceListId" })
	buyingPriceList?: PriceList;

	@Column(linkId)
	taxesAndChargesTemplateId!: string | null;

	@ManyToOne(() => PurchaseTaxTemplate, restrict)
	@JoinColumn({ name: "taxesAndChargesTemplateId" })
	taxesAndChargesTemplate?: PurchaseTaxTemplate;
}

// Request for Quotation

@Entity("request_for_quotations")
@Index("IDX_request_for_quotations_company", ["companyId"])
export class RequestForQuotation extends DocumentHeader {
	@Column({ type: "date" })
	transactionDate!: string;

	@Column({ type: "date", nullable: true })
	scheduleDate!: string | null;

	@Column(text)
	messageForSupplier!: string | null;
}

@Entity("request_for_quotation_items")
@Index("IDX_request_for_quotation_items_company_parent", ["companyId", "parentId"])
export class RequestForQuotationItem extends Child {
	@ManyToOne(() => RequestForQuotation, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: RequestForQuotation;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(money) qty!: Decimal;

	@Column({ type: "uuid" })
	uomId!: string;

	@ManyToOne(() => Uom, restrict)
	@JoinColumn({ name: "uomId" })
	uom?: Uom;

	@Column(factorColumn) conversionFactor!: Decimal;
	@Column(money) stockQty!: Decimal;

	@Column(linkId)
	warehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;

	@Column({ type: "date", nullable: true })
	scheduleDate!: string | null;

	@Column(text)
	description!: string | null;
}

@Entity("request_for_quotation_suppliers")
@Index("IDX_request_for_quotation_suppliers_company_parent", ["companyId", "parentId"])
export class RequestForQuotationSupplier extends Child {
	@ManyToOne(() => RequestForQuotation, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: RequestForQuotation;

	@Column({ type: "uuid" })
	supplierId!: string;

	@ManyToOne(() => Supplier, restrict)
	@JoinColumn({ name: "supplierId" })
	supplier?: Supplier;

	@Column({ type: "varchar", nullable: true })
	email!: string | null;

	@Column({ default: true })
	sendEmail!: boolean;

	// Pending until a supplier quotation made from this request is submitted.
	@Column({ default: "Pending" })
	quoteStatus!: string;
}

// Supplier Quotation

@Entity("supplier_quotations")
@Index("IDX_supplier_quotations_company_supplier", ["companyId", "supplierId"])
export class SupplierQuotation extends PricedHeader {
	@Column({ type: "date" })
	transactionDate!: string;

	@Column({ type: "date", nullable: true })
	validTill!: string | null;

	@Column({ type: "varchar", nullable: true })
	quotationNumber!: string | null;
}

@Entity("supplier_quotation_items")
@Index("IDX_supplier_quotation_items_company_parent", ["companyId", "parentId"])
export class SupplierQuotationItem extends TransactionItem {
	@ManyToOne(() => SupplierQuotation, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SupplierQuotation;

	@Column(linkId)
	requestForQuotationItemId!: string | null;

	@ManyToOne(() => RequestForQuotationItem, restrict)
	@JoinColumn({ name: "requestForQuotationItemId" })
	requestForQuotationItem?: RequestForQuotationItem;
}

@Entity("supplier_quotation_taxes")
@Index("IDX_supplier_quotation_taxes_company_parent", ["companyId", "parentId"])
export class SupplierQuotationTax extends TransactionTax {
	@ManyToOne(() => SupplierQuotation, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SupplierQuotation;
}

// Material Request (a stock document; purchase order rows link to its rows, so it lives here)

@Entity("material_requests")
@Index("IDX_material_requests_company_date", ["companyId", "transactionDate"])
export class MaterialRequest extends DocumentHeader {
	// Purchase, Material Transfer, Material Issue or Manufacture.
	@Column()
	materialRequestType!: string;

	@Column({ type: "date" })
	transactionDate!: string;

	@Column({ type: "date", nullable: true })
	scheduleDate!: string | null;

	@Column(linkId)
	setWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "setWarehouseId" })
	setWarehouse?: Warehouse;

	// The production plan that made it (no foreign key: the plan lives in manufacturing).
	@Column(linkId)
	productionPlanId!: string | null;

	@Column(money) perOrdered!: Decimal;
}

@Entity("material_request_items")
@Index("IDX_material_request_items_company_parent", ["companyId", "parentId"])
export class MaterialRequestItem extends Child {
	@ManyToOne(() => MaterialRequest, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: MaterialRequest;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(money) qty!: Decimal;

	@Column({ type: "uuid" })
	uomId!: string;

	@ManyToOne(() => Uom, restrict)
	@JoinColumn({ name: "uomId" })
	uom?: Uom;

	@Column(factorColumn) conversionFactor!: Decimal;
	@Column(money) stockQty!: Decimal;

	@Column(linkId)
	warehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;

	@Column({ type: "date", nullable: true })
	scheduleDate!: string | null;

	// Stock units on approved purchase orders.
	@Column(money) orderedQty!: Decimal;
}

// Purchase Order

@Entity("purchase_orders")
@Index("IDX_purchase_orders_company_supplier", ["companyId", "supplierId"])
export class PurchaseOrder extends PricedHeader {
	@Column(linkId)
	paymentTermsTemplateId!: string | null;

	@Column({ type: "date" })
	transactionDate!: string;

	@Column({ type: "date" })
	scheduleDate!: string;

	// Draft, Pending Approval, Rejected or Approved. Every order needs a Purchase Manager's approval.
	@Column({ default: "Draft" })
	approvalState!: string;

	@Column({ default: false })
	onHold!: boolean;

	@Column({ default: false })
	closed!: boolean;

	@Column(money) perReceived!: Decimal;
	@Column(money) perBilled!: Decimal;
}

@Entity("purchase_order_items")
@Index("IDX_purchase_order_items_company_parent", ["companyId", "parentId"])
export class PurchaseOrderItem extends TransactionItem {
	@ManyToOne(() => PurchaseOrder, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PurchaseOrder;

	@Column({ type: "date" })
	scheduleDate!: string;

	@Column(linkId)
	supplierQuotationItemId!: string | null;

	@ManyToOne(() => SupplierQuotationItem, restrict)
	@JoinColumn({ name: "supplierQuotationItemId" })
	supplierQuotationItem?: SupplierQuotationItem;

	@Column(linkId)
	materialRequestItemId!: string | null;

	@ManyToOne(() => MaterialRequestItem, restrict)
	@JoinColumn({ name: "materialRequestItemId" })
	materialRequestItem?: MaterialRequestItem;

	// A purchasing blanket order this row draws on.
	@Column(linkId)
	blanketOrderId!: string | null;

	// In stock units, from invoices that update stock.
	@Column(money) receivedQty!: Decimal;
	// In the order's currency, from submitted invoices (debit notes subtract).
	@Column(money) billedAmount!: Decimal;
}

@Entity("purchase_order_taxes")
@Index("IDX_purchase_order_taxes_company_parent", ["companyId", "parentId"])
export class PurchaseOrderTax extends TransactionTax {
	@ManyToOne(() => PurchaseOrder, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PurchaseOrder;
}

// Purchase Receipt

@Entity("purchase_receipts")
@Index("IDX_purchase_receipts_company_supplier", ["companyId", "supplierId"])
export class PurchaseReceipt extends PricedHeader {
	@Column({ type: "date" })
	postingDate!: string;

	@Column({ default: false })
	isReturn!: boolean;

	@Column(linkId)
	returnAgainstId!: string | null;

	@ManyToOne(() => PurchaseReceipt, restrict)
	@JoinColumn({ name: "returnAgainstId" })
	returnAgainst?: PurchaseReceipt;

	// Rows were split over the items' putaway rules on save.
	@Column({ default: false })
	applyPutawayRule!: boolean;

	@Column(money) perBilled!: Decimal;
	@Column(money) perReturned!: Decimal;
}

@Entity("purchase_receipt_items")
@Index("IDX_purchase_receipt_items_company_parent", ["companyId", "parentId"])
export class PurchaseReceiptItem extends TransactionItem {
	@ManyToOne(() => PurchaseReceipt, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PurchaseReceipt;

	@Column(linkId)
	purchaseOrderItemId!: string | null;

	@ManyToOne(() => PurchaseOrderItem, restrict)
	@JoinColumn({ name: "purchaseOrderItemId" })
	purchaseOrderItem?: PurchaseOrderItem;

	@Column(linkId)
	returnAgainstItemId!: string | null;

	@ManyToOne(() => PurchaseReceiptItem, restrict)
	@JoinColumn({ name: "returnAgainstItemId" })
	returnAgainstItem?: PurchaseReceiptItem;

	@Column(linkId)
	batchId!: string | null;

	@ManyToOne(() => Batch, restrict)
	@JoinColumn({ name: "batchId" })
	batch?: Batch;

	@Column({ type: "text", array: true, nullable: true })
	serialNos!: string[] | null;

	// In the receipt's currency, from submitted invoices.
	@Column(money) billedAmount!: Decimal;
	// Stock units submitted returns took back (positive).
	@Column(money) returnedQty!: Decimal;
}

@Entity("purchase_receipt_taxes")
@Index("IDX_purchase_receipt_taxes_company_parent", ["companyId", "parentId"])
export class PurchaseReceiptTax extends TransactionTax {
	@ManyToOne(() => PurchaseReceipt, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PurchaseReceipt;
}

// Purchase Invoice

@Entity("purchase_invoices")
@Index("IDX_purchase_invoices_company_supplier", ["companyId", "supplierId"])
export class PurchaseInvoice extends PricedHeader {
	@Column(linkId)
	paymentTermsTemplateId!: string | null;

	@Column({ type: "date" })
	postingDate!: string;

	@Column({ type: "date" })
	dueDate!: string;

	@Column({ type: "varchar", nullable: true })
	billNo!: string | null;

	@Column({ type: "date", nullable: true })
	billDate!: string | null;

	@Column({ default: false })
	updateStock!: boolean;

	@Column({ default: false })
	isReturn!: boolean;

	@Column(linkId)
	returnAgainstId!: string | null;

	@ManyToOne(() => PurchaseInvoice, restrict)
	@JoinColumn({ name: "returnAgainstId" })
	returnAgainst?: PurchaseInvoice;

	// The payable account the supplier is credited on.
	@Column({ type: "uuid" })
	creditToId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "creditToId" })
	creditTo?: Account;

	@Column(money) outstandingAmount!: Decimal;
}

@Entity("purchase_invoice_items")
@Index("IDX_purchase_invoice_items_company_parent", ["companyId", "parentId"])
export class PurchaseInvoiceItem extends TransactionItem {
	@ManyToOne(() => PurchaseInvoice, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PurchaseInvoice;

	@Column(linkId)
	expenseAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "expenseAccountId" })
	expenseAccount?: Account;

	@Column(linkId)
	purchaseOrderItemId!: string | null;

	@ManyToOne(() => PurchaseOrderItem, restrict)
	@JoinColumn({ name: "purchaseOrderItemId" })
	purchaseOrderItem?: PurchaseOrderItem;

	// The receipt row this row bills.
	@Column(linkId)
	purchaseReceiptItemId!: string | null;

	@ManyToOne(() => PurchaseReceiptItem, restrict)
	@JoinColumn({ name: "purchaseReceiptItemId" })
	purchaseReceiptItem?: PurchaseReceiptItem;

	@Column(linkId)
	projectId!: string | null;

	@ManyToOne(() => Project, restrict)
	@JoinColumn({ name: "projectId" })
	project?: Project;

	// On a debit note: the original invoice row it returns.
	@Column(linkId)
	returnAgainstItemId!: string | null;

	@ManyToOne(() => PurchaseInvoiceItem, restrict)
	@JoinColumn({ name: "returnAgainstItemId" })
	returnAgainstItem?: PurchaseInvoiceItem;

	// On an original row: the quantity submitted debit notes have returned (positive).
	@Column(money) returnedQty!: Decimal;
}

@Entity("purchase_invoice_taxes")
@Index("IDX_purchase_invoice_taxes_company_parent", ["companyId", "parentId"])
export class PurchaseInvoiceTax extends TransactionTax {
	@ManyToOne(() => PurchaseInvoice, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PurchaseInvoice;
}

@Entity("purchase_order_payment_schedules")
@Index("IDX_purchase_order_payment_schedules_company_parent", ["companyId", "parentId"])
export class PurchaseOrderPaymentSchedule extends PaymentScheduleRow {
	@ManyToOne(() => PurchaseOrder, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PurchaseOrder;
}

@Entity("purchase_invoice_payment_schedules")
@Index("IDX_purchase_invoice_payment_schedules_company_parent", ["companyId", "parentId"])
export class PurchaseInvoicePaymentSchedule extends PaymentScheduleRow {
	@ManyToOne(() => PurchaseInvoice, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PurchaseInvoice;
}

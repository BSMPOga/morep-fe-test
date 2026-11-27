import { TimesheetLog } from "../../projects/entities/projects.entity";
import { PickListItem } from "../../stock-operations/entities/stock-operations.entity";
import Decimal from "decimal.js";
import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { factorColumn } from "../../../core/money";
import { Asset } from "../../assets/entities/assets.entity";
import { Timesheet } from "../../projects/entities/projects.entity";
import {
	Account,
	Batch,
	Customer,
	Project,
	PriceList,
	PricingRule,
	SalesTaxTemplate,
	Child,
} from "../../setup/entities/masters.entity";
import {
	linkId,
	money,
	optionalMoney,
	restrict,
	TransactionHeader,
	TransactionItem,
	TransactionTax,
	PaymentScheduleRow,
} from "../../transactions/entities/transaction.entity";

// The selling documents, on the shared transaction bases: a customer, a selling price list, sales taxes, and the
// pricing rule each row got.

export abstract class SellingHeader extends TransactionHeader {
	@Column({ type: "uuid" })
	customerId!: string;

	@ManyToOne(() => Customer, restrict)
	@JoinColumn({ name: "customerId" })
	customer?: Customer;

	@Column(linkId)
	sellingPriceListId!: string | null;

	@ManyToOne(() => PriceList, restrict)
	@JoinColumn({ name: "sellingPriceListId" })
	sellingPriceList?: PriceList;

	@Column(linkId)
	taxesAndChargesTemplateId!: string | null;

	@ManyToOne(() => SalesTaxTemplate, restrict)
	@JoinColumn({ name: "taxesAndChargesTemplateId" })
	taxesAndChargesTemplate?: SalesTaxTemplate;

	@Column({ default: false })
	ignorePricingRule!: boolean;
}

export abstract class SellingItem extends TransactionItem {
	// Per unit, off the list rate after the percentage.
	@Column(optionalMoney)
	discountAmount!: Decimal | null;

	// The pricing rule that set this row's rate or discount.
	@Column(linkId)
	pricingRuleId!: string | null;

	@ManyToOne(() => PricingRule, restrict)
	@JoinColumn({ name: "pricingRuleId" })
	pricingRule?: PricingRule;
}

// Quotation

@Entity("quotations")
@Index("IDX_quotations_company_customer", ["companyId", "customerId"])
export class Quotation extends SellingHeader {
	@Column(linkId)
	paymentTermsTemplateId!: string | null;

	@Column({ type: "date" })
	transactionDate!: string;

	@Column({ type: "date", nullable: true })
	validTill!: string | null;
}

@Entity("quotation_items")
@Index("IDX_quotation_items_company_parent", ["companyId", "parentId"])
export class QuotationItem extends SellingItem {
	@ManyToOne(() => Quotation, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Quotation;
}

@Entity("quotation_taxes")
@Index("IDX_quotation_taxes_company_parent", ["companyId", "parentId"])
export class QuotationTax extends TransactionTax {
	@ManyToOne(() => Quotation, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Quotation;
}

// Sales Order

@Entity("sales_orders")
@Index("IDX_sales_orders_company_customer", ["companyId", "customerId"])
export class SalesOrder extends SellingHeader {
	@Column(linkId)
	paymentTermsTemplateId!: string | null;

	@Column(linkId)
	projectId!: string | null;

	@ManyToOne(() => Project, restrict)
	@JoinColumn({ name: "projectId" })
	project?: Project;

	@Column({ type: "date" })
	transactionDate!: string;

	@Column({ type: "date" })
	deliveryDate!: string;

	// Draft, Pending Approval, Rejected or Approved, as the company's preference requires.
	@Column({ default: "Draft" })
	approvalState!: string;

	@Column({ default: false })
	onHold!: boolean;

	@Column({ default: false })
	closed!: boolean;

	@Column(money) perDelivered!: Decimal;
	@Column(money) perBilled!: Decimal;
}

@Entity("sales_order_items")
@Index("IDX_sales_order_items_company_parent", ["companyId", "parentId"])
export class SalesOrderItem extends SellingItem {
	@ManyToOne(() => SalesOrder, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SalesOrder;

	@Column({ type: "date" })
	deliveryDate!: string;

	@Column(linkId)
	quotationItemId!: string | null;

	@ManyToOne(() => QuotationItem, restrict)
	@JoinColumn({ name: "quotationItemId" })
	quotationItem?: QuotationItem;

	// A selling blanket order this row draws on.
	@Column(linkId)
	blanketOrderId!: string | null;

	// In stock units, from invoices that update stock.
	@Column(money) deliveredQty!: Decimal;
	// In stock units, from submitted pick lists.
	@Column(money) pickedQty!: Decimal;
	// In the order's currency, from submitted invoices (credit notes subtract).
	@Column(money) billedAmount!: Decimal;
}

@Entity("sales_order_taxes")
@Index("IDX_sales_order_taxes_company_parent", ["companyId", "parentId"])
export class SalesOrderTax extends TransactionTax {
	@ManyToOne(() => SalesOrder, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SalesOrder;
}

// Delivery Note

@Entity("delivery_notes")
@Index("IDX_delivery_notes_company_customer", ["companyId", "customerId"])
export class DeliveryNote extends SellingHeader {
	@Column({ type: "date" })
	postingDate!: string;

	@Column({ default: false })
	isReturn!: boolean;

	@Column(linkId)
	returnAgainstId!: string | null;

	@ManyToOne(() => DeliveryNote, restrict)
	@JoinColumn({ name: "returnAgainstId" })
	returnAgainst?: DeliveryNote;

	@Column(money) perBilled!: Decimal;
	@Column(money) perReturned!: Decimal;
}

@Entity("delivery_note_items")
@Index("IDX_delivery_note_items_company_parent", ["companyId", "parentId"])
export class DeliveryNoteItem extends SellingItem {
	@ManyToOne(() => DeliveryNote, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: DeliveryNote;

	// Cost of Goods Sold.
	@Column(linkId)
	expenseAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "expenseAccountId" })
	expenseAccount?: Account;

	@Column(linkId)
	salesOrderItemId!: string | null;

	@ManyToOne(() => SalesOrderItem, restrict)
	@JoinColumn({ name: "salesOrderItemId" })
	salesOrderItem?: SalesOrderItem;

	@Column(linkId)
	returnAgainstItemId!: string | null;

	@ManyToOne(() => DeliveryNoteItem, restrict)
	@JoinColumn({ name: "returnAgainstItemId" })
	returnAgainstItem?: DeliveryNoteItem;

	// The pick list row this delivers.
	@Column(linkId)
	pickListItemId!: string | null;

	@ManyToOne(() => PickListItem, restrict)
	@JoinColumn({ name: "pickListItemId" })
	pickListItem?: PickListItem;

	@Column(linkId)
	batchId!: string | null;

	@ManyToOne(() => Batch, restrict)
	@JoinColumn({ name: "batchId" })
	batch?: Batch;

	@Column({ type: "text", array: true, nullable: true })
	serialNos!: string[] | null;

	// What one stock unit cost when delivered (company currency), so a return brings it back at that.
	@Column({ ...factorColumn, nullable: true })
	incomingRate!: Decimal | null;

	@Column(money) billedAmount!: Decimal;
	@Column(money) returnedQty!: Decimal;
}

@Entity("delivery_note_taxes")
@Index("IDX_delivery_note_taxes_company_parent", ["companyId", "parentId"])
export class DeliveryNoteTax extends TransactionTax {
	@ManyToOne(() => DeliveryNote, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: DeliveryNote;
}

// Sales Invoice

@Entity("sales_invoices")
@Index("IDX_sales_invoices_company_customer", ["companyId", "customerId"])
export class SalesInvoice extends SellingHeader {
	@Column(linkId)
	paymentTermsTemplateId!: string | null;

	@Column(linkId)
	projectId!: string | null;

	@ManyToOne(() => Project, restrict)
	@JoinColumn({ name: "projectId" })
	project?: Project;

	@Column({ type: "date" })
	postingDate!: string;

	@Column({ type: "date" })
	dueDate!: string;

	@Column({ default: false })
	updateStock!: boolean;

	@Column({ default: false })
	isReturn!: boolean;

	@Column(linkId)
	returnAgainstId!: string | null;

	@ManyToOne(() => SalesInvoice, restrict)
	@JoinColumn({ name: "returnAgainstId" })
	returnAgainst?: SalesInvoice;

	// The receivable account the customer is debited on.
	@Column({ type: "uuid" })
	debitToId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "debitToId" })
	debitTo?: Account;

	@Column(money) outstandingAmount!: Decimal;
}

@Entity("sales_invoice_items")
@Index("IDX_sales_invoice_items_company_parent", ["companyId", "parentId"])
export class SalesInvoiceItem extends SellingItem {
	@ManyToOne(() => SalesInvoice, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SalesInvoice;

	@Column({ type: "uuid" })
	incomeAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "incomeAccountId" })
	incomeAccount?: Account;

	// Cost of Goods Sold, when the invoice delivers stock.
	@Column(linkId)
	expenseAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "expenseAccountId" })
	expenseAccount?: Account;

	@Column(linkId)
	salesOrderItemId!: string | null;

	@ManyToOne(() => SalesOrderItem, restrict)
	@JoinColumn({ name: "salesOrderItemId" })
	salesOrderItem?: SalesOrderItem;

	// The delivery note row this row bills.
	@Column(linkId)
	deliveryNoteItemId!: string | null;

	@ManyToOne(() => DeliveryNoteItem, restrict)
	@JoinColumn({ name: "deliveryNoteItemId" })
	deliveryNoteItem?: DeliveryNoteItem;

	// The timesheet this row bills.
	@Column(linkId)
	timesheetId!: string | null;

	@ManyToOne(() => Timesheet, restrict)
	@JoinColumn({ name: "timesheetId" })
	timesheet?: Timesheet;

	@Column(linkId)
	returnAgainstItemId!: string | null;

	@ManyToOne(() => SalesInvoiceItem, restrict)
	@JoinColumn({ name: "returnAgainstItemId" })
	returnAgainstItem?: SalesInvoiceItem;

	// On an original row: the quantity submitted credit notes returned (positive, stock units).
	@Column(money) returnedQty!: Decimal;

	// What one stock unit cost when this invoice delivered it (company currency), so a credit note returns it at that.
	@Column({ ...factorColumn, nullable: true })
	incomingRate!: Decimal | null;

	// A fixed asset this row sells.
	@Column(linkId)
	assetId!: string | null;

	@ManyToOne(() => Asset, restrict)
	@JoinColumn({ name: "assetId" })
	asset?: Asset;
}

@Entity("sales_invoice_taxes")
@Index("IDX_sales_invoice_taxes_company_parent", ["companyId", "parentId"])
export class SalesInvoiceTax extends TransactionTax {
	@ManyToOne(() => SalesInvoice, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SalesInvoice;
}

@Entity("quotation_payment_schedules")
@Index("IDX_quotation_payment_schedules_company_parent", ["companyId", "parentId"])
export class QuotationPaymentSchedule extends PaymentScheduleRow {
	@ManyToOne(() => Quotation, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Quotation;
}

@Entity("sales_order_payment_schedules")
@Index("IDX_sales_order_payment_schedules_company_parent", ["companyId", "parentId"])
export class SalesOrderPaymentSchedule extends PaymentScheduleRow {
	@ManyToOne(() => SalesOrder, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SalesOrder;
}

@Entity("sales_invoice_payment_schedules")
@Index("IDX_sales_invoice_payment_schedules_company_parent", ["companyId", "parentId"])
export class SalesInvoicePaymentSchedule extends PaymentScheduleRow {
	@ManyToOne(() => SalesInvoice, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SalesInvoice;
}

// A timesheet log an invoice bills (its "Get Timesheets" rows).
@Entity("sales_invoice_timesheets")
@Index("IDX_sales_invoice_timesheets_company_parent", ["companyId", "parentId"])
export class SalesInvoiceTimesheet extends Child {
	@ManyToOne(() => SalesInvoice, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SalesInvoice;

	@Column({ type: "uuid" })
	timesheetId!: string;

	@Column({ type: "uuid" })
	timesheetLogId!: string;

	@ManyToOne(() => TimesheetLog, restrict)
	@JoinColumn({ name: "timesheetLogId" })
	timesheetLog?: TimesheetLog;

	@Column(linkId)
	projectId!: string | null;

	@Column(money) billingHours!: Decimal;
	@Column(money) billingAmount!: Decimal;
}

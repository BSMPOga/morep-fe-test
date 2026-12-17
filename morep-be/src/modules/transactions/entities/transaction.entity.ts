import Decimal from "decimal.js";
import { Column, JoinColumn, ManyToOne, OneToOne, PrimaryColumn } from "typeorm";
import { factorColumn, moneyColumn } from "../../../core/money";
import { Document } from "../../platform/entities/document.entity";
import {
	Account,
	Child,
	CostCenter,
	Item,
	ItemTaxTemplate,
	PaymentTerm,
	Uom,
	Warehouse,
} from "../../setup/entities/masters.entity";

// What every buying and selling document stores. Each header shares its id with its row in `documents` (name,
// docstatus, amendment) and keeps the body in typed columns and child tables, so every link is a foreign key. Totals
// are stored as computed by the shared totals engine.

export const money = moneyColumn;
export const optionalMoney = { ...moneyColumn, nullable: true } as const;
export const linkId = { type: "uuid", nullable: true } as const;
export const restrict = { onDelete: "RESTRICT" } as const;
export const text = { type: "text", nullable: true } as const;

export abstract class DocumentHeader {
	@PrimaryColumn({ type: "uuid" })
	id!: string;

	@OneToOne(() => Document, { onDelete: "CASCADE" })
	@JoinColumn({ name: "id" })
	document?: Document;

	@Column({ type: "uuid" })
	companyId!: string;

	// Custom field values: fieldname -> value (docs/modules/customization.md).
	@Column({ type: "jsonb", default: {} })
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	custom!: Record<string, any>;
}

// A priced document of either side: currency, warehouse, rounding, remarks and totals. Each side adds its party, its
// price list and its tax template.
export abstract class TransactionHeader extends DocumentHeader {
	@Column({ length: 3 })
	currency!: string;

	@Column(factorColumn)
	conversionRate!: Decimal;

	@Column(linkId)
	setWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "setWarehouseId" })
	setWarehouse?: Warehouse;

	@Column({ default: false })
	disableRoundedTotal!: boolean;

	@Column(text)
	remarks!: string | null;

	@Column(money) totalQty!: Decimal;
	@Column(money) total!: Decimal;
	@Column(money) baseTotal!: Decimal;
	@Column(money) netTotal!: Decimal;
	@Column(money) baseNetTotal!: Decimal;
	@Column(money) taxesAndChargesAdded!: Decimal;
	@Column(money) baseTaxesAndChargesAdded!: Decimal;
	@Column(money) taxesAndChargesDeducted!: Decimal;
	@Column(money) baseTaxesAndChargesDeducted!: Decimal;
	@Column(money) totalTaxesAndCharges!: Decimal;
	@Column(money) baseTotalTaxesAndCharges!: Decimal;
	@Column(money) grandTotal!: Decimal;
	@Column(money) baseGrandTotal!: Decimal;
	@Column(money) roundingAdjustment!: Decimal;
	@Column(money) baseRoundingAdjustment!: Decimal;
	@Column(money) roundedTotal!: Decimal;
	@Column(money) baseRoundedTotal!: Decimal;
}

export abstract class TransactionItem extends Child {
	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(money)
	qty!: Decimal;

	@Column({ type: "uuid" })
	uomId!: string;

	@ManyToOne(() => Uom, restrict)
	@JoinColumn({ name: "uomId" })
	uom?: Uom;

	@Column(factorColumn) conversionFactor!: Decimal;
	@Column(money) stockQty!: Decimal;
	@Column(optionalMoney) priceListRate!: Decimal | null;
	@Column(optionalMoney) discountPercentage!: Decimal | null;
	@Column(money) rate!: Decimal;
	@Column(money) amount!: Decimal;
	@Column(money) netRate!: Decimal;
	@Column(money) netAmount!: Decimal;
	@Column(money) baseRate!: Decimal;
	@Column(money) baseAmount!: Decimal;
	@Column(money) baseNetRate!: Decimal;
	@Column(money) baseNetAmount!: Decimal;
	@Column(money) itemTaxAmount!: Decimal;
	@Column(factorColumn) valuationRate!: Decimal;

	@Column(linkId)
	itemTaxTemplateId!: string | null;

	@ManyToOne(() => ItemTaxTemplate, restrict)
	@JoinColumn({ name: "itemTaxTemplateId" })
	itemTaxTemplate?: ItemTaxTemplate;

	@Column(linkId)
	warehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column(text)
	description!: string | null;
}

// A row of a document's payment schedule: a term, when it falls due and how much (document and company currency).
// What is paid on it is worked out from the party ledger when the document is read.
export abstract class PaymentScheduleRow extends Child {
	@Column(linkId)
	paymentTermId!: string | null;

	@ManyToOne(() => PaymentTerm, restrict)
	@JoinColumn({ name: "paymentTermId" })
	paymentTerm?: PaymentTerm;

	@Column(text) description!: string | null;

	@Column({ type: "date" })
	dueDate!: string;

	@Column(money) invoicePortion!: Decimal;
	@Column(money) paymentAmount!: Decimal;
	@Column(money) basePaymentAmount!: Decimal;

	@Column({ default: "Percentage" })
	discountType!: string;

	@Column(money) discount!: Decimal;

	@Column({ type: "date", nullable: true })
	discountDate!: string | null;
}

export abstract class TransactionTax extends Child {
	@Column()
	chargeType!: string;

	@Column({ type: "uuid" })
	accountHeadId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "accountHeadId" })
	accountHead?: Account;

	@Column(optionalMoney) rate!: Decimal | null;
	@Column(money) taxAmount!: Decimal;
	@Column(money) total!: Decimal;
	@Column(money) baseTaxAmount!: Decimal;
	@Column(money) baseTotal!: Decimal;

	@Column({ type: "int", nullable: true })
	rowId!: number | null;

	@Column({ default: false })
	includedInPrintRate!: boolean;

	@Column({ default: "Total" })
	category!: string;

	@Column({ default: "Add" })
	addDeductTax!: string;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column(text)
	description!: string | null;
}

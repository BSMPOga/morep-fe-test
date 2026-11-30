import Decimal from "decimal.js";
import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { factorColumn } from "../../../core/money";
import { Document } from "../../platform/entities/document.entity";
import {
	Account,
	Batch,
	Child,
	CostCenter,
	Customer,
	Item,
	QualityInspectionParameter,
	QualityInspectionTemplate,
	Uom,
	Warehouse,
} from "../../setup/entities/masters.entity";
import { SalesOrderItem } from "../../selling/entities/selling.entity";
import {
	DocumentHeader,
	linkId,
	money,
	restrict,
	text,
} from "../../transactions/entities/transaction.entity";

// Quality inspections, landed cost vouchers, pick lists, packing slips and shipments. Each header shares its id
// with its row in `documents`.

const optionalMoney = { ...money, nullable: true } as const;
const varchar = { type: "varchar", nullable: true } as const;

// Quality Inspection

@Entity("quality_inspections")
@Index("IDX_quality_inspections_company_reference", ["companyId", "referenceId"])
export class QualityInspection extends DocumentHeader {
	// Purchase Receipt, Purchase Invoice, Delivery Note, Sales Invoice or Stock Entry.
	@Column()
	referenceType!: string;

	@Column({ type: "uuid" })
	referenceId!: string;

	@ManyToOne(() => Document, restrict)
	@JoinColumn({ name: "referenceId" })
	reference?: Document;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(linkId)
	batchId!: string | null;

	@ManyToOne(() => Batch, restrict)
	@JoinColumn({ name: "batchId" })
	batch?: Batch;

	@Column({ type: "date" })
	reportDate!: string;

	@Column(money) sampleSize!: Decimal;

	@Column(varchar)
	inspectedBy!: string | null;

	@Column(linkId)
	templateId!: string | null;

	@ManyToOne(() => QualityInspectionTemplate, restrict)
	@JoinColumn({ name: "templateId" })
	template?: QualityInspectionTemplate;

	@Column({ default: false })
	manualInspection!: boolean;

	// Accepted or Rejected.
	@Column()
	status!: string;

	@Column(text) remarks!: string | null;
}

@Entity("quality_inspection_readings")
@Index("IDX_quality_inspection_readings_company_parent", ["companyId", "parentId"])
export class QualityInspectionReading extends Child {
	@ManyToOne(() => QualityInspection, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: QualityInspection;

	@Column({ type: "uuid" })
	parameterId!: string;

	@ManyToOne(() => QualityInspectionParameter, restrict)
	@JoinColumn({ name: "parameterId" })
	parameter?: QualityInspectionParameter;

	@Column({ default: true })
	numeric!: boolean;

	@Column(optionalMoney) minValue!: Decimal | null;
	@Column(optionalMoney) maxValue!: Decimal | null;

	@Column(varchar)
	value!: string | null;

	@Column(text) reading!: string | null;

	@Column({ default: false })
	manualInspection!: boolean;

	// Accepted or Rejected; blank on a manual reading not yet judged.
	@Column(varchar)
	status!: string | null;
}

// Landed Cost Voucher

@Entity("landed_cost_vouchers")
@Index("IDX_landed_cost_vouchers_company_date", ["companyId", "postingDate"])
export class LandedCostVoucher extends DocumentHeader {
	@Column({ type: "date" })
	postingDate!: string;

	// Qty, Amount or Distribute Manually.
	@Column()
	distributeChargesBasedOn!: string;

	@Column(money) totalTaxesAndCharges!: Decimal;
}

@Entity("landed_cost_receipts")
@Index("IDX_landed_cost_receipts_company_parent", ["companyId", "parentId"])
@Index("IDX_landed_cost_receipts_company_receipt", ["companyId", "receiptDocumentId"])
export class LandedCostReceipt extends Child {
	@ManyToOne(() => LandedCostVoucher, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: LandedCostVoucher;

	// Purchase Receipt or Purchase Invoice.
	@Column()
	receiptDocumentType!: string;

	@Column({ type: "uuid" })
	receiptDocumentId!: string;

	@ManyToOne(() => Document, restrict)
	@JoinColumn({ name: "receiptDocumentId" })
	receiptDocument?: Document;

	@Column({ type: "uuid" })
	supplierId!: string;

	@Column({ type: "date" })
	postingDate!: string;

	@Column(money) grandTotal!: Decimal;
}

@Entity("landed_cost_items")
@Index("IDX_landed_cost_items_company_parent", ["companyId", "parentId"])
export class LandedCostItem extends Child {
	@ManyToOne(() => LandedCostVoucher, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: LandedCostVoucher;

	@Column()
	receiptDocumentType!: string;

	@Column({ type: "uuid" })
	receiptDocumentId!: string;

	@ManyToOne(() => Document, restrict)
	@JoinColumn({ name: "receiptDocumentId" })
	receiptDocument?: Document;

	// The receipt's row (a purchase receipt or purchase invoice row id).
	@Column({ type: "uuid" })
	receiptItemId!: string;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column({ type: "uuid" })
	warehouseId!: string;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;

	// In stock units, and the row's net amount in company currency.
	@Column(money) qty!: Decimal;
	@Column(money) amount!: Decimal;
	@Column(money) applicableCharges!: Decimal;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	// Once submitted: what went onto the stock still on hand, and what was expensed for the stock already used.
	@Column(money) onHandCharges!: Decimal;
	@Column(money) usedCharges!: Decimal;
}

@Entity("landed_cost_taxes")
@Index("IDX_landed_cost_taxes_company_parent", ["companyId", "parentId"])
export class LandedCostTax extends Child {
	@ManyToOne(() => LandedCostVoucher, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: LandedCostVoucher;

	@Column({ type: "uuid" })
	expenseAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "expenseAccountId" })
	expenseAccount?: Account;

	@Column(text) description!: string | null;

	@Column(money) amount!: Decimal;
}

// Pick List

@Entity("pick_lists")
@Index("IDX_pick_lists_company_customer", ["companyId", "customerId"])
export class PickList extends DocumentHeader {
	// Delivery or Material Transfer.
	@Column()
	purpose!: string;

	@Column(linkId)
	customerId!: string | null;

	@ManyToOne(() => Customer, restrict)
	@JoinColumn({ name: "customerId" })
	customer?: Customer;

	@Column(linkId)
	parentWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "parentWarehouseId" })
	parentWarehouse?: Warehouse;

	@Column({ default: false })
	pickManually!: boolean;
}

@Entity("pick_list_items")
@Index("IDX_pick_list_items_company_parent", ["companyId", "parentId"])
@Index("IDX_pick_list_items_company_item", ["companyId", "itemId"])
export class PickListItem extends Child {
	@ManyToOne(() => PickList, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PickList;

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

	@Column(linkId)
	batchId!: string | null;

	@ManyToOne(() => Batch, restrict)
	@JoinColumn({ name: "batchId" })
	batch?: Batch;

	@Column({ type: "text", array: true, nullable: true })
	serialNos!: string[] | null;

	@Column(linkId)
	salesOrderItemId!: string | null;

	@ManyToOne(() => SalesOrderItem, restrict)
	@JoinColumn({ name: "salesOrderItemId" })
	salesOrderItem?: SalesOrderItem;

	// In stock units: picked on submit, then delivered (or transferred) by later documents.
	@Column(money) pickedQty!: Decimal;
	@Column(money) deliveredQty!: Decimal;
}

// Packing Slip

@Entity("packing_slips")
@Index("IDX_packing_slips_company_delivery_note", ["companyId", "deliveryNoteId"])
export class PackingSlip extends DocumentHeader {
	@Column({ type: "uuid" })
	deliveryNoteId!: string;

	@ManyToOne(() => Document, restrict)
	@JoinColumn({ name: "deliveryNoteId" })
	deliveryNote?: Document;

	@Column({ type: "int" })
	fromCaseNo!: number;

	@Column({ type: "int" })
	toCaseNo!: number;

	@Column(money) netWeightPkg!: Decimal;
	@Column(optionalMoney) grossWeightPkg!: Decimal | null;

	@Column(linkId)
	weightUomId!: string | null;

	@ManyToOne(() => Uom, restrict)
	@JoinColumn({ name: "weightUomId" })
	weightUom?: Uom;
}

@Entity("packing_slip_items")
@Index("IDX_packing_slip_items_company_parent", ["companyId", "parentId"])
export class PackingSlipItem extends Child {
	@ManyToOne(() => PackingSlip, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PackingSlip;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	// In the delivery note's UOM of the item.
	@Column(money) qty!: Decimal;
	// Per unit.
	@Column(money) netWeight!: Decimal;

	@Column(linkId)
	weightUomId!: string | null;

	@ManyToOne(() => Uom, restrict)
	@JoinColumn({ name: "weightUomId" })
	weightUom?: Uom;

	@Column(text) description!: string | null;
}

// Shipment

@Entity("shipments")
@Index("IDX_shipments_company_pickup_date", ["companyId", "pickupDate"])
export class Shipment extends DocumentHeader {
	// Company, Customer or Supplier; a party for the latter two.
	@Column()
	pickupFromType!: string;

	@Column(linkId)
	pickupPartyId!: string | null;

	// Required by submit.
	@Column(text) pickupAddress!: string | null;
	@Column(varchar) pickupContactName!: string | null;
	@Column(varchar) pickupContactPhone!: string | null;
	@Column(varchar) pickupContactEmail!: string | null;

	@Column()
	deliveryToType!: string;

	@Column(linkId)
	deliveryPartyId!: string | null;

	// Required by submit.
	@Column(text) deliveryAddress!: string | null;
	@Column(varchar) deliveryContactName!: string | null;
	@Column(varchar) deliveryContactPhone!: string | null;
	@Column(varchar) deliveryContactEmail!: string | null;

	@Column({ type: "date" })
	pickupDate!: string;

	@Column({ type: "time" }) pickupFrom!: string;
	@Column({ type: "time" }) pickupTo!: string;

	@Column() shipmentType!: string;
	@Column() pickupType!: string;

	@Column(text) descriptionOfContent!: string | null;

	@Column(money) valueOfGoods!: Decimal;
	@Column(money) totalWeight!: Decimal;

	// Recorded once submitted: the carrier's booking and its tracking.
	@Column({ default: false })
	booked!: boolean;

	@Column(varchar) serviceProvider!: string | null;
	@Column(varchar) carrier!: string | null;
	@Column(varchar) carrierService!: string | null;
	@Column(varchar) awbNumber!: string | null;
	@Column(optionalMoney) shipmentAmount!: Decimal | null;
	@Column(text) trackingUrl!: string | null;
	@Column(varchar) trackingStatus!: string | null;
	@Column(text) trackingStatusInfo!: string | null;
}

@Entity("shipment_delivery_notes")
@Index("IDX_shipment_delivery_notes_company_parent", ["companyId", "parentId"])
export class ShipmentDeliveryNote extends Child {
	@ManyToOne(() => Shipment, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Shipment;

	@Column({ type: "uuid" })
	deliveryNoteId!: string;

	@ManyToOne(() => Document, restrict)
	@JoinColumn({ name: "deliveryNoteId" })
	deliveryNote?: Document;

	// In company currency.
	@Column(money) grandTotal!: Decimal;
}

@Entity("shipment_parcels")
@Index("IDX_shipment_parcels_company_parent", ["companyId", "parentId"])
export class ShipmentParcel extends Child {
	@ManyToOne(() => Shipment, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Shipment;

	@Column(money) length!: Decimal;
	@Column(money) width!: Decimal;
	@Column(money) height!: Decimal;
	@Column(money) weight!: Decimal;

	@Column({ type: "int", default: 1 })
	count!: number;
}

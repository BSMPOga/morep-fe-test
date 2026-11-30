import Decimal from "decimal.js";
import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { factorColumn } from "../../../core/money";
import {
	Account,
	Batch,
	Child,
	CostCenter,
	Item,
	Project,
	Uom,
	Warehouse,
} from "../../setup/entities/masters.entity";
import { PickListItem } from "../../stock-operations/entities/stock-operations.entity";
import { Bom, WorkOrder } from "../../manufacturing/entities/manufacturing.entity";
import {
	DocumentHeader,
	linkId,
	money,
	restrict,
	text,
} from "../../transactions/entities/transaction.entity";

// Stock entries and stock reconciliations. Purchase receipts live with the buying documents and delivery notes with
// the selling ones, since invoices link to their rows.

@Entity("stock_entries")
@Index("IDX_stock_entries_company_date", ["companyId", "postingDate"])
export class StockEntry extends DocumentHeader {
	// Material Receipt, Material Issue, Material Transfer or Repack.
	@Column()
	purpose!: string;

	@Column({ type: "date" })
	postingDate!: string;

	@Column(linkId)
	fromWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "fromWarehouseId" })
	fromWarehouse?: Warehouse;

	@Column(linkId)
	toWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "toWarehouseId" })
	toWarehouse?: Warehouse;

	@Column(text) remarks!: string | null;

	// A work order's transfer or manufacture.
	@Column(linkId)
	workOrderId!: string | null;

	@ManyToOne(() => WorkOrder, restrict)
	@JoinColumn({ name: "workOrderId" })
	workOrder?: WorkOrder;

	@Column(linkId)
	bomId!: string | null;

	@ManyToOne(() => Bom, restrict)
	@JoinColumn({ name: "bomId" })
	bom?: Bom;

	// How many finished items it is for.
	@Column(money) fgCompletedQty!: Decimal;

	@Column(linkId)
	projectId!: string | null;

	@ManyToOne(() => Project, restrict)
	@JoinColumn({ name: "projectId" })
	project?: Project;

	@Column({ default: false })
	applyPutawayRule!: boolean;

	// A Send to Subcontractor's order.
	@Column(linkId)
	subcontractingOrderId!: string | null;

	// The rows that move stock need an accepted quality inspection.
	@Column({ default: false })
	inspectionRequired!: boolean;

	@Column(money) totalOutgoingValue!: Decimal;
	@Column(money) totalIncomingValue!: Decimal;
	@Column(money) valueDifference!: Decimal;
	@Column(money) totalAdditionalCosts!: Decimal;
}

@Entity("stock_entry_items")
@Index("IDX_stock_entry_items_company_parent", ["companyId", "parentId"])
export class StockEntryItem extends Child {
	@ManyToOne(() => StockEntry, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: StockEntry;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(linkId)
	sWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "sWarehouseId" })
	sWarehouse?: Warehouse;

	@Column(linkId)
	tWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "tWarehouseId" })
	tWarehouse?: Warehouse;

	@Column(money) qty!: Decimal;

	@Column({ type: "uuid" })
	uomId!: string;

	@ManyToOne(() => Uom, restrict)
	@JoinColumn({ name: "uomId" })
	uom?: Uom;

	@Column(factorColumn) conversionFactor!: Decimal;
	// The quantity in stock units.
	@Column(money) transferQty!: Decimal;

	// Per stock unit. Typed for a material receipt; the ledger's value for every other row once submitted.
	@Column(factorColumn) basicRate!: Decimal;
	@Column(money) basicAmount!: Decimal;
	@Column(money) additionalCost!: Decimal;
	@Column(money) amount!: Decimal;
	@Column(factorColumn) valuationRate!: Decimal;

	@Column({ default: false })
	allowZeroValuationRate!: boolean;

	@Column({ type: "uuid" })
	expenseAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "expenseAccountId" })
	expenseAccount?: Account;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column(linkId)
	batchId!: string | null;

	@ManyToOne(() => Batch, restrict)
	@JoinColumn({ name: "batchId" })
	batch?: Batch;

	@Column({ type: "text", array: true, nullable: true })
	serialNos!: string[] | null;

	// A manufacture's finished item, and its scrap.
	@Column({ default: false })
	isFinishedItem!: boolean;

	@Column({ default: false })
	isScrapItem!: boolean;

	// The pick list row this transfers.
	@Column(linkId)
	pickListItemId!: string | null;

	@ManyToOne(() => PickListItem, restrict)
	@JoinColumn({ name: "pickListItemId" })
	pickListItem?: PickListItem;

	// An alternative item: the work order item it stands in for.
	@Column(linkId)
	originalItemId!: string | null;

	@Column(linkId)
	materialRequestItemId!: string | null;
}

@Entity("stock_entry_additional_costs")
@Index("IDX_stock_entry_additional_costs_company_parent", ["companyId", "parentId"])
export class StockEntryAdditionalCost extends Child {
	@ManyToOne(() => StockEntry, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: StockEntry;

	@Column({ type: "uuid" })
	expenseAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "expenseAccountId" })
	expenseAccount?: Account;

	@Column(text) description!: string | null;
	@Column(money) amount!: Decimal;
}

@Entity("stock_reconciliations")
@Index("IDX_stock_reconciliations_company_date", ["companyId", "postingDate"])
export class StockReconciliation extends DocumentHeader {
	// Stock Reconciliation or Opening Stock.
	@Column()
	purpose!: string;

	@Column({ type: "date" })
	postingDate!: string;

	@Column({ type: "uuid" })
	expenseAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "expenseAccountId" })
	expenseAccount?: Account;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column(money) differenceAmount!: Decimal;
}

@Entity("stock_reconciliation_items")
@Index("IDX_stock_reconciliation_items_company_parent", ["companyId", "parentId"])
export class StockReconciliationItem extends Child {
	@ManyToOne(() => StockReconciliation, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: StockReconciliation;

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

	@Column(money) qty!: Decimal;
	@Column(factorColumn) valuationRate!: Decimal;

	// What the warehouse held when the reconciliation was saved, then when it was submitted.
	@Column(money) currentQty!: Decimal;
	@Column(factorColumn) currentValuationRate!: Decimal;
	@Column(money) amountDifference!: Decimal;

	@Column(linkId)
	batchId!: string | null;

	@ManyToOne(() => Batch, restrict)
	@JoinColumn({ name: "batchId" })
	batch?: Batch;

	@Column({ type: "text", array: true, nullable: true })
	serialNos!: string[] | null;
}

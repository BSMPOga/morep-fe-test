import Decimal from "decimal.js";
import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { User } from "../../users/entities/user.entity";
import {
	PurchaseInvoice,
	PurchaseInvoiceItem,
	PurchaseReceipt,
	PurchaseReceiptItem,
} from "../../buying/entities/buying.entity";
import {
	Account,
	AssetCategory,
	AssetMaintenanceTeam,
	Batch,
	Child,
	CostCenter,
	Employee,
	Item,
	Location,
	Master,
	Warehouse,
} from "../../setup/entities/masters.entity";
import {
	DocumentHeader,
	linkId,
	money,
	optionalMoney,
	restrict,
	text,
} from "../../transactions/entities/transaction.entity";

// The asset documents. Each header shares its id with its row in `documents` (name, docstatus, amendment), like the
// buying and selling documents. The depreciation schedule is a child table of the asset: posted rows keep their
// voucher, the rest are worked out again whenever the asset's value or life changes.

@Entity("assets")
@Index("IDX_assets_company_item", ["companyId", "itemId"])
export class Asset extends DocumentHeader {
	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column()
	assetName!: string;

	@Column({ type: "uuid" })
	assetCategoryId!: string;

	@ManyToOne(() => AssetCategory, restrict)
	@JoinColumn({ name: "assetCategoryId" })
	assetCategory?: AssetCategory;

	// Where the asset is now: set on save, then by submitted movements.
	@Column({ type: "uuid" })
	locationId!: string;

	@ManyToOne(() => Location, restrict)
	@JoinColumn({ name: "locationId" })
	location?: Location;

	// Who holds the asset now, from submitted movements.
	@Column(linkId)
	custodianId!: string | null;

	@ManyToOne(() => Employee, restrict)
	@JoinColumn({ name: "custodianId" })
	custodian?: Employee;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column({ type: "date" })
	purchaseDate!: string;

	@Column({ type: "date" })
	availableForUseDate!: string;

	@Column({ default: false })
	isExistingAsset!: boolean;

	@Column(linkId)
	purchaseInvoiceId!: string | null;

	@ManyToOne(() => PurchaseInvoice, restrict)
	@JoinColumn({ name: "purchaseInvoiceId" })
	purchaseInvoice?: PurchaseInvoice;

	@Column(linkId)
	purchaseInvoiceItemId!: string | null;

	@ManyToOne(() => PurchaseInvoiceItem, restrict)
	@JoinColumn({ name: "purchaseInvoiceItemId" })
	purchaseInvoiceItem?: PurchaseInvoiceItem;

	@Column(linkId)
	purchaseReceiptId!: string | null;

	@ManyToOne(() => PurchaseReceipt, restrict)
	@JoinColumn({ name: "purchaseReceiptId" })
	purchaseReceipt?: PurchaseReceipt;

	@Column(linkId)
	purchaseReceiptItemId!: string | null;

	@ManyToOne(() => PurchaseReceiptItem, restrict)
	@JoinColumn({ name: "purchaseReceiptItemId" })
	purchaseReceiptItem?: PurchaseReceiptItem;

	// Built by asset capitalizations, which set its cost.
	@Column({ default: false })
	isCompositeAsset!: boolean;

	// The asset capitalization that consumed this asset (its status is then Capitalized).
	@Column(linkId)
	capitalizationId!: string | null;

	@Column(money) netPurchaseAmount!: Decimal;
	// Capitalized repairs.
	@Column(money) additionalAssetCost!: Decimal;
	// Submitted value adjustments: positive for a revaluation up, negative for an impairment.
	@Column(money) valueAdjustmentAmount!: Decimal;
	@Column(money) openingAccumulatedDepreciation!: Decimal;

	@Column({ type: "int", default: 0 })
	openingNumberOfBookedDepreciations!: number;

	@Column({ default: false })
	calculateDepreciation!: boolean;

	@Column({ type: "varchar", nullable: true })
	depreciationMethod!: string | null;

	@Column({ type: "int", nullable: true })
	totalNumberOfDepreciations!: number | null;

	@Column({ type: "int", nullable: true })
	frequencyOfDepreciation!: number | null;

	@Column({ type: "date", nullable: true })
	depreciationStartDate!: string | null;

	@Column(money) expectedValueAfterUsefulLife!: Decimal;
	// Percent a year (Written Down Value, Double Declining Balance).
	@Column(optionalMoney) rateOfDepreciation!: Decimal | null;

	// Months added by capitalized repairs.
	@Column({ type: "int", default: 0 })
	increaseInAssetLife!: number;

	// Cost plus capitalized repairs and value adjustments, less opening and posted depreciation.
	@Column(money) valueAfterDepreciation!: Decimal;

	@Column({ default: false })
	maintenanceRequired!: boolean;

	// Set when the asset is sold (by a sales invoice) or scrapped.
	@Column({ type: "date", nullable: true })
	disposalDate!: string | null;

	// The Journal Entry that scrapped the asset.
	@Column({ type: "varchar", nullable: true })
	scrapVoucherNo!: string | null;
}

// A revaluation or impairment: the asset's value becomes the new value, the difference is posted against the
// difference account by a Journal Entry, and the unposted depreciation is worked out again.
@Entity("asset_value_adjustments")
@Index("IDX_asset_value_adjustments_company_asset", ["companyId", "assetId"])
export class AssetValueAdjustment extends DocumentHeader {
	@Column({ type: "uuid" })
	assetId!: string;

	@ManyToOne(() => Asset, restrict)
	@JoinColumn({ name: "assetId" })
	asset?: Asset;

	@Column({ type: "date" })
	date!: string;

	@Column(money) currentAssetValue!: Decimal;
	@Column(money) newAssetValue!: Decimal;
	@Column(money) differenceAmount!: Decimal;

	@Column({ type: "uuid" })
	differenceAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "differenceAccountId" })
	differenceAccount?: Account;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	// The Journal Entry made on submit.
	@Column({ type: "varchar", nullable: true })
	journalEntry!: string | null;
}

@Entity("asset_depreciation_schedules")
@Index("IDX_asset_depreciation_schedules_company_parent", ["companyId", "parentId"])
@Index("IDX_asset_depreciation_schedules_company_date", ["companyId", "scheduleDate"])
export class AssetDepreciationRow extends Child {
	@ManyToOne(() => Asset, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Asset;

	@Column({ type: "date" })
	scheduleDate!: string;

	@Column(money) depreciationAmount!: Decimal;
	@Column(money) accumulatedDepreciationAmount!: Decimal;

	// The Journal Entry (a Depreciation Entry) that posted this row. Null until posted.
	@Column({ type: "varchar", nullable: true })
	voucherNo!: string | null;
}

@Entity("asset_movements")
@Index("IDX_asset_movements_company_date", ["companyId", "transactionDate"])
export class AssetMovement extends DocumentHeader {
	// Issue, Receipt, Transfer or Transfer and Issue.
	@Column()
	purpose!: string;

	@Column({ type: "date" })
	transactionDate!: string;
}

@Entity("asset_movement_items")
@Index("IDX_asset_movement_items_company_parent", ["companyId", "parentId"])
@Index("IDX_asset_movement_items_company_asset", ["companyId", "assetId"])
export class AssetMovementItem extends Child {
	@ManyToOne(() => AssetMovement, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: AssetMovement;

	@Column({ type: "uuid" })
	assetId!: string;

	@ManyToOne(() => Asset, restrict)
	@JoinColumn({ name: "assetId" })
	asset?: Asset;

	@Column(linkId)
	sourceLocationId!: string | null;

	@ManyToOne(() => Location, restrict)
	@JoinColumn({ name: "sourceLocationId" })
	sourceLocation?: Location;

	@Column(linkId)
	targetLocationId!: string | null;

	@ManyToOne(() => Location, restrict)
	@JoinColumn({ name: "targetLocationId" })
	targetLocation?: Location;

	@Column(linkId)
	fromEmployeeId!: string | null;

	@ManyToOne(() => Employee, restrict)
	@JoinColumn({ name: "fromEmployeeId" })
	fromEmployee?: Employee;

	@Column(linkId)
	toEmployeeId!: string | null;

	@ManyToOne(() => Employee, restrict)
	@JoinColumn({ name: "toEmployeeId" })
	toEmployee?: Employee;
}

@Entity("asset_repairs")
@Index("IDX_asset_repairs_company_asset", ["companyId", "assetId"])
export class AssetRepair extends DocumentHeader {
	@Column({ type: "uuid" })
	assetId!: string;

	@ManyToOne(() => Asset, restrict)
	@JoinColumn({ name: "assetId" })
	asset?: Asset;

	@Column({ type: "date" })
	failureDate!: string;

	// Pending or Completed.
	@Column({ default: "Pending" })
	repairStatus!: string;

	@Column({ type: "date", nullable: true })
	completionDate!: string | null;

	@Column(text) description!: string | null;
	@Column(text) actionsPerformed!: string | null;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column({ default: false })
	capitalizeRepairCost!: boolean;

	@Column({ type: "int", default: 0 })
	increaseInAssetLife!: number;

	// The invoices' repair costs.
	@Column(money) repairCost!: Decimal;
	// The spare parts' value, from the stock ledger once submitted.
	@Column(money) consumedItemsCost!: Decimal;
}

// A spare part a repair takes from stock.
@Entity("asset_repair_stock_items")
@Index("IDX_asset_repair_stock_items_company_parent", ["companyId", "parentId"])
export class AssetRepairStockItem extends Child {
	@ManyToOne(() => AssetRepair, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: AssetRepair;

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

	@Column(linkId)
	batchId!: string | null;

	@ManyToOne(() => Batch, restrict)
	@JoinColumn({ name: "batchId" })
	batch?: Batch;

	@Column({ type: "text", array: true, nullable: true })
	serialNos!: string[] | null;

	@Column(money) valuationRate!: Decimal;
	@Column(money) amount!: Decimal;
}

// A purchase invoice the repair was paid by, and how much of one of its expense accounts the repair takes.
@Entity("asset_repair_invoices")
@Index("IDX_asset_repair_invoices_company_parent", ["companyId", "parentId"])
export class AssetRepairInvoice extends Child {
	@ManyToOne(() => AssetRepair, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: AssetRepair;

	@Column({ type: "uuid" })
	purchaseInvoiceId!: string;

	@ManyToOne(() => PurchaseInvoice, restrict)
	@JoinColumn({ name: "purchaseInvoiceId" })
	purchaseInvoice?: PurchaseInvoice;

	@Column({ type: "uuid" })
	expenseAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "expenseAccountId" })
	expenseAccount?: Account;

	@Column(money) repairCost!: Decimal;
}

// The maintenance plan of one asset (a master, named after the asset): recurring tasks for a team.
@Entity("asset_maintenances")
@Index("IDX_asset_maintenances_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_asset_maintenances_company_asset", ["companyId", "assetId"], { unique: true })
export class AssetMaintenance extends Master {
	@Column({ type: "uuid" })
	assetId!: string;

	@ManyToOne(() => Asset, restrict)
	@JoinColumn({ name: "assetId" })
	asset?: Asset;

	@Column({ type: "uuid" })
	assetMaintenanceTeamId!: string;

	@ManyToOne(() => AssetMaintenanceTeam, restrict)
	@JoinColumn({ name: "assetMaintenanceTeamId" })
	assetMaintenanceTeam?: AssetMaintenanceTeam;
}

@Entity("asset_maintenance_tasks")
@Index("IDX_asset_maintenance_tasks_company_parent", ["companyId", "parentId"])
export class AssetMaintenanceTask extends Child {
	@ManyToOne(() => AssetMaintenance, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: AssetMaintenance;

	@Column()
	maintenanceTask!: string;

	// Preventive Maintenance or Calibration.
	@Column()
	maintenanceType!: string;

	// Planned, Overdue or Cancelled.
	@Column()
	maintenanceStatus!: string;

	@Column({ type: "date" })
	startDate!: string;

	@Column({ type: "date", nullable: true })
	endDate!: string | null;

	@Column()
	periodicity!: string;

	@Column(linkId)
	assignToId!: string | null;

	@ManyToOne(() => User, restrict)
	@JoinColumn({ name: "assignToId" })
	assignTo?: User;

	@Column({ type: "date", nullable: true })
	nextDueDate!: string | null;

	@Column({ type: "date", nullable: true })
	lastCompletionDate!: string | null;

	@Column({ default: false })
	certificateRequired!: boolean;

	@Column(text) description!: string | null;
}

// One occurrence of a maintenance task: planned for its due date, then completed or cancelled and submitted.
@Entity("asset_maintenance_logs")
@Index("IDX_asset_maintenance_logs_company_asset", ["companyId", "assetId"])
export class AssetMaintenanceLog extends DocumentHeader {
	@Column({ type: "uuid" })
	assetMaintenanceId!: string;

	@ManyToOne(() => AssetMaintenance, restrict)
	@JoinColumn({ name: "assetMaintenanceId" })
	assetMaintenance?: AssetMaintenance;

	@Column({ type: "uuid" })
	taskId!: string;

	@ManyToOne(() => AssetMaintenanceTask, restrict)
	@JoinColumn({ name: "taskId" })
	task?: AssetMaintenanceTask;

	@Column({ type: "uuid" })
	assetId!: string;

	@ManyToOne(() => Asset, restrict)
	@JoinColumn({ name: "assetId" })
	asset?: Asset;

	@Column({ type: "date", nullable: true })
	dueDate!: string | null;

	@Column({ type: "date", nullable: true })
	completionDate!: string | null;

	// Planned, Overdue, Completed or Cancelled.
	@Column({ default: "Planned" })
	maintenanceStatus!: string;

	@Column()
	periodicity!: string;

	@Column(text) actionsPerformed!: string | null;
}

// Stock, other assets and services built into a draft composite asset.
@Entity("asset_capitalizations")
@Index("IDX_asset_capitalizations_company_target", ["companyId", "targetAssetId"])
export class AssetCapitalization extends DocumentHeader {
	@Column({ type: "uuid" })
	targetAssetId!: string;

	@ManyToOne(() => Asset, restrict)
	@JoinColumn({ name: "targetAssetId" })
	targetAsset?: Asset;

	@Column({ type: "date" })
	postingDate!: string;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column(money) stockItemsTotal!: Decimal;
	@Column(money) assetItemsTotal!: Decimal;
	@Column(money) serviceItemsTotal!: Decimal;
	@Column(money) totalValue!: Decimal;
}

@Entity("asset_capitalization_stock_items")
@Index("IDX_asset_capitalization_stock_items_company_parent", ["companyId", "parentId"])
export class AssetCapitalizationStockItem extends Child {
	@ManyToOne(() => AssetCapitalization, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: AssetCapitalization;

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

	@Column(linkId)
	batchId!: string | null;

	@ManyToOne(() => Batch, restrict)
	@JoinColumn({ name: "batchId" })
	batch?: Batch;

	@Column({ type: "text", array: true, nullable: true })
	serialNos!: string[] | null;

	@Column(money) valuationRate!: Decimal;
	@Column(money) amount!: Decimal;
}

@Entity("asset_capitalization_asset_items")
@Index("IDX_asset_capitalization_asset_items_company_parent", ["companyId", "parentId"])
export class AssetCapitalizationAssetItem extends Child {
	@ManyToOne(() => AssetCapitalization, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: AssetCapitalization;

	@Column({ type: "uuid" })
	assetId!: string;

	@ManyToOne(() => Asset, restrict)
	@JoinColumn({ name: "assetId" })
	asset?: Asset;

	// The consumed asset's value when it was taken.
	@Column(money) assetValue!: Decimal;
}

@Entity("asset_capitalization_service_items")
@Index("IDX_asset_capitalization_service_items_company_parent", ["companyId", "parentId"])
export class AssetCapitalizationServiceItem extends Child {
	@ManyToOne(() => AssetCapitalization, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: AssetCapitalization;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column({ type: "uuid" })
	expenseAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "expenseAccountId" })
	expenseAccount?: Account;

	@Column(money) qty!: Decimal;
	@Column(money) rate!: Decimal;
	@Column(money) amount!: Decimal;
}

import Decimal from "decimal.js";
import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { factorColumn } from "../../../core/money";
import {
	Child,
	Customer,
	Item,
	Supplier,
	Operation,
	PriceList,
	Project,
	Routing,
	Uom,
	Warehouse,
	Workstation,
} from "../../setup/entities/masters.entity";
import { SalesOrderItem } from "../../selling/entities/selling.entity";
import { DocumentHeader, linkId, money, restrict } from "../../transactions/entities/transaction.entity";

// Bills of materials, work orders, job cards and production plans. Each header shares its id with its `documents` row.

@Entity("boms")
@Index("IDX_boms_company_item", ["companyId", "itemId"])
export class Bom extends DocumentHeader {
	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	// How many of the item one BOM makes.
	@Column(money) quantity!: Decimal;

	@Column({ default: true })
	isActive!: boolean;

	@Column({ default: false })
	isDefault!: boolean;

	@Column({ default: false })
	withOperations!: boolean;

	@Column(linkId)
	routingId!: string | null;

	@ManyToOne(() => Routing, restrict)
	@JoinColumn({ name: "routingId" })
	routing?: Routing;

	// Valuation Rate, Price List or Manual.
	@Column({ default: "Valuation Rate" })
	rmCostAsPer!: string;

	@Column(linkId)
	buyingPriceListId!: string | null;

	@ManyToOne(() => PriceList, restrict)
	@JoinColumn({ name: "buyingPriceListId" })
	buyingPriceList?: PriceList;

	// Units lost in making the item, per cent.
	@Column(money) processLossPercentage!: Decimal;

	// Never made on its own: work orders explode through it.
	@Column({ default: false })
	isPhantomBom!: boolean;

	@Column(money) rawMaterialCost!: Decimal;
	@Column(money) operatingCost!: Decimal;
	@Column(money) scrapMaterialCost!: Decimal;
	@Column(money) totalCost!: Decimal;
}

@Entity("bom_items")
@Index("IDX_bom_items_company_parent", ["companyId", "parentId"])
export class BomItem extends Child {
	@ManyToOne(() => Bom, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Bom;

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
	// Per row UOM.
	@Column(money) rate!: Decimal;
	@Column(money) amount!: Decimal;

	// A sub-assembly's own BOM.
	@Column(linkId)
	bomId!: string | null;

	@ManyToOne(() => Bom, restrict)
	@JoinColumn({ name: "bomId" })
	bom?: Bom;

	@Column(linkId)
	sourceWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "sourceWarehouseId" })
	sourceWarehouse?: Warehouse;

	// Work orders may use an Item Alternative of this item.
	@Column({ default: false })
	allowAlternativeItem!: boolean;
}

@Entity("bom_operations")
@Index("IDX_bom_operations_company_parent", ["companyId", "parentId"])
export class BomOperation extends Child {
	@ManyToOne(() => Bom, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Bom;

	@Column({ type: "uuid" })
	operationId!: string;

	@ManyToOne(() => Operation, restrict)
	@JoinColumn({ name: "operationId" })
	operation?: Operation;

	@Column({ type: "uuid" })
	workstationId!: string;

	@ManyToOne(() => Workstation, restrict)
	@JoinColumn({ name: "workstationId" })
	workstation?: Workstation;

	@Column(money) timeInMins!: Decimal;
	@Column(money) hourRate!: Decimal;
	@Column(money) operatingCost!: Decimal;
}

@Entity("bom_scrap_items")
@Index("IDX_bom_scrap_items_company_parent", ["companyId", "parentId"])
export class BomScrapItem extends Child {
	@ManyToOne(() => Bom, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Bom;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(money) stockQty!: Decimal;
	@Column(money) rate!: Decimal;
	@Column(money) amount!: Decimal;
}

// Production Plan

@Entity("production_plans")
@Index("IDX_production_plans_company_date", ["companyId", "postingDate"])
export class ProductionPlan extends DocumentHeader {
	@Column({ type: "date" })
	postingDate!: string;

	@Column(linkId)
	forWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "forWarehouseId" })
	forWarehouse?: Warehouse;
}

@Entity("production_plan_items")
@Index("IDX_production_plan_items_company_parent", ["companyId", "parentId"])
export class ProductionPlanItem extends Child {
	@ManyToOne(() => ProductionPlan, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: ProductionPlan;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column({ type: "uuid" })
	bomId!: string;

	@ManyToOne(() => Bom, restrict)
	@JoinColumn({ name: "bomId" })
	bom?: Bom;

	@Column(money) plannedQty!: Decimal;

	@Column(linkId)
	warehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;

	@Column({ type: "date", nullable: true })
	plannedStartDate!: string | null;

	@Column(linkId)
	salesOrderItemId!: string | null;

	@ManyToOne(() => SalesOrderItem, restrict)
	@JoinColumn({ name: "salesOrderItemId" })
	salesOrderItem?: SalesOrderItem;
}

// The raw materials a plan needs, against what is projected in its warehouse.
@Entity("production_plan_material_items")
@Index("IDX_production_plan_material_items_company_parent", ["companyId", "parentId"])
export class ProductionPlanMaterialItem extends Child {
	@ManyToOne(() => ProductionPlan, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: ProductionPlan;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(linkId)
	warehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;

	@Column(money) requiredQty!: Decimal;
	@Column(money) projectedQty!: Decimal;
	// What to request: the shortage.
	@Column(money) quantity!: Decimal;
}

// Work Order

@Entity("work_orders")
@Index("IDX_work_orders_company_item", ["companyId", "productionItemId"])
export class WorkOrder extends DocumentHeader {
	@Column({ type: "uuid" })
	productionItemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "productionItemId" })
	productionItem?: Item;

	@Column({ type: "uuid" })
	bomId!: string;

	@ManyToOne(() => Bom, restrict)
	@JoinColumn({ name: "bomId" })
	bom?: Bom;

	@Column(money) qty!: Decimal;

	@Column({ default: true })
	useMultiLevelBom!: boolean;

	@Column(linkId)
	sourceWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "sourceWarehouseId" })
	sourceWarehouse?: Warehouse;

	@Column(linkId)
	wipWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "wipWarehouseId" })
	wipWarehouse?: Warehouse;

	@Column(linkId)
	fgWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "fgWarehouseId" })
	fgWarehouse?: Warehouse;

	@Column(linkId)
	scrapWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "scrapWarehouseId" })
	scrapWarehouse?: Warehouse;

	@Column({ type: "date" })
	plannedStartDate!: string;

	@Column(linkId)
	salesOrderItemId!: string | null;

	@ManyToOne(() => SalesOrderItem, restrict)
	@JoinColumn({ name: "salesOrderItemId" })
	salesOrderItem?: SalesOrderItem;

	@Column(linkId)
	productionPlanItemId!: string | null;

	@ManyToOne(() => ProductionPlanItem, restrict)
	@JoinColumn({ name: "productionPlanItemId" })
	productionPlanItem?: ProductionPlanItem;

	@Column(linkId)
	projectId!: string | null;

	@ManyToOne(() => Project, restrict)
	@JoinColumn({ name: "projectId" })
	project?: Project;

	@Column(money) producedQty!: Decimal;
	@Column(money) materialTransferredForManufacturing!: Decimal;
	// The BOM's process loss for the order's quantity.
	@Column(money) processLossQty!: Decimal;
	// What separate consumption entries took out, and how much of it manufacture entries have put into goods.
	@Column(money) consumedMaterialCost!: Decimal;
	@Column(money) capitalizedMaterialCost!: Decimal;

	@Column({ default: false })
	closed!: boolean;

	@Column(linkId)
	materialRequestItemId!: string | null;
	@Column(money) plannedOperatingCost!: Decimal;

	@Column({ default: false })
	stopped!: boolean;
}

@Entity("work_order_items")
@Index("IDX_work_order_items_company_parent", ["companyId", "parentId"])
export class WorkOrderItem extends Child {
	@ManyToOne(() => WorkOrder, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: WorkOrder;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(linkId)
	sourceWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "sourceWarehouseId" })
	sourceWarehouse?: Warehouse;

	// In stock units.
	@Column(money) requiredQty!: Decimal;
	@Column(money) transferredQty!: Decimal;
	@Column(money) consumedQty!: Decimal;
	// Per stock unit, from the BOM.
	@Column(money) rate!: Decimal;
}

@Entity("work_order_operations")
@Index("IDX_work_order_operations_company_parent", ["companyId", "parentId"])
export class WorkOrderOperation extends Child {
	@ManyToOne(() => WorkOrder, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: WorkOrder;

	@Column({ type: "uuid" })
	operationId!: string;

	@ManyToOne(() => Operation, restrict)
	@JoinColumn({ name: "operationId" })
	operation?: Operation;

	@Column({ type: "uuid" })
	workstationId!: string;

	@ManyToOne(() => Workstation, restrict)
	@JoinColumn({ name: "workstationId" })
	workstation?: Workstation;

	@Column(money) timeInMins!: Decimal;
	@Column(money) hourRate!: Decimal;
	@Column(money) plannedOperatingCost!: Decimal;
	@Column(money) completedQty!: Decimal;
	@Column(money) actualTimeInMins!: Decimal;
	// From the job cards: their time at the workstation's hour rate.
	@Column(money) actualOperatingCost!: Decimal;

	// Capacity planning: when the operation is planned to run.
	@Column({ type: "timestamptz", nullable: true }) plannedStartTime!: Date | null;
	@Column({ type: "timestamptz", nullable: true }) plannedEndTime!: Date | null;
}

// Job Card

@Entity("job_cards")
@Index("IDX_job_cards_company_work_order", ["companyId", "workOrderId"])
export class JobCard extends DocumentHeader {
	@Column({ type: "uuid" })
	workOrderId!: string;

	@ManyToOne(() => WorkOrder, restrict)
	@JoinColumn({ name: "workOrderId" })
	workOrder?: WorkOrder;

	@Column({ type: "uuid" })
	workOrderOperationId!: string;

	@ManyToOne(() => WorkOrderOperation, restrict)
	@JoinColumn({ name: "workOrderOperationId" })
	workOrderOperation?: WorkOrderOperation;

	@Column({ type: "uuid" })
	operationId!: string;

	@ManyToOne(() => Operation, restrict)
	@JoinColumn({ name: "operationId" })
	operation?: Operation;

	@Column({ type: "uuid" })
	workstationId!: string;

	@ManyToOne(() => Workstation, restrict)
	@JoinColumn({ name: "workstationId" })
	workstation?: Workstation;

	@Column(money) forQuantity!: Decimal;
	@Column(money) totalCompletedQty!: Decimal;
	@Column(money) totalTimeInMins!: Decimal;

	// The work order operation's planned times.
	@Column({ type: "timestamptz", nullable: true }) expectedStartTime!: Date | null;
	@Column({ type: "timestamptz", nullable: true }) expectedEndTime!: Date | null;
}

@Entity("job_card_time_logs")
@Index("IDX_job_card_time_logs_company_parent", ["companyId", "parentId"])
export class JobCardTimeLog extends Child {
	@ManyToOne(() => JobCard, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: JobCard;

	@Column({ type: "timestamptz" })
	fromTime!: Date;

	@Column({ type: "timestamptz" })
	toTime!: Date;

	@Column(money) timeInMins!: Decimal;
	@Column(money) completedQty!: Decimal;
}

// Subcontracting Order: finished goods a supplier makes from materials sent to them, for a service rate.

@Entity("subcontracting_orders")
@Index("IDX_subcontracting_orders_company_supplier", ["companyId", "supplierId"])
export class SubcontractingOrder extends DocumentHeader {
	@Column({ type: "uuid" })
	supplierId!: string;

	@ManyToOne(() => Supplier, restrict)
	@JoinColumn({ name: "supplierId" })
	supplier?: Supplier;

	@Column({ type: "date" })
	transactionDate!: string;

	@Column({ type: "uuid" })
	supplierWarehouseId!: string;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "supplierWarehouseId" })
	supplierWarehouse?: Warehouse;

	@Column(money) totalAmount!: Decimal;
}

@Entity("subcontracting_order_items")
@Index("IDX_subcontracting_order_items_company_parent", ["companyId", "parentId"])
export class SubcontractingOrderItem extends Child {
	@ManyToOne(() => SubcontractingOrder, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SubcontractingOrder;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column({ type: "uuid" })
	bomId!: string;

	@ManyToOne(() => Bom, restrict)
	@JoinColumn({ name: "bomId" })
	bom?: Bom;

	@Column(money) qty!: Decimal;
	@Column(money) rate!: Decimal;
	@Column(money) amount!: Decimal;

	@Column({ type: "uuid" })
	warehouseId!: string;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;

	@Column(money) receivedQty!: Decimal;
}

@Entity("subcontracting_order_supplied_items")
@Index("IDX_subcontracting_order_supplied_items_company_parent", ["companyId", "parentId"])
export class SubcontractingOrderSuppliedItem extends Child {
	@ManyToOne(() => SubcontractingOrder, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SubcontractingOrder;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(linkId)
	sourceWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "sourceWarehouseId" })
	sourceWarehouse?: Warehouse;

	// In stock units.
	@Column(money) requiredQty!: Decimal;
	@Column(money) suppliedQty!: Decimal;
	@Column(money) consumedQty!: Decimal;
}

// Subcontracting Receipt: the finished goods received, and the materials they consumed at the supplier.

@Entity("subcontracting_receipts")
@Index("IDX_subcontracting_receipts_company_order", ["companyId", "subcontractingOrderId"])
export class SubcontractingReceipt extends DocumentHeader {
	@Column({ type: "uuid" })
	subcontractingOrderId!: string;

	@ManyToOne(() => SubcontractingOrder, restrict)
	@JoinColumn({ name: "subcontractingOrderId" })
	subcontractingOrder?: SubcontractingOrder;

	@Column({ type: "date" })
	postingDate!: string;

	@Column(money) totalAmount!: Decimal;
}

@Entity("subcontracting_receipt_items")
@Index("IDX_subcontracting_receipt_items_company_parent", ["companyId", "parentId"])
export class SubcontractingReceiptItem extends Child {
	@ManyToOne(() => SubcontractingReceipt, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SubcontractingReceipt;

	@Column({ type: "uuid" })
	orderItemId!: string;

	@ManyToOne(() => SubcontractingOrderItem, restrict)
	@JoinColumn({ name: "orderItemId" })
	orderItem?: SubcontractingOrderItem;

	@Column({ type: "uuid" })
	itemId!: string;

	@Column(money) qty!: Decimal;

	@Column({ type: "uuid" })
	warehouseId!: string;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;

	@Column(money) rmCostPerQty!: Decimal;
	@Column(money) serviceCostPerQty!: Decimal;
	@Column(money) amount!: Decimal;
}

@Entity("subcontracting_receipt_supplied_items")
@Index("IDX_subcontracting_receipt_supplied_items_company_parent", ["companyId", "parentId"])
export class SubcontractingReceiptSuppliedItem extends Child {
	@ManyToOne(() => SubcontractingReceipt, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SubcontractingReceipt;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(money) qty!: Decimal;
	@Column(money) amount!: Decimal;
}

// Blanket Order: an agreed quantity and rate over a period, drawn on by sales or purchase orders.

@Entity("blanket_orders")
@Index("IDX_blanket_orders_company_dates", ["companyId", "fromDate"])
export class BlanketOrder extends DocumentHeader {
	// Selling or Purchasing.
	@Column()
	blanketOrderType!: string;

	@Column(linkId)
	customerId!: string | null;

	@ManyToOne(() => Customer, restrict)
	@JoinColumn({ name: "customerId" })
	customer?: Customer;

	@Column(linkId)
	supplierId!: string | null;

	@ManyToOne(() => Supplier, restrict)
	@JoinColumn({ name: "supplierId" })
	supplier?: Supplier;

	@Column({ type: "date" }) fromDate!: string;
	@Column({ type: "date" }) toDate!: string;
}

@Entity("blanket_order_items")
@Index("IDX_blanket_order_items_company_parent", ["companyId", "parentId"])
export class BlanketOrderItem extends Child {
	@ManyToOne(() => BlanketOrder, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: BlanketOrder;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(money) qty!: Decimal;
	@Column(money) rate!: Decimal;
	@Column(money) orderedQty!: Decimal;
}

// Sales Forecast and Master Production Schedule.

@Entity("sales_forecasts")
@Index("IDX_sales_forecasts_company_dates", ["companyId", "fromDate"])
export class SalesForecast extends DocumentHeader {
	@Column({ type: "date" }) fromDate!: string;
	@Column({ type: "date" }) toDate!: string;

	@Column(linkId)
	warehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;
}

@Entity("sales_forecast_items")
@Index("IDX_sales_forecast_items_company_parent", ["companyId", "parentId"])
export class SalesForecastItem extends Child {
	@ManyToOne(() => SalesForecast, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SalesForecast;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column({ type: "date" }) deliveryDate!: string;
	@Column(money) forecastQty!: Decimal;
}

@Entity("master_production_schedules")
@Index("IDX_master_production_schedules_company_dates", ["companyId", "fromDate"])
export class MasterProductionSchedule extends DocumentHeader {
	@Column({ type: "date" }) fromDate!: string;
	@Column({ type: "date" }) toDate!: string;

	@Column(linkId)
	warehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;
}

@Entity("master_production_schedule_items")
@Index("IDX_master_production_schedule_items_company_parent", ["companyId", "parentId"])
export class MasterProductionScheduleItem extends Child {
	@ManyToOne(() => MasterProductionSchedule, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: MasterProductionSchedule;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column({ type: "date" }) deliveryDate!: string;
	@Column(money) salesOrderQty!: Decimal;
	@Column(money) forecastQty!: Decimal;
	@Column(money) plannedQty!: Decimal;

	@Column(linkId)
	bomId!: string | null;
}

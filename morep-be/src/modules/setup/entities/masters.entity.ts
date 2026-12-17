import Decimal from "decimal.js";
import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
	UpdateDateColumn,
} from "typeorm";
import { factorColumn, moneyColumn } from "../../../core/money";
import { Role } from "../../roles/entities/role.entity";
import { User } from "../../users/entities/user.entity";

// The setup masters. Every row belongs to one company, and its name is unique within that company and can be
// renamed. Other rows link to a master by its id, with a foreign key, so a rename never breaks a link and a linked
// row cannot be deleted.
export abstract class Master {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column()
	name!: string;

	// Custom field values: fieldname -> value (docs/modules/customization.md).
	@Column({ type: "jsonb", default: {} })
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	custom!: Record<string, any>;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;

	@UpdateDateColumn({ type: "timestamptz" })
	updatedAt!: Date;
}

// A child row (a table inside a form, like an item's UOMs). Deleted with its parent.
export abstract class Child {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column({ type: "uuid" })
	parentId!: string;

	@Column({ type: "int" })
	idx!: number;
}

const nullable = { type: "varchar", nullable: true } as const;
const linkId = { type: "uuid", nullable: true } as const;
const restrict = { onDelete: "RESTRICT" } as const;

@Entity("accounts")
@Index("IDX_accounts_company_name", ["companyId", "name"], { unique: true })
export class Account extends Master {
	@Column()
	accountName!: string;

	@Column(nullable)
	accountNumber!: string | null;

	@Column(linkId)
	parentAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "parentAccountId" })
	parentAccount?: Account;

	@Column({ default: false })
	isGroup!: boolean;

	@Column()
	rootType!: string;

	@Column()
	reportType!: string;

	@Column(nullable)
	accountType!: string | null;

	@Column({ length: 3 })
	currency!: string;

	@Column({ ...moneyColumn, nullable: true })
	taxRate!: Decimal | null;

	@Column({ default: false })
	frozen!: boolean;

	@Column({ default: false })
	disabled!: boolean;
}

@Entity("cost_centers")
@Index("IDX_cost_centers_company_name", ["companyId", "name"], { unique: true })
export class CostCenter extends Master {
	@Column()
	costCenterName!: string;

	@Column(linkId)
	parentCostCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "parentCostCenterId" })
	parentCostCenter?: CostCenter;

	@Column({ default: false })
	isGroup!: boolean;

	@Column({ default: false })
	disabled!: boolean;
}

@Entity("fiscal_years")
@Index("IDX_fiscal_years_company_name", ["companyId", "name"], { unique: true })
export class FiscalYear extends Master {
	@Column({ type: "date" })
	startDate!: string;

	@Column({ type: "date" })
	endDate!: string;

	@Column({ default: false })
	isShortYear!: boolean;

	@Column({ default: false })
	disabled!: boolean;
}

@Entity("uoms")
@Index("IDX_uoms_company_name", ["companyId", "name"], { unique: true })
export class Uom extends Master {
	@Column({ default: false })
	mustBeWholeNumber!: boolean;

	@Column({ default: true })
	enabled!: boolean;
}

@Entity("item_groups")
@Index("IDX_item_groups_company_name", ["companyId", "name"], { unique: true })
export class ItemGroup extends Master {
	@Column(linkId)
	parentItemGroupId!: string | null;

	@ManyToOne(() => ItemGroup, restrict)
	@JoinColumn({ name: "parentItemGroupId" })
	parentItemGroup?: ItemGroup;

	@Column({ default: false })
	isGroup!: boolean;
}

@Entity("warehouses")
@Index("IDX_warehouses_company_name", ["companyId", "name"], { unique: true })
export class Warehouse extends Master {
	@Column()
	warehouseName!: string;

	@Column(linkId)
	parentWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "parentWarehouseId" })
	parentWarehouse?: Warehouse;

	@Column({ default: false })
	isGroup!: boolean;

	@Column(nullable)
	warehouseType!: string | null;

	@Column({ default: false })
	disabled!: boolean;
}

@Entity("price_lists")
@Index("IDX_price_lists_company_name", ["companyId", "name"], { unique: true })
export class PriceList extends Master {
	@Column({ length: 3 })
	currency!: string;

	@Column({ default: false })
	buying!: boolean;

	@Column({ default: false })
	selling!: boolean;

	@Column({ default: true })
	enabled!: boolean;
}

@Entity("item_tax_templates")
@Index("IDX_item_tax_templates_company_name", ["companyId", "name"], { unique: true })
export class ItemTaxTemplate extends Master {
	@Column()
	title!: string;

	@Column({ default: false })
	disabled!: boolean;
}

// The accounts an asset posts to, and the depreciation its assets start with.
@Entity("asset_categories")
@Index("IDX_asset_categories_company_name", ["companyId", "name"], { unique: true })
export class AssetCategory extends Master {
	@Column({ type: "uuid" })
	fixedAssetAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "fixedAssetAccountId" })
	fixedAssetAccount?: Account;

	@Column(linkId)
	accumulatedDepreciationAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "accumulatedDepreciationAccountId" })
	accumulatedDepreciationAccount?: Account;

	@Column(linkId)
	depreciationExpenseAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "depreciationExpenseAccountId" })
	depreciationExpenseAccount?: Account;

	@Column({ default: false })
	nonDepreciableCategory!: boolean;

	@Column(nullable)
	depreciationMethod!: string | null;

	@Column({ type: "int", nullable: true })
	totalNumberOfDepreciations!: number | null;

	@Column({ type: "int", nullable: true })
	frequencyOfDepreciation!: number | null;

	@Column({ default: false })
	enableCwipAccounting!: boolean;

	@Column(linkId)
	capitalWorkInProgressAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "capitalWorkInProgressAccountId" })
	capitalWorkInProgressAccount?: Account;
}

// Quality inspection masters (stock operations); before Item, which links its template.

@Entity("quality_inspection_parameters")
@Index("IDX_quality_inspection_parameters_company_name", ["companyId", "name"], { unique: true })
export class QualityInspectionParameter extends Master {
	@Column({ type: "text", nullable: true })
	description!: string | null;
}

@Entity("quality_inspection_templates")
@Index("IDX_quality_inspection_templates_company_name", ["companyId", "name"], { unique: true })
export class QualityInspectionTemplate extends Master {}

// A template's acceptance criteria: a range for a numeric parameter, else the expected text.
@Entity("quality_inspection_template_parameters")
@Index("IDX_quality_inspection_template_parameters_company_parent", ["companyId", "parentId"])
export class QualityInspectionTemplateParameter extends Child {
	@ManyToOne(() => QualityInspectionTemplate, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: QualityInspectionTemplate;

	@Column({ type: "uuid" })
	parameterId!: string;

	@ManyToOne(() => QualityInspectionParameter, restrict)
	@JoinColumn({ name: "parameterId" })
	parameter?: QualityInspectionParameter;

	@Column({ default: true })
	numeric!: boolean;

	@Column({ ...moneyColumn, nullable: true }) minValue!: Decimal | null;
	@Column({ ...moneyColumn, nullable: true }) maxValue!: Decimal | null;

	@Column(nullable)
	value!: string | null;
}

@Entity("items")
@Index("IDX_items_company_name", ["companyId", "name"], { unique: true })
export class Item extends Master {
	@Column()
	itemName!: string;

	@Column({ type: "uuid" })
	itemGroupId!: string;

	@ManyToOne(() => ItemGroup, restrict)
	@JoinColumn({ name: "itemGroupId" })
	itemGroup?: ItemGroup;

	@Column({ type: "uuid" })
	stockUomId!: string;

	@ManyToOne(() => Uom, restrict)
	@JoinColumn({ name: "stockUomId" })
	stockUom?: Uom;

	@Column({ default: true })
	isStockItem!: boolean;

	@Column({ default: true })
	isSalesItem!: boolean;

	@Column({ default: true })
	isPurchaseItem!: boolean;

	@Column({ type: "text", nullable: true })
	description!: string | null;

	@Column(linkId)
	defaultWarehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "defaultWarehouseId" })
	defaultWarehouse?: Warehouse;

	@Column(linkId)
	itemTaxTemplateId!: string | null;

	@ManyToOne(() => ItemTaxTemplate, restrict)
	@JoinColumn({ name: "itemTaxTemplateId" })
	itemTaxTemplate?: ItemTaxTemplate;

	@Column({ default: false })
	disabled!: boolean;

	// Bought as an asset of its category; never a stock item.
	@Column({ default: false })
	isFixedAsset!: boolean;

	@Column(linkId)
	assetCategoryId!: string | null;

	@ManyToOne(() => AssetCategory, restrict)
	@JoinColumn({ name: "assetCategoryId" })
	assetCategory?: AssetCategory;

	// Batches and serial numbers.
	@Column({ default: false })
	hasBatchNo!: boolean;

	@Column({ default: false })
	createNewBatch!: boolean;

	@Column(nullable)
	batchNumberSeries!: string | null;

	@Column({ default: false })
	hasExpiryDate!: boolean;

	@Column({ type: "int", nullable: true })
	shelfLifeInDays!: number | null;

	@Column({ default: false })
	hasSerialNo!: boolean;

	@Column(nullable)
	serialNoSeries!: string | null;

	// Quality inspection before a purchase or delivery is submitted.
	@Column({ default: false })
	inspectionRequiredBeforePurchase!: boolean;

	@Column({ default: false })
	inspectionRequiredBeforeDelivery!: boolean;

	@Column(linkId)
	qualityInspectionTemplateId!: string | null;

	@ManyToOne(() => QualityInspectionTemplate, restrict)
	@JoinColumn({ name: "qualityInspectionTemplateId" })
	qualityInspectionTemplate?: QualityInspectionTemplate;

	// What one stock unit weighs, for packing slips.
	@Column({ ...moneyColumn, nullable: true })
	weightPerUnit!: Decimal | null;

	@Column(linkId)
	weightUomId!: string | null;

	@ManyToOne(() => Uom, restrict)
	@JoinColumn({ name: "weightUomId" })
	weightUom?: Uom;
}

@Entity("item_uoms")
@Index("IDX_item_uoms_company_parent", ["companyId", "parentId"])
export class ItemUom extends Child {
	@ManyToOne(() => Item, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Item;

	@Column({ type: "uuid" })
	uomId!: string;

	@ManyToOne(() => Uom, restrict)
	@JoinColumn({ name: "uomId" })
	uom?: Uom;

	@Column({ ...moneyColumn })
	conversionFactor!: Decimal;
}

@Entity("item_prices")
@Index("IDX_item_prices_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_item_prices_company_item_list_uom", ["companyId", "itemId", "priceListId", "uomId"], {
	unique: true,
})
export class ItemPrice extends Master {
	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column({ type: "uuid" })
	priceListId!: string;

	@ManyToOne(() => PriceList, restrict)
	@JoinColumn({ name: "priceListId" })
	priceList?: PriceList;

	@Column({ type: "uuid" })
	uomId!: string;

	@ManyToOne(() => Uom, restrict)
	@JoinColumn({ name: "uomId" })
	uom?: Uom;

	@Column({ ...moneyColumn })
	rate!: Decimal;
}

// Payment terms (accounts): when each part of a document's total falls due. Before Party, which links a template.

@Entity("payment_terms")
@Index("IDX_payment_terms_company_name", ["companyId", "name"], { unique: true })
export class PaymentTerm extends Master {
	@Column({ type: "text", nullable: true })
	description!: string | null;

	@Column({ ...moneyColumn, nullable: true }) invoicePortion!: Decimal | null;

	@Column({ default: "Day(s) after invoice date" })
	dueDateBasedOn!: string;

	@Column({ type: "int", default: 0 }) creditDays!: number;
	@Column({ type: "int", default: 0 }) creditMonths!: number;

	@Column({ default: "Percentage" })
	discountType!: string;

	@Column({ ...moneyColumn, nullable: true }) discount!: Decimal | null;

	@Column({ default: "Day(s) after invoice date" })
	discountValidityBasedOn!: string;

	@Column({ type: "int", default: 0 }) discountValidity!: number;
}

@Entity("payment_terms_templates")
@Index("IDX_payment_terms_templates_company_name", ["companyId", "name"], { unique: true })
export class PaymentTermsTemplate extends Master {
	@Column({ default: false })
	allocatePaymentBasedOnPaymentTerms!: boolean;
}

@Entity("payment_terms_template_details")
@Index("IDX_payment_terms_template_details_company_parent", ["companyId", "parentId"])
export class PaymentTermsTemplateDetail extends Child {
	@ManyToOne(() => PaymentTermsTemplate, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PaymentTermsTemplate;

	@Column(linkId)
	paymentTermId!: string | null;

	@ManyToOne(() => PaymentTerm, restrict)
	@JoinColumn({ name: "paymentTermId" })
	paymentTerm?: PaymentTerm;

	@Column({ type: "text", nullable: true })
	description!: string | null;

	@Column({ ...moneyColumn, nullable: true }) invoicePortion!: Decimal | null;

	@Column({ default: "Day(s) after invoice date" })
	dueDateBasedOn!: string;

	@Column({ type: "int", default: 0 }) creditDays!: number;
	@Column({ type: "int", default: 0 }) creditMonths!: number;

	@Column({ default: "Percentage" })
	discountType!: string;

	@Column({ ...moneyColumn, nullable: true }) discount!: Decimal | null;

	@Column({ default: "Day(s) after invoice date" })
	discountValidityBasedOn!: string;

	@Column({ type: "int", default: 0 }) discountValidity!: number;
}

abstract class Party extends Master {
	@Column(nullable)
	defaultCurrency!: string | null;

	@Column(linkId)
	defaultPriceListId!: string | null;

	@ManyToOne(() => PriceList, restrict)
	@JoinColumn({ name: "defaultPriceListId" })
	defaultPriceList?: PriceList;

	@Column(nullable)
	taxId!: string | null;

	@Column(nullable)
	email!: string | null;

	@Column(nullable)
	phone!: string | null;

	@Column({ default: false })
	disabled!: boolean;

	@Column(linkId)
	paymentTermsTemplateId!: string | null;

	@ManyToOne(() => PaymentTermsTemplate, restrict)
	@JoinColumn({ name: "paymentTermsTemplateId" })
	paymentTermsTemplate?: PaymentTermsTemplate;
}

@Entity("customer_groups")
@Index("IDX_customer_groups_company_name", ["companyId", "name"], { unique: true })
export class CustomerGroup extends Master {
	@Column(linkId)
	parentCustomerGroupId!: string | null;

	@ManyToOne(() => CustomerGroup, restrict)
	@JoinColumn({ name: "parentCustomerGroupId" })
	parentCustomerGroup?: CustomerGroup;

	@Column({ default: false })
	isGroup!: boolean;

	// Applies to customers of this group that have no limit of their own. Null: none.
	@Column({ ...moneyColumn, nullable: true })
	creditLimit!: Decimal | null;
}

@Entity("customers")
@Index("IDX_customers_company_name", ["companyId", "name"], { unique: true })
export class Customer extends Party {
	@Column()
	customerName!: string;

	@Column({ default: "Company" })
	customerType!: string;

	@Column(linkId)
	customerGroupId!: string | null;

	@ManyToOne(() => CustomerGroup, restrict)
	@JoinColumn({ name: "customerGroupId" })
	customerGroup?: CustomerGroup;

	// Overrides the company's default receivable account.
	@Column(linkId)
	receivableAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "receivableAccountId" })
	receivableAccount?: Account;

	@Column({ ...moneyColumn, nullable: true })
	creditLimit!: Decimal | null;

	@Column({ default: false })
	bypassCreditLimitCheck!: boolean;
}

// A price discount on items or item groups, for everyone, a customer or a customer group.
@Entity("pricing_rules")
@Index("IDX_pricing_rules_company_name", ["companyId", "name"], { unique: true })
export class PricingRule extends Master {
	@Column()
	title!: string;

	// Item Code or Item Group: what the rows below list.
	@Column()
	applyOn!: string;

	// Null (anyone), Customer or Customer Group.
	@Column(nullable)
	applicableFor!: string | null;

	@Column(linkId)
	customerId!: string | null;

	@ManyToOne(() => Customer, restrict)
	@JoinColumn({ name: "customerId" })
	customer?: Customer;

	@Column(linkId)
	customerGroupId!: string | null;

	@ManyToOne(() => CustomerGroup, restrict)
	@JoinColumn({ name: "customerGroupId" })
	customerGroup?: CustomerGroup;

	@Column({ ...moneyColumn, nullable: true }) minQty!: Decimal | null;
	@Column({ ...moneyColumn, nullable: true }) maxQty!: Decimal | null;

	@Column({ type: "date", nullable: true })
	validFrom!: string | null;

	@Column({ type: "date", nullable: true })
	validUpto!: string | null;

	@Column({ type: "int", nullable: true })
	priority!: number | null;

	// Rate, Discount Percentage or Discount Amount.
	@Column()
	rateOrDiscount!: string;

	@Column({ ...moneyColumn, nullable: true }) rate!: Decimal | null;
	@Column({ ...moneyColumn, nullable: true }) discountPercentage!: Decimal | null;
	@Column({ ...moneyColumn, nullable: true }) discountAmount!: Decimal | null;

	@Column({ default: false })
	disabled!: boolean;
}

@Entity("pricing_rule_details")
@Index("IDX_pricing_rule_details_company_parent", ["companyId", "parentId"])
export class PricingRuleDetail extends Child {
	@ManyToOne(() => PricingRule, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PricingRule;

	@Column(linkId)
	itemId!: string | null;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column(linkId)
	itemGroupId!: string | null;

	@ManyToOne(() => ItemGroup, restrict)
	@JoinColumn({ name: "itemGroupId" })
	itemGroup?: ItemGroup;
}

// One exchange rate on a date, for buying, selling or both.
@Entity("currency_exchanges")
@Index("IDX_currency_exchanges_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_currency_exchanges_company_pair_date", ["companyId", "fromCurrency", "toCurrency", "date"])
export class CurrencyExchange extends Master {
	@Column({ type: "date" })
	date!: string;

	@Column({ length: 3 })
	fromCurrency!: string;

	@Column({ length: 3 })
	toCurrency!: string;

	@Column(factorColumn)
	exchangeRate!: Decimal;

	@Column({ default: true })
	forBuying!: boolean;

	@Column({ default: true })
	forSelling!: boolean;
}

@Entity("supplier_groups")
@Index("IDX_supplier_groups_company_name", ["companyId", "name"], { unique: true })
export class SupplierGroup extends Master {
	@Column(linkId)
	parentSupplierGroupId!: string | null;

	@ManyToOne(() => SupplierGroup, restrict)
	@JoinColumn({ name: "parentSupplierGroupId" })
	parentSupplierGroup?: SupplierGroup;

	@Column({ default: false })
	isGroup!: boolean;
}

@Entity("suppliers")
@Index("IDX_suppliers_company_name", ["companyId", "name"], { unique: true })
export class Supplier extends Party {
	@Column()
	supplierName!: string;

	@Column({ default: "Company" })
	supplierType!: string;

	@Column(linkId)
	supplierGroupId!: string | null;

	@ManyToOne(() => SupplierGroup, restrict)
	@JoinColumn({ name: "supplierGroupId" })
	supplierGroup?: SupplierGroup;

	// The country's name.
	@Column(nullable)
	country!: string | null;

	// Overrides the company's default payable account.
	@Column(linkId)
	payableAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "payableAccountId" })
	payableAccount?: Account;

	@Column({ default: false })
	onHold!: boolean;

	// All, Invoices or Payments: what the hold blocks.
	@Column(nullable)
	holdType!: string | null;

	@Column({ type: "date", nullable: true })
	releaseDate!: string | null;
}

abstract class TaxTemplate extends Master {
	@Column()
	title!: string;

	@Column({ default: false })
	isDefault!: boolean;

	@Column({ default: false })
	disabled!: boolean;
}

@Entity("sales_tax_templates")
@Index("IDX_sales_tax_templates_company_name", ["companyId", "name"], { unique: true })
export class SalesTaxTemplate extends TaxTemplate {}

@Entity("purchase_tax_templates")
@Index("IDX_purchase_tax_templates_company_name", ["companyId", "name"], { unique: true })
export class PurchaseTaxTemplate extends TaxTemplate {}

// A row of a sales or purchase taxes template (ERPNext's Sales/Purchase Taxes and Charges).
abstract class TaxRow extends Child {
	@Column()
	chargeType!: string;

	@Column({ type: "uuid" })
	accountHeadId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "accountHeadId" })
	accountHead?: Account;

	@Column({ type: "text", nullable: true })
	description!: string | null;

	@Column({ ...moneyColumn, nullable: true })
	rate!: Decimal | null;

	@Column({ ...moneyColumn, nullable: true })
	taxAmount!: Decimal | null;

	@Column({ type: "int", nullable: true })
	rowId!: number | null;

	@Column({ default: false })
	includedInPrintRate!: boolean;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;
}

@Entity("sales_taxes_and_charges")
@Index("IDX_sales_taxes_and_charges_company_parent", ["companyId", "parentId"])
export class SalesTaxRow extends TaxRow {
	@ManyToOne(() => SalesTaxTemplate, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SalesTaxTemplate;
}

@Entity("purchase_taxes_and_charges")
@Index("IDX_purchase_taxes_and_charges_company_parent", ["companyId", "parentId"])
export class PurchaseTaxRow extends TaxRow {
	@ManyToOne(() => PurchaseTaxTemplate, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PurchaseTaxTemplate;

	@Column({ default: "Total" })
	category!: string;

	@Column({ default: "Add" })
	addDeductTax!: string;
}

@Entity("item_tax_template_details")
@Index("IDX_item_tax_template_details_company_parent", ["companyId", "parentId"])
export class ItemTaxRow extends Child {
	@ManyToOne(() => ItemTaxTemplate, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: ItemTaxTemplate;

	@Column({ type: "uuid" })
	taxTypeId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "taxTypeId" })
	taxType?: Account;

	@Column({ ...moneyColumn })
	taxRate!: Decimal;
}

@Entity("locations")
@Index("IDX_locations_company_name", ["companyId", "name"], { unique: true })
export class Location extends Master {
	@Column(linkId)
	parentLocationId!: string | null;

	@ManyToOne(() => Location, restrict)
	@JoinColumn({ name: "parentLocationId" })
	parentLocation?: Location;

	@Column({ default: false })
	isGroup!: boolean;
}

// A person assets are issued to. Named by full name, unique in the company like a customer.
@Entity("employees")
@Index("IDX_employees_company_name", ["companyId", "name"], { unique: true })
export class Employee extends Master {
	@Column()
	firstName!: string;

	@Column(nullable)
	lastName!: string | null;

	// Active, Inactive or Left.
	@Column({ default: "Active" })
	status!: string;

	@Column(linkId)
	userId!: string | null;

	@ManyToOne(() => User, restrict)
	@JoinColumn({ name: "userId" })
	user?: User;

	@Column(nullable)
	designation!: string | null;
}

@Entity("asset_maintenance_teams")
@Index("IDX_asset_maintenance_teams_company_name", ["companyId", "name"], { unique: true })
export class AssetMaintenanceTeam extends Master {
	@Column(linkId)
	maintenanceManagerId!: string | null;

	@ManyToOne(() => User, restrict)
	@JoinColumn({ name: "maintenanceManagerId" })
	maintenanceManager?: User;
}

@Entity("asset_maintenance_team_members")
@Index("IDX_asset_maintenance_team_members_company_parent", ["companyId", "parentId"])
export class AssetMaintenanceTeamMember extends Child {
	@ManyToOne(() => AssetMaintenanceTeam, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: AssetMaintenanceTeam;

	@Column({ type: "uuid" })
	userId!: string;

	@ManyToOne(() => User, restrict)
	@JoinColumn({ name: "userId" })
	user?: User;

	// The member's role on the team.
	@Column({ type: "uuid" })
	roleId!: string;

	@ManyToOne(() => Role, restrict)
	@JoinColumn({ name: "roleId" })
	role?: Role;
}

// A batch of a batch item. Its quantity per warehouse is the sum of the stock ledger's rows for it.
@Entity("batches")
@Index("IDX_batches_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_batches_company_item", ["companyId", "itemId"])
export class Batch extends Master {
	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column({ type: "date" })
	manufacturingDate!: string;

	@Column({ type: "date", nullable: true })
	expiryDate!: string | null;

	@Column({ type: "text", nullable: true })
	description!: string | null;

	@Column({ default: false })
	disabled!: boolean;
}

// One unit of a serial item. Where it is and its status follow the stock ledger.
@Entity("serial_nos")
@Index("IDX_serial_nos_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_serial_nos_company_item_warehouse", ["companyId", "itemId", "warehouseId"])
export class SerialNo extends Master {
	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	// Null when not in stock.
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

	// Inactive (never in stock or returned), Active (in a warehouse), Delivered or Consumed.
	@Column({ default: "Inactive" })
	status!: string;

	@Column({ type: "text", nullable: true })
	description!: string | null;
}

// Manufacturing masters.

// A place where operations run, and what an hour there costs (the sum of its components).
// A kind of workstation and what an hour on one costs (its workstations' blank rates take these).
@Entity("workstation_types")
@Index("IDX_workstation_types_company_name", ["companyId", "name"], { unique: true })
export class WorkstationType extends Master {
	@Column({ ...moneyColumn }) hourRateElectricity!: Decimal;
	@Column({ ...moneyColumn }) hourRateConsumable!: Decimal;
	@Column({ ...moneyColumn }) hourRateRent!: Decimal;
	@Column({ ...moneyColumn }) hourRateLabour!: Decimal;
	@Column({ ...moneyColumn }) hourRate!: Decimal;

	@Column({ type: "text", nullable: true })
	description!: string | null;
}

// A floor of the plant and the warehouse it works from.
@Entity("plant_floors")
@Index("IDX_plant_floors_company_name", ["companyId", "name"], { unique: true })
export class PlantFloor extends Master {
	@Column(linkId)
	warehouseId!: string | null;

	@ManyToOne(() => Warehouse, restrict)
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;
}

@Entity("workstations")
@Index("IDX_workstations_company_name", ["companyId", "name"], { unique: true })
export class Workstation extends Master {
	@Column({ ...moneyColumn }) hourRateElectricity!: Decimal;
	@Column({ ...moneyColumn }) hourRateConsumable!: Decimal;
	@Column({ ...moneyColumn }) hourRateRent!: Decimal;
	@Column({ ...moneyColumn }) hourRateLabour!: Decimal;
	@Column({ ...moneyColumn }) hourRate!: Decimal;

	// How many jobs can run on it at once.
	@Column({ type: "int", default: 1 })
	productionCapacity!: number;

	@Column(linkId)
	workstationTypeId!: string | null;

	@ManyToOne(() => WorkstationType, restrict)
	@JoinColumn({ name: "workstationTypeId" })
	workstationType?: WorkstationType;

	@Column(linkId)
	plantFloorId!: string | null;

	@ManyToOne(() => PlantFloor, restrict)
	@JoinColumn({ name: "plantFloorId" })
	plantFloor?: PlantFloor;
}

// When a workstation works each day (capacity planning); none means all day.
@Entity("workstation_working_hours")
@Index("IDX_workstation_working_hours_company_parent", ["companyId", "parentId"])
export class WorkstationWorkingHour extends Child {
	@ManyToOne(() => Workstation, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Workstation;

	@Column({ type: "time" }) startTime!: string;
	@Column({ type: "time" }) endTime!: string;
}

@Entity("operations")
@Index("IDX_operations_company_name", ["companyId", "name"], { unique: true })
export class Operation extends Master {
	@Column(linkId)
	workstationId!: string | null;

	@ManyToOne(() => Workstation, restrict)
	@JoinColumn({ name: "workstationId" })
	workstation?: Workstation;

	@Column({ type: "text", nullable: true })
	description!: string | null;
}

// An operation's smaller operations; its time is theirs.
@Entity("operation_sub_operations")
@Index("IDX_operation_sub_operations_company_parent", ["companyId", "parentId"])
export class OperationSubOperation extends Child {
	@ManyToOne(() => Operation, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Operation;

	@Column({ type: "uuid" })
	operationId!: string;

	@ManyToOne(() => Operation, restrict)
	@JoinColumn({ name: "operationId" })
	operation?: Operation;

	@Column({ ...moneyColumn }) timeInMins!: Decimal;
}

@Entity("routings")
@Index("IDX_routings_company_name", ["companyId", "name"], { unique: true })
export class Routing extends Master {
	@Column({ default: false })
	disabled!: boolean;
}

@Entity("routing_operations")
@Index("IDX_routing_operations_company_parent", ["companyId", "parentId"])
export class RoutingOperation extends Child {
	@ManyToOne(() => Routing, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Routing;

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

	@Column({ ...moneyColumn }) timeInMins!: Decimal;

	@Column({ type: "int", nullable: true })
	sequenceId!: number | null;
}

// Projects masters. Types and templates come first: projects and tasks link them.

@Entity("project_types")
@Index("IDX_project_types_company_name", ["companyId", "name"], { unique: true })
export class ProjectType extends Master {
	@Column({ type: "text", nullable: true })
	description!: string | null;
}

@Entity("task_types")
@Index("IDX_task_types_company_name", ["companyId", "name"], { unique: true })
export class TaskType extends Master {
	@Column({ ...moneyColumn, nullable: true })
	weight!: Decimal | null;

	@Column({ type: "text", nullable: true })
	description!: string | null;
}

@Entity("project_templates")
@Index("IDX_project_templates_company_name", ["companyId", "name"], { unique: true })
export class ProjectTemplate extends Master {
	@Column(linkId)
	projectTypeId!: string | null;

	@ManyToOne(() => ProjectType, restrict)
	@JoinColumn({ name: "projectTypeId" })
	projectType?: ProjectType;
}

// A task a template's projects start with: when it starts (days after the project) and how long it takes.
@Entity("project_template_tasks")
@Index("IDX_project_template_tasks_company_parent", ["companyId", "parentId"])
export class ProjectTemplateTask extends Child {
	@ManyToOne(() => ProjectTemplate, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: ProjectTemplate;

	@Column()
	subject!: string;

	@Column({ type: "int", default: 0 }) start!: number;
	@Column({ type: "int", default: 0 }) duration!: number;

	@Column({ ...moneyColumn, nullable: true })
	taskWeight!: Decimal | null;

	@Column(linkId)
	taskTypeId!: string | null;

	@ManyToOne(() => TaskType, restrict)
	@JoinColumn({ name: "taskTypeId" })
	taskType?: TaskType;

	@Column({ type: "text", nullable: true })
	description!: string | null;

	@Column({ type: "int", nullable: true })
	dependsOnRow!: number | null;
}

@Entity("projects")
@Index("IDX_projects_company_name", ["companyId", "name"], { unique: true })
export class Project extends Master {
	// Open, Completed or Cancelled.
	@Column({ default: "Open" })
	status!: string;

	@Column({ default: "Medium" })
	priority!: string;

	// Manual, Task Completion, Task Progress or Task Weight.
	@Column({ default: "Task Completion" })
	percentCompleteMethod!: string;

	// Typed for the Manual method; the others work it out from the tasks.
	@Column({ ...moneyColumn, nullable: true })
	percentComplete!: Decimal | null;

	@Column({ type: "date", nullable: true })
	expectedStartDate!: string | null;

	@Column({ type: "date", nullable: true })
	expectedEndDate!: string | null;

	@Column(linkId)
	customerId!: string | null;

	@ManyToOne(() => Customer, restrict)
	@JoinColumn({ name: "customerId" })
	customer?: Customer;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column({ ...moneyColumn, nullable: true })
	estimatedCosting!: Decimal | null;

	@Column({ type: "text", nullable: true })
	notes!: string | null;

	@Column(linkId)
	projectTypeId!: string | null;

	@ManyToOne(() => ProjectType, restrict)
	@JoinColumn({ name: "projectTypeId" })
	projectType?: ProjectType;

	@Column(linkId)
	projectTemplateId!: string | null;

	@ManyToOne(() => ProjectTemplate, restrict)
	@JoinColumn({ name: "projectTemplateId" })
	projectTemplate?: ProjectTemplate;

	// Ask the project's users for their progress, daily or weekly.
	@Column({ default: false })
	collectProgress!: boolean;

	@Column({ default: "Daily" })
	frequency!: string;

	@Column({ type: "text", nullable: true })
	message!: string | null;
}

// A system user working on a project.
@Entity("project_users")
@Index("IDX_project_users_company_parent", ["companyId", "parentId"])
export class ProjectUser extends Child {
	@ManyToOne(() => Project, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Project;

	@Column({ type: "uuid" })
	userId!: string;

	@ManyToOne(() => User, restrict)
	@JoinColumn({ name: "userId" })
	user?: User;
}

// What each of a project's users reports, on a date.
@Entity("project_updates")
@Index("IDX_project_updates_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_project_updates_company_project", ["companyId", "projectId"])
export class ProjectUpdate extends Master {
	@Column({ type: "uuid" })
	projectId!: string;

	@ManyToOne(() => Project, restrict)
	@JoinColumn({ name: "projectId" })
	project?: Project;

	@Column({ type: "date" })
	date!: string;

	// The users were emailed.
	@Column({ default: false })
	sent!: boolean;
}

@Entity("project_update_users")
@Index("IDX_project_update_users_company_parent", ["companyId", "parentId"])
export class ProjectUpdateUser extends Child {
	@ManyToOne(() => ProjectUpdate, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: ProjectUpdate;

	@Column({ type: "uuid" })
	userId!: string;

	@ManyToOne(() => User, restrict)
	@JoinColumn({ name: "userId" })
	user?: User;

	@Column({ type: "text", nullable: true })
	progress!: string | null;
}

// An expense an employee can claim, and the account it posts to.
@Entity("expense_claim_types")
@Index("IDX_expense_claim_types_company_name", ["companyId", "name"], { unique: true })
export class ExpenseClaimType extends Master {
	@Column({ type: "uuid" })
	defaultAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "defaultAccountId" })
	defaultAccount?: Account;

	@Column({ type: "text", nullable: true })
	description!: string | null;
}

@Entity("tasks")
@Index("IDX_tasks_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_tasks_company_project", ["companyId", "projectId"])
export class Task extends Master {
	@Column()
	subject!: string;

	@Column(linkId)
	projectId!: string | null;

	@ManyToOne(() => Project, restrict)
	@JoinColumn({ name: "projectId" })
	project?: Project;

	// Open, Working, Pending Review, Completed or Cancelled.
	@Column({ default: "Open" })
	status!: string;

	@Column({ default: "Medium" })
	priority!: string;

	@Column({ type: "date", nullable: true })
	expStartDate!: string | null;

	@Column({ type: "date", nullable: true })
	expEndDate!: string | null;

	// Hours.
	@Column({ ...moneyColumn, nullable: true })
	expectedTime!: Decimal | null;

	@Column({ ...moneyColumn, nullable: true })
	progress!: Decimal | null;

	@Column({ ...moneyColumn, nullable: true })
	taskWeight!: Decimal | null;

	@Column({ default: false })
	isGroup!: boolean;

	@Column(linkId)
	parentTaskId!: string | null;

	@ManyToOne(() => Task, restrict)
	@JoinColumn({ name: "parentTaskId" })
	parentTask?: Task;

	@Column({ type: "date", nullable: true })
	completedOn!: string | null;

	@Column({ type: "text", nullable: true })
	description!: string | null;

	@Column(linkId)
	taskTypeId!: string | null;

	@ManyToOne(() => TaskType, restrict)
	@JoinColumn({ name: "taskTypeId" })
	taskType?: TaskType;
}

// A task another task waits for.
@Entity("task_dependencies")
@Index("IDX_task_dependencies_company_parent", ["companyId", "parentId"])
export class TaskDependency extends Child {
	@ManyToOne(() => Task, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Task;

	@Column({ type: "uuid" })
	taskId!: string;

	@ManyToOne(() => Task, restrict)
	@JoinColumn({ name: "taskId" })
	task?: Task;
}

@Entity("activity_types")
@Index("IDX_activity_types_company_name", ["companyId", "name"], { unique: true })
export class ActivityType extends Master {
	@Column({ ...moneyColumn }) costingRate!: Decimal;
	@Column({ ...moneyColumn }) billingRate!: Decimal;

	@Column({ default: false })
	disabled!: boolean;
}

// An employee's (or, without one, the default) hourly rates for an activity type.
@Entity("activity_costs")
@Index("IDX_activity_costs_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_activity_costs_company_type", ["companyId", "activityTypeId"])
export class ActivityCost extends Master {
	@Column({ type: "uuid" })
	activityTypeId!: string;

	@ManyToOne(() => ActivityType, restrict)
	@JoinColumn({ name: "activityTypeId" })
	activityType?: ActivityType;

	@Column(linkId)
	employeeId!: string | null;

	@ManyToOne(() => Employee, restrict)
	@JoinColumn({ name: "employeeId" })
	employee?: Employee;

	@Column({ ...moneyColumn }) costingRate!: Decimal;
	@Column({ ...moneyColumn }) billingRate!: Decimal;
}

// Stock operations masters.

// How much of an item a warehouse can hold, and in which order receipts fill the warehouses.
@Entity("putaway_rules")
@Index("IDX_putaway_rules_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_putaway_rules_company_item_warehouse", ["companyId", "itemId", "warehouseId"], { unique: true })
export class PutawayRule extends Master {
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

	@Column({ ...moneyColumn }) capacity!: Decimal;

	@Column({ type: "uuid" })
	uomId!: string;

	@ManyToOne(() => Uom, restrict)
	@JoinColumn({ name: "uomId" })
	uom?: Uom;

	@Column(factorColumn) conversionFactor!: Decimal;

	// Capacity in stock units.
	@Column({ ...moneyColumn }) stockCapacity!: Decimal;

	@Column({ type: "int", default: 1 })
	priority!: number;

	@Column({ default: false })
	disable!: boolean;
}

// Banking masters (accounts).

@Entity("banks")
@Index("IDX_banks_company_name", ["companyId", "name"], { unique: true })
export class Bank extends Master {
	@Column(nullable)
	swiftNumber!: string | null;
}

// A company bank account, posting to its ledger account of type Bank.
@Entity("bank_accounts")
@Index("IDX_bank_accounts_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_bank_accounts_company_account", ["companyId", "accountId"])
export class BankAccount extends Master {
	@Column()
	accountName!: string;

	@Column({ type: "uuid" })
	bankId!: string;

	@ManyToOne(() => Bank, restrict)
	@JoinColumn({ name: "bankId" })
	bank?: Bank;

	@Column({ type: "uuid" })
	accountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "accountId" })
	account?: Account;

	@Column(nullable)
	bankAccountNo!: string | null;

	@Column(nullable)
	iban!: string | null;

	@Column({ default: false })
	isDefault!: boolean;

	@Column({ default: false })
	disabled!: boolean;
}

// Manufacturing (extended) masters.

// An item that can stand in for another in manufacturing (both ways when two-way).
@Entity("item_alternatives")
@Index("IDX_item_alternatives_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_item_alternatives_company_item", ["companyId", "itemId"])
export class ItemAlternative extends Master {
	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column({ type: "uuid" })
	alternativeItemId!: string;

	@ManyToOne(() => Item, restrict)
	@JoinColumn({ name: "alternativeItemId" })
	alternativeItem?: Item;

	@Column({ default: false })
	twoWay!: boolean;
}

// A workstation stopped, from when to when (blank: still down), and why.
@Entity("downtime_entries")
@Index("IDX_downtime_entries_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_downtime_entries_company_workstation", ["companyId", "workstationId"])
export class DowntimeEntry extends Master {
	@Column({ type: "uuid" })
	workstationId!: string;

	@ManyToOne(() => Workstation, restrict)
	@JoinColumn({ name: "workstationId" })
	workstation?: Workstation;

	@Column(linkId)
	operatorId!: string | null;

	@ManyToOne(() => Employee, restrict)
	@JoinColumn({ name: "operatorId" })
	operator?: Employee;

	@Column({ type: "timestamptz" }) fromTime!: Date;
	@Column({ type: "timestamptz", nullable: true }) toTime!: Date | null;

	@Column({ default: "Other" })
	stopReason!: string;

	@Column({ type: "text", nullable: true })
	remarks!: string | null;

	// Minutes down (to now while open).
	@Column({ ...moneyColumn }) downtime!: Decimal;
}

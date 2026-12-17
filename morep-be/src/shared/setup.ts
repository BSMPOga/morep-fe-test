import { z } from "zod";
import { bankAccountSchema, bankSchema } from "./banking";
import { paymentTermSchema, paymentTermsTemplateSchema } from "./payment-terms";
import { customDocTypeSchema, customFieldSchema } from "./customization";
import { notificationSchema } from "./notifications";
import { userPermissionSchema } from "./user-permissions";
import { workflowActionSchema, workflowSchema, workflowStateSchema } from "./workflow";
import type { Resource } from "./permissions";

// Masters built by the setup module. Each doctype keeps ERPNext's name and the module that owns it in ERPNext, and
// that module is the permission resource (an Item needs stock rights, a Customer selling rights).
export const MASTER_DOCTYPES = {
	Account: { resource: "accounts", slug: "account" },
	"Cost Center": { resource: "accounts", slug: "cost-center" },
	"Fiscal Year": { resource: "accounts", slug: "fiscal-year" },
	"Sales Taxes and Charges Template": { resource: "accounts", slug: "sales-taxes-and-charges-template" },
	"Purchase Taxes and Charges Template": {
		resource: "accounts",
		slug: "purchase-taxes-and-charges-template",
	},
	"Item Tax Template": { resource: "accounts", slug: "item-tax-template" },
	UOM: { resource: "setup", slug: "uom" },
	"Item Group": { resource: "setup", slug: "item-group" },
	Warehouse: { resource: "stock", slug: "warehouse" },
	"Price List": { resource: "stock", slug: "price-list" },
	Item: { resource: "stock", slug: "item" },
	"Item Price": { resource: "stock", slug: "item-price" },
	Customer: { resource: "selling", slug: "customer" },
	Supplier: { resource: "buying", slug: "supplier" },
	"Supplier Group": { resource: "buying", slug: "supplier-group" },
	"Customer Group": { resource: "selling", slug: "customer-group" },
	"Pricing Rule": { resource: "selling", slug: "pricing-rule" },
	"Currency Exchange": { resource: "accounts", slug: "currency-exchange" },
	"Asset Category": { resource: "assets", slug: "asset-category" },
	Location: { resource: "assets", slug: "location" },
	Employee: { resource: "setup", slug: "employee" },
	"Asset Maintenance Team": { resource: "assets", slug: "asset-maintenance-team" },
	"Asset Maintenance": { resource: "assets", slug: "asset-maintenance" },
	Batch: { resource: "stock", slug: "batch" },
	"Serial No": { resource: "stock", slug: "serial-no" },
	Workstation: { resource: "manufacturing", slug: "workstation" },
	Operation: { resource: "manufacturing", slug: "operation" },
	Routing: { resource: "manufacturing", slug: "routing" },
	Project: { resource: "projects", slug: "project" },
	Task: { resource: "projects", slug: "task" },
	"Activity Type": { resource: "projects", slug: "activity-type" },
	"Activity Cost": { resource: "projects", slug: "activity-cost" },
	"Quality Inspection Parameter": { resource: "stock", slug: "quality-inspection-parameter" },
	"Quality Inspection Template": { resource: "stock", slug: "quality-inspection-template" },
	"Putaway Rule": { resource: "stock", slug: "putaway-rule" },
	"Payment Term": { resource: "accounts", slug: "payment-term" },
	"Payment Terms Template": { resource: "accounts", slug: "payment-terms-template" },
	Bank: { resource: "accounts", slug: "bank" },
	"Project Type": { resource: "projects", slug: "project-type" },
	"Task Type": { resource: "projects", slug: "task-type" },
	"Project Template": { resource: "projects", slug: "project-template" },
	"Project Update": { resource: "projects", slug: "project-update" },
	"Expense Claim Type": { resource: "projects", slug: "expense-claim-type" },
	"Workstation Type": { resource: "manufacturing", slug: "workstation-type" },
	"Item Alternative": { resource: "stock", slug: "item-alternative" },
	"Plant Floor": { resource: "manufacturing", slug: "plant-floor" },
	"Downtime Entry": { resource: "manufacturing", slug: "downtime-entry" },
	"Bank Account": { resource: "accounts", slug: "bank-account" },
	// Frappe's workflow masters, administered with the users and roles.
	Workflow: { resource: "core", slug: "workflow" },
	"Workflow State": { resource: "core", slug: "workflow-state" },
	"Workflow Action": { resource: "core", slug: "workflow-action" },
	"User Permission": { resource: "core", slug: "user-permission" },
	// Customization (docs/modules/customization.md).
	"Custom Field": { resource: "core", slug: "custom-field" },
	"Custom DocType": { resource: "core", slug: "custom-doctype" },
	// Notifications (docs/modules/notifications.md).
	Notification: { resource: "core", slug: "notification" },
} as const satisfies Record<string, { resource: Resource; slug: string }>;

export type MasterDoctype = keyof typeof MASTER_DOCTYPES;

export const ROOT_TYPES = ["Asset", "Liability", "Equity", "Income", "Expense"] as const;
export const ACCOUNT_TYPES = [
	"Accumulated Depreciation",
	"Asset Received But Not Billed",
	"Bank",
	"Capital Work in Progress",
	"Cash",
	"Chargeable",
	"Cost of Goods Sold",
	"Current Asset",
	"Current Liability",
	"Depreciation",
	"Direct Expense",
	"Direct Income",
	"Equity",
	"Expense Account",
	"Expenses Included In Asset Valuation",
	"Expenses Included In Valuation",
	"Fixed Asset",
	"Income Account",
	"Indirect Expense",
	"Indirect Income",
	"Payable",
	"Receivable",
	"Round Off",
	"Stock",
	"Stock Adjustment",
	"Stock Delivered But Not Billed",
	"Stock Received But Not Billed",
	"Tax",
	"Temporary",
] as const;
export const CHARGE_TYPES = [
	"Actual",
	"On Net Total",
	"On Previous Row Amount",
	"On Previous Row Total",
] as const;

// Rates and amounts travel as strings, like the ledgers, so no float touches them.
const decimal = z.string().regex(/^\d+(\.\d{1,4})?$/, "Enter a number with up to 4 decimal places");
const name = z.string().trim().min(1).max(140);
// Links are the linked row's id. Names can change; ids never do.
const id = z.uuid();
const link = id
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
const text = z
	.string()
	.trim()
	.max(500)
	.nullish()
	.transform((value) => value || null);
const currency = z.string().regex(/^[A-Z]{3}$/, "Enter a 3-letter ISO currency code");

export const accountSchema = z.object({
	accountName: name,
	accountNumber: z
		.string()
		.trim()
		.max(20)
		.nullish()
		.transform((value) => value || null),
	parentAccountId: link,
	isGroup: z.boolean().default(false),
	accountType: z
		.enum(ACCOUNT_TYPES)
		.nullish()
		.transform((value) => value ?? null),
	currency: currency.nullish().transform((value) => value ?? null),
	taxRate: decimal.nullish().transform((value) => value ?? null),
	frozen: z.boolean().default(false),
	disabled: z.boolean().default(false),
});

export const costCenterSchema = z.object({
	costCenterName: name,
	parentCostCenterId: link,
	isGroup: z.boolean().default(false),
	disabled: z.boolean().default(false),
});

export const fiscalYearSchema = z.object({
	year: name,
	startDate: z.iso.date(),
	endDate: z.iso.date(),
	isShortYear: z.boolean().default(false),
	disabled: z.boolean().default(false),
});

export const uomSchema = z.object({
	uomName: name,
	mustBeWholeNumber: z.boolean().default(false),
	enabled: z.boolean().default(true),
});

export const itemGroupSchema = z.object({
	itemGroupName: name,
	parentItemGroupId: link,
	isGroup: z.boolean().default(false),
});

export const warehouseSchema = z.object({
	warehouseName: name,
	parentWarehouseId: link,
	isGroup: z.boolean().default(false),
	warehouseType: z
		.enum(["Transit"])
		.nullish()
		.transform((value) => value ?? null),
	disabled: z.boolean().default(false),
});

export const priceListSchema = z.object({
	priceListName: name,
	currency,
	buying: z.boolean().default(false),
	selling: z.boolean().default(false),
	enabled: z.boolean().default(true),
});

export const itemSchema = z.object({
	itemCode: name,
	// Blank takes the item code, as ERPNext does.
	itemName: name.nullish().transform((value) => value ?? undefined),
	itemGroupId: id,
	stockUomId: id,
	isStockItem: z.boolean().default(true),
	isSalesItem: z.boolean().default(true),
	isPurchaseItem: z.boolean().default(true),
	description: text,
	defaultWarehouseId: link,
	itemTaxTemplateId: link,
	disabled: z.boolean().default(false),
	uoms: z.array(z.object({ uomId: id, conversionFactor: decimal })).default([]),
	// A fixed asset item is bought as an asset of its category, never kept in stock.
	isFixedAsset: z.boolean().default(false),
	assetCategoryId: link,
	// Batches and serial numbers (stock items only).
	hasBatchNo: z.boolean().default(false),
	// A receipt without a batch makes a new one, named from the batch number series.
	createNewBatch: z.boolean().default(false),
	batchNumberSeries: z
		.string()
		.trim()
		.max(140)
		.nullish()
		.transform((value) => value || null),
	hasExpiryDate: z.boolean().default(false),
	shelfLifeInDays: z.preprocess(
		(value) => (value === "" || value == null ? null : typeof value === "string" ? Number(value) : value),
		z.number().int().min(0).nullable(),
	),
	hasSerialNo: z.boolean().default(false),
	// A receipt without serial numbers makes them from this series.
	serialNoSeries: z
		.string()
		.trim()
		.max(140)
		.nullish()
		.transform((value) => value || null),
	// Quality inspection before a purchase or delivery is submitted, with the template its inspections start from.
	inspectionRequiredBeforePurchase: z.boolean().default(false),
	inspectionRequiredBeforeDelivery: z.boolean().default(false),
	qualityInspectionTemplateId: link,
	// What one stock unit weighs, for packing slips.
	weightPerUnit: decimal
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
	weightUomId: link,
	// Only read when the item is created: makes an Item Price in Standard Selling, as ERPNext does.
	standardRate: decimal.nullish(),
});

export const itemPriceSchema = z.object({
	itemId: id,
	priceListId: id,
	uomId: link,
	rate: decimal,
});

const partySchema = {
	defaultCurrency: currency.nullish().transform((value) => value ?? null),
	defaultPriceListId: link,
	taxId: text,
	email: z
		.email()
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
	phone: text,
	disabled: z.boolean().default(false),
	// The schedule its quotations, orders and invoices take when they name no template.
	paymentTermsTemplateId: link,
};

export const customerSchema = z.object({
	customerName: name,
	customerType: z.enum(["Company", "Individual", "Partnership"]).default("Company"),
	...partySchema,
	customerGroupId: link,
	// Overrides the company's default receivable account.
	receivableAccountId: link,
	// 0 or blank: no limit of its own (the customer group's applies).
	creditLimit: decimal.nullish().transform((value) => value ?? null),
	// Skips the credit limit check on sales orders, as ERPNext's bypass does.
	bypassCreditLimitCheck: z.boolean().default(false),
});

export const customerGroupSchema = z.object({
	customerGroupName: name,
	parentCustomerGroupId: link,
	isGroup: z.boolean().default(false),
	creditLimit: decimal.nullish().transform((value) => value ?? null),
});

const optionalDate = z.iso
	.date()
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);

// A price discount rule (ERPNext's Pricing Rule, price discounts only).
export const pricingRuleSchema = z.object({
	title: name,
	applyOn: z.enum(["Item Code", "Item Group"]),
	items: z.array(z.object({ itemId: link, itemGroupId: link })).min(1, "Add at least one item or item group"),
	applicableFor: z
		.enum(["Customer", "Customer Group"])
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
	customerId: link,
	customerGroupId: link,
	minQty: decimal.nullish().transform((value) => value ?? null),
	maxQty: decimal.nullish().transform((value) => value ?? null),
	validFrom: optionalDate,
	validUpto: optionalDate,
	priority: z
		.number()
		.int()
		.min(0)
		.nullish()
		.transform((value) => value ?? null),
	rateOrDiscount: z.enum(["Rate", "Discount Percentage", "Discount Amount"]),
	rate: decimal.nullish().transform((value) => value ?? null),
	discountPercentage: decimal.nullish().transform((value) => value ?? null),
	discountAmount: decimal.nullish().transform((value) => value ?? null),
	disabled: z.boolean().default(false),
});

export const currencyExchangeSchema = z.object({
	date: z.iso.date(),
	fromCurrency: currency,
	toCurrency: currency,
	exchangeRate: z.string().regex(/^\d+(\.\d{1,9})?$/, "Enter a rate with up to 9 decimal places"),
	forBuying: z.boolean().default(true),
	forSelling: z.boolean().default(true),
});

// The company's preferences (user decision): where exchange rates come from, and whether customer credit limits are
// enforced. Sales order approval moved to the Sales Order Approval workflow. A change sends only the fields it changes.
export const EXCHANGE_RATE_SOURCES = ["Manual", "Currency Exchange"] as const;
export const preferencesSchema = z
	.object({
		exchangeRateSource: z.enum(EXCHANGE_RATE_SOURCES),
		enforceCreditLimit: z.boolean(),
	})
	.partial();
export type PreferencesInput = z.infer<typeof preferencesSchema>;

export const supplierSchema = z.object({
	supplierName: name,
	supplierType: z.enum(["Company", "Individual", "Partnership"]).default("Company"),
	...partySchema,
	supplierGroupId: link,
	// The country's name, as ERPNext's Country link stores it.
	country: z
		.string()
		.trim()
		.max(140)
		.nullish()
		.transform((value) => value || null),
	// Overrides the company's default payable account for this supplier.
	payableAccountId: link,
	onHold: z.boolean().default(false),
	holdType: z
		.enum(["All", "Invoices", "Payments"])
		.nullish()
		.transform((value) => value ?? null),
	releaseDate: z.iso
		.date()
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
});

export const supplierGroupSchema = z.object({
	supplierGroupName: name,
	parentSupplierGroupId: link,
	isGroup: z.boolean().default(false),
});

const taxRow = {
	chargeType: z.enum(CHARGE_TYPES),
	accountHeadId: id,
	description: text,
	rate: decimal.nullish().transform((value) => value ?? null),
	taxAmount: decimal.nullish().transform((value) => value ?? null),
	rowId: z
		.number()
		.int()
		.positive()
		.nullish()
		.transform((value) => value ?? null),
	includedInPrintRate: z.boolean().default(false),
	costCenterId: link,
};

export const salesTaxTemplateSchema = z.object({
	title: name,
	isDefault: z.boolean().default(false),
	disabled: z.boolean().default(false),
	taxes: z.array(z.object(taxRow)).default([]),
});

export const purchaseTaxTemplateSchema = z.object({
	title: name,
	isDefault: z.boolean().default(false),
	disabled: z.boolean().default(false),
	taxes: z
		.array(
			z.object({
				...taxRow,
				category: z.enum(["Total", "Valuation", "Valuation and Total"]).default("Total"),
				addDeductTax: z.enum(["Add", "Deduct"]).default("Add"),
			}),
		)
		.default([]),
});

export const itemTaxTemplateSchema = z.object({
	title: name,
	disabled: z.boolean().default(false),
	taxes: z.array(z.object({ taxTypeId: id, taxRate: decimal })).default([]),
});

const depreciationMethod = z
	.enum(["Straight Line", "Written Down Value", "Double Declining Balance"])
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
// A whole number, or a form's text of one; blank is null.
const count = z.preprocess(
	(value) => (value === "" || value == null ? null : typeof value === "string" ? Number(value) : value),
	z.number().int().min(0).nullable(),
);

// ERPNext's Asset Category, with one company's accounts and the depreciation its assets start with.
export const assetCategorySchema = z.object({
	assetCategoryName: name,
	fixedAssetAccountId: id,
	// Blank: the company's default accumulated depreciation and depreciation expense accounts.
	accumulatedDepreciationAccountId: link,
	depreciationExpenseAccountId: link,
	nonDepreciableCategory: z.boolean().default(false),
	depreciationMethod,
	totalNumberOfDepreciations: count,
	frequencyOfDepreciation: count,
	// Bought assets go to Capital Work in Progress until the asset is submitted.
	enableCwipAccounting: z.boolean().default(false),
	// Blank: the company's CWIP account.
	capitalWorkInProgressAccountId: link,
});

export const locationSchema = z.object({
	locationName: name,
	parentLocationId: link,
	isGroup: z.boolean().default(false),
});

// A person assets are issued to. HR is deferred, so this keeps only what assets need.
export const employeeSchema = z.object({
	firstName: name,
	lastName: text,
	status: z.enum(["Active", "Inactive", "Left"]).default("Active"),
	userId: link,
	designation: text,
});

export const assetMaintenanceTeamSchema = z.object({
	maintenanceTeamName: name,
	// A user of the company, who must be on the team.
	maintenanceManagerId: link,
	members: z.array(z.object({ userId: id, roleId: id })).min(1, "Add at least one team member"),
});

export const MAINTENANCE_PERIODICITIES = [
	"Daily",
	"Weekly",
	"Monthly",
	"Quarterly",
	"Half-yearly",
	"Yearly",
	"2 Yearly",
	"3 Yearly",
] as const;

// The maintenance plan of one asset: recurring tasks, each assigned to a member of the team.
export const assetMaintenanceSchema = z.object({
	assetId: id,
	assetMaintenanceTeamId: id,
	tasks: z
		.array(
			z.object({
				// A saved task keeps its id, so its maintenance logs stay linked.
				id: id.nullish().transform((value) => value ?? undefined),
				maintenanceTask: name,
				maintenanceType: z.enum(["Preventive Maintenance", "Calibration"]).default("Preventive Maintenance"),
				maintenanceStatus: z.enum(["Planned", "Overdue", "Cancelled"]).default("Planned"),
				startDate: z.iso.date(),
				endDate: optionalDate,
				periodicity: z.enum(MAINTENANCE_PERIODICITIES),
				assignToId: link,
				nextDueDate: optionalDate,
				lastCompletionDate: optionalDate,
				certificateRequired: z.boolean().default(false),
				description: text,
			}),
		)
		.min(1, "Add at least one maintenance task"),
});

const optionalIsoDate = z.iso
	.date()
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);

export const batchSchema = z.object({
	batchId: name,
	itemId: id,
	// Blank: today.
	manufacturingDate: optionalIsoDate,
	// Blank: the manufacturing date plus the item's shelf life.
	expiryDate: optionalIsoDate,
	description: text,
	disabled: z.boolean().default(false),
});

// Serial numbers are usually made by receipts; their warehouse and status follow the stock ledger.
export const serialNoSchema = z.object({
	serialNo: name,
	itemId: id,
	description: text,
});

const rate = decimal
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);

// A place where operations run, and what an hour there costs.
const clock = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, "Enter a time as HH:MM");

export const workstationTypeSchema = z.object({
	workstationType: name,
	hourRateElectricity: rate,
	hourRateConsumable: rate,
	hourRateRent: rate,
	hourRateLabour: rate,
	description: text,
});

export const workstationSchema = z.object({
	workstationName: name,
	// Blank hour rates take the type's.
	workstationTypeId: link,
	plantFloorId: link,
	hourRateElectricity: rate,
	hourRateConsumable: rate,
	hourRateRent: rate,
	hourRateLabour: rate,
	productionCapacity: z.preprocess(
		(value) => (value === "" || value == null ? 1 : typeof value === "string" ? Number(value) : value),
		z.number().int().min(1),
	),
	// When it works each day (none: all day), for capacity planning.
	workingHours: z.array(z.object({ startTime: clock, endTime: clock })).default([]),
});

export const operationSchema = z.object({
	operationName: name,
	workstationId: link,
	description: text,
	// An operation made of smaller ones: its time is theirs.
	subOperations: z.array(z.object({ operationId: id, timeInMins: decimal })).default([]),
});

// An item that can stand in for another in manufacturing (both ways when two-way).
export const itemAlternativeSchema = z.object({
	itemId: id,
	alternativeItemId: id,
	twoWay: z.boolean().default(false),
});

export const plantFloorSchema = z.object({ floorName: name, warehouseId: link });

export const STOP_REASONS = [
	"Excessive machine set up time",
	"Unplanned machine maintenance",
	"On-machine press checks",
	"Machine operator errors",
	"Machine malfunction",
	"Electricity down",
	"Other",
] as const;

const instant = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/, "Enter a date and time");

export const downtimeEntrySchema = z.object({
	workstationId: id,
	operatorId: link,
	fromTime: instant,
	// Blank: still down.
	toTime: instant
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
	stopReason: z.enum(STOP_REASONS).default("Other"),
	remarks: text,
});

export const routingSchema = z.object({
	routingName: name,
	disabled: z.boolean().default(false),
	operations: z
		.array(
			z.object({
				operationId: id,
				workstationId: link,
				timeInMins: decimal,
				sequenceId: z.preprocess(
					(value) =>
						value === "" || value == null ? null : typeof value === "string" ? Number(value) : value,
					z.number().int().min(1).nullable(),
				),
			}),
		)
		.min(1, "Add at least one operation"),
});

const isoDate = z.iso
	.date()
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);

export const PERCENT_COMPLETE_METHODS = [
	"Manual",
	"Task Completion",
	"Task Progress",
	"Task Weight",
] as const;

export const projectSchema = z.object({
	projectName: name,
	status: z.enum(["Open", "Completed", "Cancelled"]).default("Open"),
	priority: z.enum(["Low", "Medium", "High"]).default("Medium"),
	percentCompleteMethod: z.enum(PERCENT_COMPLETE_METHODS).default("Task Completion"),
	// Typed for the Manual method.
	percentComplete: rate,
	expectedStartDate: isoDate,
	expectedEndDate: isoDate,
	customerId: link,
	costCenterId: link,
	estimatedCosting: rate,
	notes: text,
	projectTypeId: link,
	// Read when the project is created: its tasks are made from the template.
	projectTemplateId: link,
	// The system users working on the project.
	users: z.array(z.object({ userId: id })).default([]),
	// Ask the users for their progress (a Project Update) at this frequency.
	collectProgress: z.boolean().default(false),
	frequency: z.enum(["Daily", "Weekly"]).default("Daily"),
	message: text,
});

export const projectTypeSchema = z.object({ projectType: name, description: text });

export const taskTypeSchema = z.object({ taskType: name, weight: rate, description: text });

const days = z.preprocess(
	(value) => (value === "" || value == null ? 0 : typeof value === "string" ? Number(value) : value),
	z.number().int().min(0),
);

// Tasks a new project starts with, dated from its expected start.
export const projectTemplateSchema = z.object({
	templateName: name,
	projectTypeId: link,
	tasks: z
		.array(
			z.object({
				subject: name,
				start: days,
				duration: days,
				taskWeight: rate,
				taskTypeId: link,
				description: text,
				// An earlier row this task depends on (its number).
				dependsOnRow: z.preprocess(
					(value) =>
						value === "" || value == null ? null : typeof value === "string" ? Number(value) : value,
					z.number().int().min(1).nullable(),
				),
			}),
		)
		.min(1, "Add at least one task"),
});

// What each user reports on a project, on a date.
export const projectUpdateSchema = z.object({
	projectId: id,
	date: z.iso.date(),
	users: z
		.array(
			z.object({
				userId: id,
				progress: z
					.string()
					.trim()
					.max(4000)
					.nullish()
					.transform((value) => value || null),
			}),
		)
		.default([]),
});

export const expenseClaimTypeSchema = z.object({
	expenseType: name,
	defaultAccountId: id,
	description: text,
});

export const TASK_STATUSES = ["Open", "Working", "Pending Review", "Completed", "Cancelled"] as const;

export const taskSchema = z.object({
	subject: name,
	projectId: link,
	status: z.enum(TASK_STATUSES).default("Open"),
	priority: z.enum(["Low", "Medium", "High", "Urgent"]).default("Medium"),
	expStartDate: isoDate,
	expEndDate: isoDate,
	expectedTime: rate,
	progress: rate,
	taskWeight: rate,
	isGroup: z.boolean().default(false),
	parentTaskId: link,
	completedOn: isoDate,
	description: text,
	taskTypeId: link,
	dependsOn: z.array(z.object({ taskId: id })).default([]),
});

export const activityTypeSchema = z.object({
	activityType: name,
	costingRate: rate,
	billingRate: rate,
	disabled: z.boolean().default(false),
});

export const activityCostSchema = z.object({
	activityTypeId: id,
	// Blank: the activity type's default cost.
	employeeId: link,
	costingRate: rate,
	billingRate: rate,
});

// Acceptance limits may be below zero (a temperature).
const signed = z
	.string()
	.regex(/^-?\d+(\.\d{1,6})?$/, "Enter a number")
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);

export const qualityInspectionParameterSchema = z.object({ parameter: name, description: text });

export const qualityInspectionTemplateSchema = z.object({
	templateName: name,
	parameters: z
		.array(
			z.object({
				parameterId: id,
				numeric: z.boolean().default(true),
				minValue: signed,
				maxValue: signed,
				// The expected text of a non-numeric parameter.
				value: text,
			}),
		)
		.min(1, "Add at least one parameter"),
});

// Where received stock of an item goes, by priority, up to each warehouse's capacity.
export const putawayRuleSchema = z.object({
	itemId: id,
	warehouseId: id,
	capacity: decimal,
	// Blank: the item's stock UOM.
	uomId: link,
	priority: z.preprocess(
		(value) => (value === "" || value == null ? 1 : typeof value === "string" ? Number(value) : value),
		z.number().int(),
	),
	disable: z.boolean().default(false),
});

export const masterSchemas = {
	Account: accountSchema,
	"Cost Center": costCenterSchema,
	"Fiscal Year": fiscalYearSchema,
	"Sales Taxes and Charges Template": salesTaxTemplateSchema,
	"Purchase Taxes and Charges Template": purchaseTaxTemplateSchema,
	"Item Tax Template": itemTaxTemplateSchema,
	UOM: uomSchema,
	"Item Group": itemGroupSchema,
	Warehouse: warehouseSchema,
	"Price List": priceListSchema,
	Item: itemSchema,
	"Item Price": itemPriceSchema,
	Customer: customerSchema,
	Supplier: supplierSchema,
	"Supplier Group": supplierGroupSchema,
	"Customer Group": customerGroupSchema,
	"Pricing Rule": pricingRuleSchema,
	"Currency Exchange": currencyExchangeSchema,
	"Asset Category": assetCategorySchema,
	Location: locationSchema,
	Employee: employeeSchema,
	"Asset Maintenance Team": assetMaintenanceTeamSchema,
	"Asset Maintenance": assetMaintenanceSchema,
	Batch: batchSchema,
	"Serial No": serialNoSchema,
	Workstation: workstationSchema,
	Operation: operationSchema,
	Routing: routingSchema,
	Project: projectSchema,
	Task: taskSchema,
	"Activity Type": activityTypeSchema,
	"Project Type": projectTypeSchema,
	"Task Type": taskTypeSchema,
	"Project Template": projectTemplateSchema,
	"Project Update": projectUpdateSchema,
	"Expense Claim Type": expenseClaimTypeSchema,
	"Workstation Type": workstationTypeSchema,
	"Item Alternative": itemAlternativeSchema,
	"Plant Floor": plantFloorSchema,
	"Downtime Entry": downtimeEntrySchema,
	"Activity Cost": activityCostSchema,
	"Quality Inspection Parameter": qualityInspectionParameterSchema,
	"Quality Inspection Template": qualityInspectionTemplateSchema,
	"Putaway Rule": putawayRuleSchema,
	"Payment Term": paymentTermSchema,
	"Payment Terms Template": paymentTermsTemplateSchema,
	Bank: bankSchema,
	"Bank Account": bankAccountSchema,
	Workflow: workflowSchema,
	"Workflow State": workflowStateSchema,
	"Workflow Action": workflowActionSchema,
	"User Permission": userPermissionSchema,
	"Custom Field": customFieldSchema,
	"Custom DocType": customDocTypeSchema,
	Notification: notificationSchema,
} as const satisfies Record<MasterDoctype, z.ZodType>;

// The company's profile and defaults. Name and abbreviation are fixed after registration, like ERPNext's rename rule.
export const COMPANY_DEFAULT_ACCOUNTS = [
	"defaultBankAccountId",
	"defaultCashAccountId",
	"defaultReceivableAccountId",
	"defaultPayableAccountId",
	"defaultIncomeAccountId",
	"defaultExpenseAccountId",
	"defaultInventoryAccountId",
	"stockAdjustmentAccountId",
	"stockReceivedButNotBilledId",
	"roundOffAccountId",
	"writeOffAccountId",
	"exchangeGainLossAccountId",
	"accumulatedDepreciationAccountId",
	"depreciationExpenseAccountId",
	"disposalAccountId",
	"capitalWorkInProgressAccountId",
	"assetReceivedButNotBilledId",
	"defaultOperatingCostAccountId",
] as const;

export const companySchema = z.object({
	currency,
	taxId: text,
	phone: text,
	email: z
		.email()
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
	website: text,
	costCenterId: link,
	roundOffCostCenterId: link,
	defaultBankAccountId: link,
	defaultCashAccountId: link,
	defaultReceivableAccountId: link,
	defaultPayableAccountId: link,
	defaultIncomeAccountId: link,
	defaultExpenseAccountId: link,
	defaultInventoryAccountId: link,
	stockAdjustmentAccountId: link,
	stockReceivedButNotBilledId: link,
	roundOffAccountId: link,
	writeOffAccountId: link,
	exchangeGainLossAccountId: link,
	accumulatedDepreciationAccountId: link,
	depreciationExpenseAccountId: link,
	// Gain/Loss on Asset Disposal.
	disposalAccountId: link,
	capitalWorkInProgressAccountId: link,
	assetReceivedButNotBilledId: link,
	// Credited with a manufacture's operating cost.
	defaultOperatingCostAccountId: link,
	// Where depreciation of assets without a cost center of their own is booked.
	depreciationCostCenterId: link,
});

export type CompanyInput = z.infer<typeof companySchema>;

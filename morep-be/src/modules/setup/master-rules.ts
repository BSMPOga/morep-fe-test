import { BusinessRuleException } from "../../common/errors";

import { UserRole } from "../roles/entities/user-role.entity";
import type { MasterDoctype } from "../../shared";
import Decimal from "decimal.js";
import { randomUUID } from "node:crypto";
import { EntityManager, EntityTarget, Not } from "typeorm";
import { Company } from "../company/entities/company.entity";
import { Asset, AssetMaintenance, AssetMaintenanceTask } from "../assets/entities/assets.entity";
import { maintenancePlanRules } from "../assets/maintenance";
import { projectRules } from "../projects/projects-rules";
import { stockOperationsRules } from "../stock-operations/stock-operations-rules";
import { paymentTermsRules } from "../accounts/payment-terms-rules";
import { bankingRules } from "../accounts/banking-rules";
import { manufacturingRules } from "../manufacturing/manufacturing-rules";
import { userPermissionRules } from "../roles/user-permission-rules";
import { customizationRules } from "../customization/customization-rules";
import { notificationRules } from "../notifications/notification-rules";
import { workflowRules } from "../workflow/workflow-rules";
import { Role } from "../roles/entities/role.entity";
import { reportTypeOf } from "./company-defaults";
import {
	Account,
	CostCenter,
	Customer,
	FiscalYear,
	Item,
	ItemGroup,
	ItemPrice,
	ItemTaxRow,
	ItemTaxTemplate,
	ItemUom,
	PriceList,
	PurchaseTaxRow,
	PurchaseTaxTemplate,
	SalesTaxRow,
	SalesTaxTemplate,
	Supplier,
	SupplierGroup,
	CustomerGroup,
	PricingRule,
	PricingRuleDetail,
	CurrencyExchange,
	Uom,
	Warehouse,
	AssetCategory,
	Location,
	Employee,
	AssetMaintenanceTeam,
	AssetMaintenanceTeamMember,
	Batch,
	SerialNo,
	Workstation,
	Operation,
	Routing,
	RoutingOperation,
	OperationSubOperation,
	WorkstationType,
	WorkstationWorkingHour,
} from "./entities/masters.entity";
import { batchExpiry } from "../platform/stock-ledger.service";

// What makes each master valid, restated from ERPNext's validations. MastersService runs the generic parts (links,
// trees, delete protection) and calls these for the rest.

// Rows and inputs differ per doctype; the zod schemas and entities type them at the edges.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export interface RuleContext {
	m: EntityManager;
	company: Company;
	// The saved row when updating, undefined when creating.
	existing?: Row;
	// Who is saving it.
	actorId?: string;
}

// A table inside a master's form, kept as rows of its own table (an Item's UOMs, a template's tax rows).
export interface ChildRule {
	entity: EntityTarget<Row>;
	// Link fields of each row: field -> doctype.
	links?: Record<string, MasterDoctype>;
	// Rows keep their ids across saves (other records link to them).
	keepIds?: boolean;
}

export interface MasterRule {
	entity: EntityTarget<Row>;
	// The row's name, from the input. Recomputed on every save, so changing those fields renames the row. Links hold
	// ids, so nothing else changes.
	name(input: Row, existing?: Row): string;
	// The input field that holds the name when no column keeps it (an Item's itemCode). Filled in on update.
	nameField?: string;
	// Link fields (ids), checked to exist in the same company: field -> doctype.
	links?: Record<string, MasterDoctype>;
	// Child tables: input field -> rule.
	children?: Record<string, ChildRule>;
	// Tree masters: the field that links a row to its parent group.
	parentField?: string;
	// Fields that keep their saved value on update.
	fixed?: string[];
	validate?(ctx: RuleContext, input: Row): Promise<void>;
	afterSave?(ctx: RuleContext, row: Row, input: Row): Promise<void>;
	// Names from a naming series ("TASK" makes TASK-2026-00001) instead of `name`.
	series?: string;
	// Fields worked out when rows are read (a project's costing), added to the rows.
	computed?(m: EntityManager, rows: Row[]): Promise<void>;
	// Refuses a delete that foreign keys cannot see (a serial number the stock ledger names).
	beforeDelete?(m: EntityManager, row: Row): Promise<void>;
}

const invalid = (message: string) => new BusinessRuleException(message);

const exists = async (m: EntityManager, sql: string, params: unknown[]): Promise<boolean> =>
	(await m.query(`SELECT EXISTS (${sql}) AS found`, params))[0].found;

const glUses = (m: EntityManager, column: string, id: string) =>
	exists(m, `SELECT 1 FROM gl_entries WHERE "${column}" = $1`, [id]);

const sleUses = (m: EntityManager, column: string, id: string) =>
	exists(m, `SELECT 1 FROM stock_ledger_entries WHERE "${column}" = $1`, [id]);

const changed = (ctx: RuleContext, input: Row, field: string) =>
	ctx.existing !== undefined && ctx.existing[field] !== input[field];

// Whether the stock ledger has moved a serial number.
const serialMoved = (m: EntityManager, serial: Row) =>
	exists(m, `SELECT 1 FROM stock_ledger_entries WHERE "companyId" = $1 AND $2 = ANY("serialNos")`, [
		serial.companyId,
		serial.name,
	]);

const today = () => new Date().toISOString().slice(0, 10);

// A UOM's name, for messages.
const uomName = async (m: EntityManager, id: string) => (await m.findOneBy(Uom, { id }))?.name ?? id;

// The year after start, less a day: what a full fiscal year ends on.
function yearEnd(start: string): string {
	const date = new Date(`${start}T00:00:00Z`);
	date.setUTCFullYear(date.getUTCFullYear() + 1);
	date.setUTCDate(date.getUTCDate() - 1);
	return date.toISOString().slice(0, 10);
}

async function findLeafAccount(m: EntityManager, companyId: string, id: string, row: string) {
	const account = await m.findOne(Account, { where: { companyId, id } });
	if (!account) throw invalid(`${row}: Account does not exist`);
	if (account.isGroup) throw invalid(`${row}: ${account.name} is a group account. Select a single account.`);
	return account;
}

// ERPNext's rules for tax rows: which charge types may refer to an earlier row, and what may be included in the rate.
export async function validateTaxRows(ctx: RuleContext, rows: Row[]): Promise<void> {
	for (const [index, tax] of rows.entries()) {
		const idx = index + 1;
		const label = `Row ${idx}`;
		await findLeafAccount(ctx.m, ctx.company.id, tax.accountHeadId, label);
		const previous =
			tax.chargeType === "On Previous Row Amount" || tax.chargeType === "On Previous Row Total";
		if (!previous && tax.rowId) {
			throw invalid(
				"Can refer row only if the charge type is 'On Previous Row Amount' or 'Previous Row Total'",
			);
		}
		if (previous) {
			if (idx === 1) {
				throw invalid(
					"Cannot select charge type as 'On Previous Row Amount' or 'On Previous Row Total' for first row",
				);
			}
			if (!tax.rowId) throw invalid(`Please specify a valid Row ID for row ${idx}`);
			if (tax.rowId >= idx) {
				throw invalid(
					"Cannot refer row number greater than or equal to current row number for this Charge type",
				);
			}
		}
		if (tax.chargeType === "Actual") {
			tax.rate = null;
		}
		if (tax.includedInPrintRate) {
			if (tax.chargeType === "Actual") {
				throw invalid(`Charge of type 'Actual' in row ${idx} cannot be included in Item Rate`);
			}
			if (
				tax.chargeType === "On Previous Row Amount" &&
				!rows[(tax.rowId as number) - 1].includedInPrintRate
			) {
				throw invalid(
					`To include tax in row ${idx} in Item rate, taxes in rows ${tax.rowId} must also be included`,
				);
			}
			if (
				tax.chargeType === "On Previous Row Total" &&
				!rows.slice(0, tax.rowId as number).every((row) => row.includedInPrintRate)
			) {
				throw invalid(
					`To include tax in row ${idx} in Item rate, taxes in rows 1 - ${tax.rowId} must also be included`,
				);
			}
			if (tax.category === "Valuation") {
				throw invalid("Valuation type charges can not be marked as Inclusive");
			}
		}
	}
}

function taxTemplateRule(entity: EntityTarget<Row>, rows: EntityTarget<Row>): MasterRule {
	return {
		entity,
		name: (input) => input.title,
		children: { taxes: { entity: rows, links: { accountHeadId: "Account", costCenterId: "Cost Center" } } },
		async validate(ctx, input) {
			if (input.isDefault && input.disabled) {
				throw invalid("Disabled template must not be default template");
			}
			await validateTaxRows(ctx, input.taxes);
		},
		// Only one default template per company.
		async afterSave(ctx, row) {
			if (row.isDefault) {
				await ctx.m.update(
					entity,
					{ companyId: ctx.company.id, isDefault: true, id: Not(row.id) },
					{ isDefault: false },
				);
			}
		},
	};
}

const partyRule = (entity: EntityTarget<Row>, nameField: string): MasterRule => ({
	entity,
	name: (input) => input[nameField],
	links: { defaultPriceListId: "Price List" },
});

// Fields of a root account that may not change. Its name and number may.
const ROOT_FIXED = ["parentAccountId", "isGroup", "accountType", "currency", "taxRate", "frozen", "disabled"];

export const MASTER_RULES: Record<MasterDoctype, MasterRule> = {
	Account: {
		entity: Account,
		name: (input) =>
			input.accountNumber ? `${input.accountNumber} - ${input.accountName}` : input.accountName,
		parentField: "parentAccountId",
		fixed: ["rootType", "reportType"],
		async validate({ m, company, existing }, input) {
			if (existing && !existing.parentAccountId) {
				const before = JSON.parse(JSON.stringify(existing)) as Row;
				const after = JSON.parse(JSON.stringify({ ...existing, ...input })) as Row;
				if (ROOT_FIXED.some((field) => String(before[field]) !== String(after[field]))) {
					throw new BusinessRuleException("Root cannot be edited.");
				}
			} else {
				const parent = await m.findOneOrFail(Account, {
					where: { companyId: company.id, id: input.parentAccountId },
				});
				if (existing && parent.rootType !== existing.rootType) {
					throw invalid(`The parent account must be a ${existing.rootType} account`);
				}
				input.rootType = parent.rootType;
				input.reportType = reportTypeOf(parent.rootType);
			}
			input.currency ??= existing?.currency ?? company.currency;
			if (input.accountNumber) {
				const taken = await m.findOne(Account, {
					where: {
						companyId: company.id,
						accountNumber: input.accountNumber,
						...(existing ? { id: Not(existing.id) } : {}),
					},
				});
				if (taken)
					throw invalid(`Account Number ${input.accountNumber} already used in account ${taken.name}`);
			}
			if (existing) {
				const hasEntries = await glUses(m, "accountId", existing.id);
				if (changed({ m, company, existing }, input, "isGroup") && hasEntries) {
					throw new BusinessRuleException(
						input.isGroup
							? "Account with existing transaction can not be converted to group."
							: "Account with existing transaction cannot be converted to ledger",
					);
				}
				if (changed({ m, company, existing }, input, "currency") && hasEntries) {
					throw new BusinessRuleException(
						"Currency can not be changed after making entries using some other currency",
					);
				}
			}
		},
	},

	"Cost Center": {
		entity: CostCenter,
		name: (input) => input.costCenterName,
		parentField: "parentCostCenterId",
		async validate({ m, existing }, input) {
			if (existing && existing.isGroup !== input.isGroup && (await glUses(m, "costCenterId", existing.id))) {
				throw new BusinessRuleException(
					input.isGroup
						? "Cost Center with existing transactions can not be converted to group"
						: "Cost Center with existing transactions can not be converted to ledger",
				);
			}
		},
	},

	"Fiscal Year": {
		entity: FiscalYear,
		name: (input) => input.year,
		nameField: "year",
		fixed: ["startDate", "endDate", "isShortYear"],
		async validate({ m, company, existing }, input) {
			if (existing) return;
			if (input.startDate > input.endDate) {
				throw invalid("Year Start Date cannot be after Year End Date");
			}
			if (!input.isShortYear && input.endDate !== yearEnd(input.startDate)) {
				throw invalid("Fiscal Year End Date should be one year after Fiscal Year Start Date");
			}
			const overlap = await m
				.createQueryBuilder(FiscalYear, "fy")
				.where('fy."companyId" = :companyId', { companyId: company.id })
				.andWhere('fy."startDate" <= :end AND fy."endDate" >= :start', {
					start: input.startDate,
					end: input.endDate,
				})
				.getOne();
			if (overlap) {
				throw new BusinessRuleException(`Year start date or end date is overlapping with ${overlap.name}`);
			}
		},
	},

	"Sales Taxes and Charges Template": taxTemplateRule(SalesTaxTemplate, SalesTaxRow),
	"Purchase Taxes and Charges Template": taxTemplateRule(PurchaseTaxTemplate, PurchaseTaxRow),

	"Item Tax Template": {
		entity: ItemTaxTemplate,
		name: (input) => input.title,
		children: { taxes: { entity: ItemTaxRow, links: { taxTypeId: "Account" } } },
		async validate({ m, company }, input) {
			const seen = new Set<string>();
			for (const [index, tax] of (input.taxes as { taxTypeId: string }[]).entries()) {
				const account = await findLeafAccount(m, company.id, tax.taxTypeId, `Item Tax Row ${index + 1}`);
				const allowed = [
					"Tax",
					"Chargeable",
					"Income Account",
					"Expense Account",
					"Expenses Included In Valuation",
				];
				if (!allowed.includes(account.accountType ?? "")) {
					throw invalid(
						`Item Tax Row ${index + 1} must have account of type Tax or Income or Expense or Chargeable`,
					);
				}
				if (seen.has(tax.taxTypeId)) throw invalid(`${account.name} entered twice in Item Tax`);
				seen.add(tax.taxTypeId);
			}
		},
	},

	UOM: { entity: Uom, name: (input) => input.uomName, nameField: "uomName" },

	"Item Group": {
		entity: ItemGroup,
		name: (input) => input.itemGroupName,
		nameField: "itemGroupName",
		parentField: "parentItemGroupId",
	},

	Warehouse: {
		entity: Warehouse,
		name: (input) => input.warehouseName,
		parentField: "parentWarehouseId",
		async validate({ m, existing }, input) {
			if (!existing) return;
			if (existing.isGroup !== input.isGroup && (await sleUses(m, "warehouseId", existing.id))) {
				throw new BusinessRuleException(
					input.isGroup
						? "Warehouses with existing transaction can not be converted to group."
						: "Warehouses with existing transaction can not be converted to ledger.",
				);
			}
			if (input.disabled && !existing.disabled) {
				const [stock] = await m.query(
					`SELECT COALESCE(SUM("actualQty"), 0)::text AS qty FROM stock_ledger_entries WHERE "warehouseId" = $1`,
					[existing.id],
				);
				if (!new Decimal(stock.qty).isZero()) {
					throw new BusinessRuleException(`Warehouse ${existing.name} has stock and cannot be disabled`);
				}
			}
		},
	},

	"Price List": {
		entity: PriceList,
		name: (input) => input.priceListName,
		nameField: "priceListName",
		async validate(_ctx, input) {
			if (!input.buying && !input.selling) {
				throw invalid("Price List must be applicable for Buying or Selling");
			}
		},
	},

	Item: {
		entity: Item,
		name: (input) => input.itemCode,
		nameField: "itemCode",
		links: {
			itemGroupId: "Item Group",
			stockUomId: "UOM",
			defaultWarehouseId: "Warehouse",
			itemTaxTemplateId: "Item Tax Template",
			assetCategoryId: "Asset Category",
			qualityInspectionTemplateId: "Quality Inspection Template",
			weightUomId: "UOM",
		},
		children: { uoms: { entity: ItemUom, links: { uomId: "UOM" } } },
		async validate({ m, company, existing }, input) {
			input.itemName ??= existing?.itemName ?? input.itemCode;
			if (input.isFixedAsset) {
				if (input.isStockItem) throw invalid("Fixed Asset Item must be a non-stock item.");
				if (!input.assetCategoryId) throw invalid("Asset Category is mandatory for Fixed Asset item");
				if (existing && (await sleUses(m, "itemId", existing.id))) {
					throw invalid("Cannot be a fixed asset item as Stock Ledger is created.");
				}
			} else if (existing?.isFixedAsset && (await m.existsBy(Asset, { itemId: existing.id }))) {
				throw new BusinessRuleException(
					'"Is Fixed Asset" cannot be unchecked, as Asset record exists against the item',
				);
			}
			// Batches and serial numbers are for stock items; a new batch needs batches, expiry dates need batches.
			if (!input.isStockItem && (input.hasBatchNo || input.hasSerialNo)) {
				throw invalid("The selected item cannot have Batch or Serial No, as it does not maintain stock");
			}
			if (!input.hasBatchNo) Object.assign(input, { createNewBatch: false, hasExpiryDate: false });
			if (input.hasExpiryDate && !input.shelfLifeInDays) {
				throw invalid("Set Shelf Life in Days for an item with expiry dates");
			}
			if (existing && (await sleUses(m, "itemId", existing.id))) {
				for (const [field, label] of [
					["isStockItem", "Maintain Stock"],
					["stockUomId", "Default Unit of Measure"],
					["hasBatchNo", "Has Batch No"],
					["hasSerialNo", "Has Serial No"],
				]) {
					if (existing[field] !== input[field]) {
						throw new BusinessRuleException(
							`As there are existing transactions against item ${existing.name}, you can not change the value of ${label}`,
						);
					}
				}
			}
			if (input.defaultWarehouseId) {
				const warehouse = await m.findOneOrFail(Warehouse, {
					where: { companyId: company.id, id: input.defaultWarehouseId },
				});
				if (warehouse.isGroup) throw invalid("Default Warehouse cannot be a group warehouse");
			}
			// The stock UOM always converts at 1. ERPNext adds the row when it is missing.
			const uoms = input.uoms as { uomId: string; conversionFactor: string }[];
			const stockRow = uoms.find((row) => row.uomId === input.stockUomId);
			if (!stockRow) uoms.unshift({ uomId: input.stockUomId, conversionFactor: "1" });
			else if (!new Decimal(stockRow.conversionFactor).equals(1)) {
				throw invalid("Conversion factor for default Unit of Measure must be 1");
			}
			const seen = new Set<string>();
			for (const row of uoms) {
				if (seen.has(row.uomId)) {
					throw invalid(`Unit of Measure ${await uomName(m, row.uomId)} has been entered more than once`);
				}
				if (!new Decimal(row.conversionFactor).gt(0)) {
					throw invalid(`Conversion factor for ${await uomName(m, row.uomId)} must be above 0`);
				}
				seen.add(row.uomId);
			}
		},
		// A standard rate on a new item becomes its price in Standard Selling.
		async afterSave({ m, company, existing }, row, input) {
			if (existing || !input.standardRate) return;
			const list = await m.findOne(PriceList, { where: { companyId: company.id, name: "Standard Selling" } });
			if (list?.enabled) {
				await m.insert(ItemPrice, {
					companyId: company.id,
					name: randomUUID(),
					itemId: row.id,
					priceListId: list.id,
					uomId: row.stockUomId,
					rate: new Decimal(input.standardRate),
				});
			}
		},
	},

	"Item Price": {
		entity: ItemPrice,
		name: (_input, existing) => existing?.name ?? randomUUID(),
		links: { itemId: "Item", priceListId: "Price List", uomId: "UOM" },
		async validate({ m, company, existing }, input) {
			const item = await m.findOneOrFail(Item, { where: { companyId: company.id, id: input.itemId } });
			input.uomId ??= item.stockUomId;
			if (!(await m.existsBy(ItemUom, { companyId: company.id, parentId: item.id, uomId: input.uomId }))) {
				throw invalid(`UOM ${await uomName(m, input.uomId)} not found in Item ${item.name}`);
			}
			const list = await m.findOneOrFail(PriceList, {
				where: { companyId: company.id, id: input.priceListId },
			});
			if (!list.enabled) throw invalid(`The price list ${list.name} does not exist or is disabled`);
			const duplicate = await m.findOne(ItemPrice, {
				where: {
					companyId: company.id,
					itemId: input.itemId,
					priceListId: input.priceListId,
					uomId: input.uomId,
					...(existing ? { id: Not(existing.id) } : {}),
				},
			});
			if (duplicate) {
				throw new BusinessRuleException(
					`Item Price for ${item.name} in ${list.name} (${await uomName(m, input.uomId)}) already exists`,
				);
			}
		},
	},

	Customer: {
		...partyRule(Customer, "customerName"),
		links: {
			defaultPriceListId: "Price List",
			customerGroupId: "Customer Group",
			receivableAccountId: "Account",
			paymentTermsTemplateId: "Payment Terms Template",
		},
		async validate({ m, company }, input) {
			if (input.customerGroupId) {
				const group = await m.findOneByOrFail(CustomerGroup, {
					companyId: company.id,
					id: input.customerGroupId,
				});
				if (group.isGroup)
					throw invalid(`Customer Group ${group.name} is a group. Select a single customer group.`);
			}
			if (input.receivableAccountId) {
				const account = await m.findOneByOrFail(Account, {
					companyId: company.id,
					id: input.receivableAccountId,
				});
				if (account.isGroup || account.accountType !== "Receivable") {
					throw invalid(`Receivable account ${account.name} must be a ledger account of type Receivable`);
				}
			}
		},
	},

	"Customer Group": {
		entity: CustomerGroup,
		name: (input) => input.customerGroupName,
		nameField: "customerGroupName",
		parentField: "parentCustomerGroupId",
	},

	// ERPNext's Pricing Rule, price discounts only.
	"Pricing Rule": {
		entity: PricingRule,
		name: (input) => input.title,
		links: { customerId: "Customer", customerGroupId: "Customer Group" },
		children: { items: { entity: PricingRuleDetail, links: { itemId: "Item", itemGroupId: "Item Group" } } },
		async validate(_ctx, input) {
			const field = input.applyOn === "Item Code" ? "itemId" : "itemGroupId";
			const other = field === "itemId" ? "itemGroupId" : "itemId";
			for (const [index, row] of (input.items as Row[]).entries()) {
				if (!row[field])
					throw invalid(
						`Row ${index + 1}: select the ${input.applyOn === "Item Code" ? "item" : "item group"}`,
					);
				row[other] = null;
			}
			if (input.applicableFor === "Customer" && !input.customerId)
				throw invalid("Select the customer the rule is for");
			if (input.applicableFor === "Customer Group" && !input.customerGroupId) {
				throw invalid("Select the customer group the rule is for");
			}
			if (input.applicableFor !== "Customer") input.customerId = null;
			if (input.applicableFor !== "Customer Group") input.customerGroupId = null;
			const value = {
				Rate: "rate",
				"Discount Percentage": "discountPercentage",
				"Discount Amount": "discountAmount",
			}[input.rateOrDiscount as "Rate"];
			if (input[value] == null) throw invalid(`Enter the ${input.rateOrDiscount.toLowerCase()}`);
			if (value === "discountPercentage" && new Decimal(input.discountPercentage).gt(100)) {
				throw invalid("Discount percentage cannot be more than 100");
			}
			for (const key of ["rate", "discountPercentage", "discountAmount"])
				if (key !== value) input[key] = null;
			if (
				input.minQty &&
				input.maxQty &&
				new Decimal(input.maxQty).gt(0) &&
				new Decimal(input.minQty).gt(input.maxQty)
			) {
				throw invalid("Min Qty can't be greater than Max Qty");
			}
			if (input.validFrom && input.validUpto && input.validFrom > input.validUpto) {
				throw invalid("Valid from date must be less than valid upto date");
			}
		},
	},

	// An exchange rate on a date, named as ERPNext names them.
	"Currency Exchange": {
		entity: CurrencyExchange,
		name: (input) => `${input.date}-${input.fromCurrency}-${input.toCurrency}`,
		async validate(_ctx, input) {
			if (input.fromCurrency === input.toCurrency)
				throw invalid("From Currency and To Currency cannot be same");
			if (!new Decimal(input.exchangeRate).gt(0)) throw invalid("Exchange rate must be greater than zero");
			if (!input.forBuying && !input.forSelling)
				throw invalid("The exchange rate must apply to buying or selling");
		},
	},

	"Asset Category": {
		entity: AssetCategory,
		name: (input) => input.assetCategoryName,
		nameField: "assetCategoryName",
		links: {
			fixedAssetAccountId: "Account",
			accumulatedDepreciationAccountId: "Account",
			depreciationExpenseAccountId: "Account",
			capitalWorkInProgressAccountId: "Account",
		},
		async validate({ m, company, existing }, input) {
			const types: [string, string][] = [
				["fixedAssetAccountId", "Fixed Asset"],
				["accumulatedDepreciationAccountId", "Accumulated Depreciation"],
				["depreciationExpenseAccountId", "Depreciation"],
				["capitalWorkInProgressAccountId", "Capital Work in Progress"],
			];
			if (
				input.enableCwipAccounting &&
				!input.capitalWorkInProgressAccountId &&
				!company.capitalWorkInProgressAccountId
			) {
				throw invalid("Set a Capital Work in Progress account on the category or the company");
			}
			for (const [field, type] of types) {
				if (!input[field]) continue;
				const account = await m.findOneByOrFail(Account, { companyId: company.id, id: input[field] });
				if (account.accountType !== type) {
					throw invalid(`Account Type of ${account.name} should be ${type}. Select a different account.`);
				}
				if (account.isGroup) throw invalid(`Account ${account.name} is a group account.`);
				if (account.disabled) throw invalid(`Account ${account.name} is disabled.`);
			}
			if (
				input.depreciationMethod &&
				!(input.totalNumberOfDepreciations > 0 && input.frequencyOfDepreciation > 0)
			) {
				throw invalid("Enter the Total Number of Depreciations and the Frequency of Depreciation (months)");
			}
			// Assets in use post to these accounts; changing one would split their history.
			if (existing && types.some(([field]) => existing[field] !== input[field])) {
				const [used] = await m.query(
					`SELECT d.name FROM assets a JOIN documents d ON d.id = a.id
					 WHERE a."assetCategoryId" = $1 AND d.docstatus = 1 AND a."disposalDate" IS NULL LIMIT 1`,
					[existing.id],
				);
				if (used) {
					throw new BusinessRuleException(
						`Cannot change the accounts of Asset Category ${existing.name}: Asset ${used.name} uses them`,
					);
				}
			}
		},
	},

	Batch: {
		entity: Batch,
		name: (input) => input.batchId,
		nameField: "batchId",
		links: { itemId: "Item" },
		fixed: ["itemId"],
		async validate({ m, company, existing }, input) {
			const item = await m.findOneByOrFail(Item, {
				companyId: company.id,
				id: existing?.itemId ?? input.itemId,
			});
			if (!item.hasBatchNo) throw invalid(`The selected item ${item.name} cannot have Batch`);
			input.manufacturingDate ??= existing?.manufacturingDate ?? today();
			input.expiryDate ??= batchExpiry(item, input.manufacturingDate);
			if (input.expiryDate && input.expiryDate < input.manufacturingDate) {
				throw invalid("Expiry date cannot be before the manufacturing date");
			}
		},
	},

	"Serial No": {
		entity: SerialNo,
		name: (input) => input.serialNo,
		nameField: "serialNo",
		links: { itemId: "Item" },
		fixed: ["itemId"],
		async validate({ m, company, existing }, input) {
			const item = await m.findOneByOrFail(Item, {
				companyId: company.id,
				id: existing?.itemId ?? input.itemId,
			});
			if (!item.hasSerialNo) throw invalid(`Item ${item.name} does not have serial numbers`);
			if (existing && existing.name !== input.serialNo && (await serialMoved(m, existing))) {
				throw invalid(`Serial No ${existing.name} has stock transactions and cannot be renamed`);
			}
		},
		async beforeDelete(m, row) {
			if (await serialMoved(m, row)) {
				throw new BusinessRuleException(`Cannot delete Serial No ${row.name}: it has stock transactions`);
			}
		},
	},

	...projectRules,
	...stockOperationsRules,
	...paymentTermsRules,
	...bankingRules,
	...workflowRules,
	...userPermissionRules,
	...customizationRules,
	...notificationRules,

	Workstation: {
		entity: Workstation,
		name: (input) => input.workstationName,
		nameField: "workstationName",
		links: { workstationTypeId: "Workstation Type", plantFloorId: "Plant Floor" },
		children: { workingHours: { entity: WorkstationWorkingHour } },
		async validate({ m }, input) {
			// Blank rates take the type's; the hour rate is the sum of what an hour costs.
			const type = input.workstationTypeId
				? await m.findOneByOrFail(WorkstationType, { id: input.workstationTypeId })
				: null;
			const parts = ["hourRateElectricity", "hourRateConsumable", "hourRateRent", "hourRateLabour"] as const;
			for (const part of parts) input[part] ??= type?.[part].toString() ?? "0";
			input.hourRate = parts.reduce((sum, part) => sum.plus(input[part]), new Decimal(0)).toString();
			const hours = [...(input.workingHours as Row[])].sort((a, b) => a.startTime.localeCompare(b.startTime));
			for (const [index, row] of hours.entries()) {
				if (row.endTime <= row.startTime)
					throw invalid(`Working hours ${row.startTime}: End Time must be after Start Time`);
				if (index > 0 && row.startTime < hours[index - 1].endTime) {
					throw invalid(
						`Working hours ${row.startTime}–${row.endTime} overlap ${hours[index - 1].startTime}–${hours[index - 1].endTime}`,
					);
				}
			}
		},
	},

	Operation: {
		entity: Operation,
		name: (input) => input.operationName,
		nameField: "operationName",
		links: { workstationId: "Workstation" },
		children: { subOperations: { entity: OperationSubOperation, links: { operationId: "Operation" } } },
		async validate({ existing }, input) {
			const seen = new Set<string>();
			for (const [index, row] of (input.subOperations as Row[]).entries()) {
				if (existing && row.operationId === existing.id) {
					throw invalid(`Row ${index + 1}: an operation cannot be its own sub-operation`);
				}
				if (seen.has(row.operationId)) throw invalid(`Row ${index + 1}: the sub-operation is listed twice`);
				seen.add(row.operationId);
				if (!new Decimal(row.timeInMins).gt(0))
					throw invalid(`Row ${index + 1}: Time must be greater than 0`);
			}
		},
		async computed(m, rows) {
			for (const row of rows) {
				const subs = await m.find(OperationSubOperation, { where: { parentId: row.id } });
				row.totalOperationTime = subs.reduce((sum, sub) => sum.plus(sub.timeInMins), new Decimal(0));
			}
		},
	},

	...manufacturingRules,

	Routing: {
		entity: Routing,
		name: (input) => input.routingName,
		nameField: "routingName",
		children: {
			operations: {
				entity: RoutingOperation,
				links: { operationId: "Operation", workstationId: "Workstation" },
			},
		},
		async validate({ m, company }, input) {
			for (const [index, row] of (input.operations as Row[]).entries()) {
				const operation = await m.findOneBy(Operation, { companyId: company.id, id: row.operationId });
				if (!operation) throw invalid(`Row ${index + 1}: Operation does not exist`);
				row.workstationId ??= operation.workstationId;
				if (!row.workstationId) {
					throw invalid(`Row ${index + 1}: Workstation is mandatory for an operation ${operation.name}`);
				}
				if (!new Decimal(row.timeInMins).gt(0)) {
					throw invalid(
						`Row ${index + 1}: Operation time should be greater than 0 for operation ${operation.name}`,
					);
				}
				row.sequenceId ??= index + 1;
			}
		},
	},

	Location: {
		entity: Location,
		name: (input) => input.locationName,
		nameField: "locationName",
		parentField: "parentLocationId",
	},

	Employee: {
		entity: Employee,
		name: (input) => [input.firstName, input.lastName].filter(Boolean).join(" "),
		async validate({ m, company, existing }, input) {
			if (!input.userId) return;
			if (!(await m.existsBy(UserRole, { companyId: company.id, userId: input.userId }))) {
				throw invalid("User does not exist");
			}
			const other = await m.findOne(Employee, {
				where: { companyId: company.id, userId: input.userId, ...(existing ? { id: Not(existing.id) } : {}) },
			});
			if (other) throw invalid(`User is already linked to Employee ${other.name}`);
		},
	},

	"Asset Maintenance Team": {
		entity: AssetMaintenanceTeam,
		name: (input) => input.maintenanceTeamName,
		nameField: "maintenanceTeamName",
		children: { members: { entity: AssetMaintenanceTeamMember } },
		async validate({ m, company, existing }, input) {
			const members = new Set<string>();
			for (const [index, row] of (input.members as Row[]).entries()) {
				if (!(await m.existsBy(UserRole, { companyId: company.id, userId: row.userId }))) {
					throw invalid(`Row ${index + 1}: User does not exist`);
				}
				if (!(await m.existsBy(Role, { companyId: company.id, id: row.roleId }))) {
					throw invalid(`Row ${index + 1}: Role does not exist`);
				}
				if (members.has(row.userId))
					throw invalid(`Row ${index + 1}: this user is already a member of the team`);
				members.add(row.userId);
			}
			if (input.maintenanceManagerId && !members.has(input.maintenanceManagerId)) {
				throw invalid("The Maintenance Manager must be a member of the team");
			}
			if (!existing) return;
			// A member who still has tasks cannot leave.
			const [busy] = await m.query(
				`SELECT u."email" FROM asset_maintenance_tasks t JOIN asset_maintenances p ON p.id = t."parentId"
				 JOIN users u ON u.id = t."assignToId"
				 WHERE p."assetMaintenanceTeamId" = $1 AND t."maintenanceStatus" <> 'Cancelled'
				 AND NOT (t."assignToId" = ANY($2::uuid[])) LIMIT 1`,
				[existing.id, [...members]],
			);
			if (busy)
				throw invalid(`Reassign the maintenance tasks of ${busy.email} before removing them from the team`);
		},
	},

	"Asset Maintenance": {
		entity: AssetMaintenance,
		name: (input) => input.assetName,
		links: { assetMaintenanceTeamId: "Asset Maintenance Team" },
		children: { tasks: { entity: AssetMaintenanceTask, keepIds: true } },
		fixed: ["assetId"],
		...maintenancePlanRules,
	},

	Supplier: {
		...partyRule(Supplier, "supplierName"),
		links: {
			defaultPriceListId: "Price List",
			supplierGroupId: "Supplier Group",
			payableAccountId: "Account",
			paymentTermsTemplateId: "Payment Terms Template",
		},
		async validate({ m, company }, input) {
			if (input.supplierGroupId) {
				const group = await m.findOneByOrFail(SupplierGroup, {
					companyId: company.id,
					id: input.supplierGroupId,
				});
				if (group.isGroup)
					throw invalid(`Supplier Group ${group.name} is a group. Select a single supplier group.`);
			}
			if (input.payableAccountId) {
				const account = await m.findOneByOrFail(Account, {
					companyId: company.id,
					id: input.payableAccountId,
				});
				if (account.isGroup || account.accountType !== "Payable") {
					throw invalid(`Payable account ${account.name} must be a ledger account of type Payable`);
				}
			}
			// A hold blocks everything unless it says otherwise; a release date only applies to a hold.
			if (input.onHold) input.holdType ??= "All";
			else {
				input.holdType = null;
				input.releaseDate = null;
			}
		},
	},

	"Supplier Group": {
		entity: SupplierGroup,
		name: (input) => input.supplierGroupName,
		nameField: "supplierGroupName",
		parentField: "parentSupplierGroupId",
	},
};

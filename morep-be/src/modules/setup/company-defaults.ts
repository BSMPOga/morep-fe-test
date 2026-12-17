import Decimal from "decimal.js";
import { randomUUID } from "node:crypto";
import { EntityManager } from "typeorm";
import { Company } from "../company/entities/company.entity";
import countryTaxes from "./data/country-taxes.json";
import standardChart from "./data/standard-chart.json";
import uoms from "./data/uoms.json";
import {
	Account,
	CostCenter,
	FiscalYear,
	ItemGroup,
	ItemTaxRow,
	ItemTaxTemplate,
	PriceList,
	PurchaseTaxRow,
	PurchaseTaxTemplate,
	SalesTaxRow,
	SalesTaxTemplate,
	SupplierGroup,
	CustomerGroup,
	Location,
	Uom,
	Warehouse,
} from "./entities/masters.entity";

// What a new company starts with, as ERPNext's setup wizard creates it: the standard chart of accounts, the
// country's tax accounts and templates, cost centers, warehouses, UOMs, item groups, price lists, a fiscal year,
// and the company's default accounts.

interface ChartNode {
	name: string;
	rootType?: string;
	accountType?: string;
	isGroup?: boolean;
	children?: ChartNode[];
}

interface CountryTax {
	title: string;
	account: string;
	rate: string;
	isDefault: boolean;
}

// Initials of the words in the company name, as ERPNext derives the abbreviation.
export const abbreviate = (companyName: string): string =>
	companyName
		.split(/\s+/)
		.filter(Boolean)
		.map((word) => word[0])
		.join("")
		.slice(0, 10)
		.toUpperCase();

export const reportTypeOf = (rootType: string): string =>
	["Asset", "Liability", "Equity"].includes(rootType) ? "Balance Sheet" : "Profit and Loss";

export const ITEM_GROUP_ROOT = "All Item Groups";
export const SUPPLIER_GROUP_ROOT = "All Supplier Groups";
export const CUSTOMER_GROUP_ROOT = "All Customer Groups";
export const CUSTOMER_GROUPS = ["Commercial", "Government", "Individual", "Non Profit"];
export const LOCATION_ROOT = "All Locations";
// ERPNext's setup wizard creates these under the root.
export const SUPPLIER_GROUPS = [
	"Services",
	"Local",
	"Raw Material",
	"Electrical",
	"Hardware",
	"Pharmaceutical",
	"Distributor",
];

// Ids are made here, so parents and company defaults can link to rows before they are inserted.
export async function seedCompanyDefaults(m: EntityManager, company: Company): Promise<void> {
	const { id: companyId, currency } = company;

	const accounts: (Partial<Account> & { id: string; name: string })[] = [];
	const walk = (node: ChartNode, parentAccountId: string | null, rootType: string) => {
		const type = node.rootType ?? rootType;
		const id = randomUUID();
		accounts.push({
			id,
			companyId,
			name: node.name,
			accountName: node.name,
			parentAccountId,
			isGroup: node.isGroup ?? false,
			rootType: type,
			reportType: reportTypeOf(type),
			accountType: node.accountType ?? null,
			currency,
		});
		for (const child of node.children ?? []) walk(child, id, type);
	};
	for (const root of standardChart as ChartNode[]) walk(root, null, root.rootType as string);
	const account = (name: string) => accounts.find((row) => row.name === name)!.id;

	const taxes = (countryTaxes as Record<string, CountryTax[]>)[company.country] ?? [];
	for (const tax of taxes) {
		if (!accounts.some((row) => row.name === tax.account)) {
			accounts.push({
				id: randomUUID(),
				companyId,
				name: tax.account,
				accountName: tax.account,
				parentAccountId: account("Duties and Taxes"),
				rootType: "Liability",
				reportType: "Balance Sheet",
				accountType: "Tax",
				currency,
				taxRate: new Decimal(tax.rate),
			});
		}
	}
	await m.insert(Account, accounts);

	const root = randomUUID();
	const main = randomUUID();
	await m.insert(CostCenter, [
		{ id: root, companyId, name: company.name, costCenterName: company.name, isGroup: true },
		{ id: main, companyId, name: "Main", costCenterName: "Main", parentCostCenterId: root },
	]);

	const allWarehouses = randomUUID();
	await m.insert(Warehouse, [
		{ id: allWarehouses, companyId, name: "All Warehouses", warehouseName: "All Warehouses", isGroup: true },
		...["Stores", "Work In Progress", "Finished Goods", "Goods In Transit"].map((warehouseName) => ({
			companyId,
			name: warehouseName,
			warehouseName,
			parentWarehouseId: allWarehouses,
			warehouseType: warehouseName === "Goods In Transit" ? "Transit" : null,
		})),
	]);

	await m.insert(
		Uom,
		uoms.map((uom) => ({ companyId, ...uom })),
	);

	const allGroups = randomUUID();
	await m.insert(ItemGroup, [
		{ id: allGroups, companyId, name: ITEM_GROUP_ROOT, isGroup: true },
		...["Products", "Raw Material", "Services", "Sub Assemblies", "Consumable"].map((name) => ({
			companyId,
			name,
			parentItemGroupId: allGroups,
		})),
	]);

	const allSupplierGroups = randomUUID();
	await m.insert(SupplierGroup, [
		{ id: allSupplierGroups, companyId, name: SUPPLIER_GROUP_ROOT, isGroup: true },
		...SUPPLIER_GROUPS.map((name) => ({ companyId, name, parentSupplierGroupId: allSupplierGroups })),
	]);

	const allCustomerGroups = randomUUID();
	await m.insert(CustomerGroup, [
		{ id: allCustomerGroups, companyId, name: CUSTOMER_GROUP_ROOT, isGroup: true },
		...CUSTOMER_GROUPS.map((name) => ({ companyId, name, parentCustomerGroupId: allCustomerGroups })),
	]);

	// Locations form a tree, like warehouses; ERPNext seeds none, so a root holds the company's own.
	await m.insert(Location, { companyId, name: LOCATION_ROOT, isGroup: true });

	await m.insert(PriceList, [
		{ companyId, name: "Standard Buying", currency, buying: true },
		{ companyId, name: "Standard Selling", currency, selling: true },
	]);

	// ponytail: the calendar year for every country. Edit or add fiscal years in the app for other year starts.
	const year = new Date().getUTCFullYear();
	await m.insert(FiscalYear, {
		companyId,
		name: String(year),
		startDate: `${year}-01-01`,
		endDate: `${year}-12-31`,
	});

	for (const tax of taxes) {
		const row = {
			companyId,
			idx: 1,
			chargeType: "On Net Total",
			accountHeadId: account(tax.account),
			description: tax.account,
			rate: new Decimal(tax.rate),
		};
		const template = { companyId, name: tax.title, title: tax.title, isDefault: tax.isDefault };
		const sales = randomUUID();
		const purchase = randomUUID();
		const itemTax = randomUUID();
		await m.insert(SalesTaxTemplate, { id: sales, ...template });
		await m.insert(SalesTaxRow, { ...row, parentId: sales });
		await m.insert(PurchaseTaxTemplate, { id: purchase, ...template });
		await m.insert(PurchaseTaxRow, { ...row, parentId: purchase, category: "Total", addDeductTax: "Add" });
		await m.insert(ItemTaxTemplate, { id: itemTax, companyId, name: tax.title, title: tax.title });
		await m.insert(ItemTaxRow, {
			companyId,
			parentId: itemTax,
			idx: 1,
			taxTypeId: account(tax.account),
			taxRate: new Decimal(tax.rate),
		});
	}

	await m.update(Company, companyId, {
		costCenterId: main,
		roundOffCostCenterId: main,
		defaultCashAccountId: account("Cash"),
		defaultReceivableAccountId: account("Debtors"),
		defaultPayableAccountId: account("Creditors"),
		defaultIncomeAccountId: account("Sales"),
		defaultExpenseAccountId: account("Cost of Goods Sold"),
		defaultInventoryAccountId: account("Stock In Hand"),
		stockAdjustmentAccountId: account("Stock Adjustment"),
		stockReceivedButNotBilledId: account("Stock Received But Not Billed"),
		roundOffAccountId: account("Round Off"),
		writeOffAccountId: account("Write Off"),
		exchangeGainLossAccountId: account("Exchange Gain/Loss"),
		accumulatedDepreciationAccountId: account("Accumulated Depreciation"),
		depreciationExpenseAccountId: account("Depreciation"),
		disposalAccountId: account("Gain/Loss on Asset Disposal"),
		capitalWorkInProgressAccountId: account("CWIP Account"),
		assetReceivedButNotBilledId: account("Asset Received But Not Billed"),
		defaultOperatingCostAccountId: account("Expenses Included In Valuation"),
		depreciationCostCenterId: main,
	});
}

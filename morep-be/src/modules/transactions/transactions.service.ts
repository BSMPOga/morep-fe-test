import { Injectable } from "@nestjs/common";
import Decimal from "decimal.js";
import { EntityManager, EntityTarget, In } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { Company } from "../company/entities/company.entity";
import { Document } from "../platform/entities/document.entity";
import {
	Account,
	Batch,
	CostCenter,
	Customer,
	Item,
	ItemTaxRow,
	ItemTaxTemplate,
	ItemUom,
	PriceList,
	Project,
	PurchaseTaxRow,
	PurchaseTaxTemplate,
	SalesTaxRow,
	SalesTaxTemplate,
	Supplier,
	Uom,
	Warehouse,
} from "../setup/entities/masters.entity";
import { LedgerChecksService } from "../setup/ledger-checks.service";
import { validateTaxRows } from "../setup/master-rules";
import { PreferencesService } from "../setup/preferences.service";
import { dec, HUNDRED_PERCENT, Row, ZERO } from "./document-tables";

const invalid = (message: string) => new BusinessRuleException(message);

// What differs between buying and selling for the shared checks.
export interface TradeSide {
	side: "buying" | "selling";
	party: typeof Supplier | typeof Customer;
	partyField: "supplierId" | "customerId";
	partyLabel: "Supplier" | "Customer";
	itemFlag: "isPurchaseItem" | "isSalesItem";
	itemFlagLabel: "purchase" | "sales";
	priceListField: "buyingPriceListId" | "sellingPriceListId";
	priceListFlag: "buying" | "selling";
	taxTemplate: typeof PurchaseTaxTemplate | typeof SalesTaxTemplate;
	taxTemplateRows: typeof PurchaseTaxRow | typeof SalesTaxRow;
	taxTemplateLabel: string;
}

export const BUYING_SIDE: TradeSide = {
	side: "buying",
	party: Supplier,
	partyField: "supplierId",
	partyLabel: "Supplier",
	itemFlag: "isPurchaseItem",
	itemFlagLabel: "purchase",
	priceListField: "buyingPriceListId",
	priceListFlag: "buying",
	taxTemplate: PurchaseTaxTemplate,
	taxTemplateRows: PurchaseTaxRow,
	taxTemplateLabel: "Purchase Taxes and Charges Template",
};

export const SELLING_SIDE: TradeSide = {
	side: "selling",
	party: Customer,
	partyField: "customerId",
	partyLabel: "Customer",
	itemFlag: "isSalesItem",
	itemFlagLabel: "sales",
	priceListField: "sellingPriceListId",
	priceListFlag: "selling",
	taxTemplate: SalesTaxTemplate,
	taxTemplateRows: SalesTaxRow,
	taxTemplateLabel: "Sales Taxes and Charges Template",
};

// What a document's validation learned about each item row, for totals and posting.
export interface ItemFacts {
	item: Item;
	isStockItem: boolean;
	itemTaxRates: Record<string, string>;
}

// The checks every buying and selling document shares: party, currency and exchange rate, price list, taxes, item
// rows, links to earlier documents, returns and order progress.
@Injectable()
export class TransactionsService {
	constructor(
		private readonly ledgerChecks: LedgerChecksService,
		private readonly preferences: PreferencesService,
	) {}

	async party(
		m: EntityManager,
		company: Company,
		side: TradeSide,
		id: string,
		label: string = side.partyLabel,
	) {
		const party = await m.findOneBy(side.party as EntityTarget<Row>, { companyId: company.id, id });
		if (!party) throw invalid(`${label}: ${side.partyLabel} does not exist`);
		if (party.disabled) throw invalid(`${side.partyLabel} ${party.name} is disabled`);
		return party as Supplier & Customer;
	}

	// The document's currency (its own, else the party's, else the company's) and exchange rate. A foreign currency
	// needs a rate: typed, or (with the Currency Exchange preference) the latest one on or before the date.
	async currency(m: EntityManager, company: Company, side: TradeSide, party: Row, input: Row, date: string) {
		const currency: string = input.currency ?? party.defaultCurrency ?? company.currency;
		if (currency === company.currency) return { currency, conversionRate: new Decimal(1) };
		if (input.conversionRate && dec(input.conversionRate).gt(0)) {
			return { currency, conversionRate: dec(input.conversionRate) };
		}
		const preferences = await this.preferences.get(company.id, m);
		if (preferences.exchangeRateSource === "Currency Exchange") {
			const rate = await this.preferences.exchangeRate(
				m,
				company.id,
				currency,
				company.currency,
				date,
				side.side,
			);
			if (rate) return { currency, conversionRate: rate };
			throw invalid(
				`No ${side.side} exchange rate from ${currency} to ${company.currency} on or before ${date}. Add one in Currency Exchange or type the rate.`,
			);
		}
		throw invalid(`Exchange rate from ${currency} to ${company.currency} is required`);
	}

	async priceList(m: EntityManager, company: Company, side: TradeSide, id: string | null) {
		if (!id) return null;
		const list = await m.findOneBy(PriceList, { companyId: company.id, id });
		if (!list || !list.enabled || !list[side.priceListFlag]) {
			throw invalid(`Price List must be an enabled ${side.priceListFlag} price list`);
		}
		return list;
	}

	// The document's tax rows: its own, or its template's when it has none (as ERPNext fills them on save).
	async taxes(m: EntityManager, company: Company, side: TradeSide, input: Row): Promise<Row[]> {
		let taxes = input.taxes as Row[];
		if (input.taxesAndChargesTemplateId) {
			const template = await m.findOneBy(side.taxTemplate as EntityTarget<Row>, {
				companyId: company.id,
				id: input.taxesAndChargesTemplateId,
			});
			if (!template) throw invalid(`${side.taxTemplateLabel} does not exist`);
			if (!taxes.length) {
				const rows = await m.find(side.taxTemplateRows as EntityTarget<Row>, {
					where: { parentId: template.id },
					order: { idx: "ASC" },
				});
				taxes = rows.map((row) => ({
					chargeType: row.chargeType,
					accountHeadId: row.accountHeadId,
					rate: row.rate?.toString() ?? null,
					taxAmount: row.taxAmount?.toString() ?? null,
					rowId: row.rowId,
					includedInPrintRate: row.includedInPrintRate,
					category: row.category ?? "Total",
					addDeductTax: row.addDeductTax ?? "Add",
					costCenterId: row.costCenterId,
					description: row.description,
				}));
			}
		}
		// Selling taxes always count towards the total and add.
		if (side.side === "selling")
			taxes = taxes.map((tax) => ({ ...tax, category: "Total", addDeductTax: "Add" }));
		await validateTaxRows({ m, company }, taxes);
		for (const [index, tax] of taxes.entries()) {
			if (tax.costCenterId) await this.costCenter(m, company, tax.costCenterId, `Tax row ${index + 1}`);
		}
		return taxes;
	}

	fiscalYear(m: EntityManager, company: Company, date: string) {
		return this.ledgerChecks.fiscalYear(m, company.id, date);
	}

	// One item row's common checks: the item can be bought or sold, the quantity's sign fits, the UOM is the item's,
	// the warehouse (when needed) and cost center are ledgers, and the item tax template's rates.
	async itemRow(
		m: EntityManager,
		company: Company,
		side: TradeSide,
		input: Row,
		row: Row,
		label: string,
		options: { isReturn: boolean; returnNoun: string; needsWarehouse: (item: Item) => boolean },
	) {
		const item = await m.findOneBy(Item, { companyId: company.id, id: row.itemId });
		if (!item) throw invalid(`${label}: Item does not exist`);
		if (item.disabled) throw invalid(`${label}: Item ${item.name} is disabled`);
		if (!item[side.itemFlag])
			throw invalid(`${label}: Item ${item.name} is not a ${side.itemFlagLabel} item`);
		const qty = dec(row.qty);
		if (qty.isZero()) throw invalid(`${label}: Quantity cannot be zero`);
		if (options.isReturn && qty.gt(0))
			throw invalid(`${label}: A ${options.returnNoun} needs negative quantities`);
		if (!options.isReturn && qty.lt(0)) throw invalid(`${label}: Quantity must be greater than zero`);
		const { uomId, conversionFactor } = await this.uom(m, company, item, row.uomId, label);

		const warehouseId = row.warehouseId ?? input.setWarehouseId ?? item.defaultWarehouseId;
		if (item.isStockItem && options.needsWarehouse(item) && !warehouseId) {
			throw invalid(`${label}: Warehouse is required for stock item ${item.name}`);
		}
		if (warehouseId) await this.warehouse(m, company, warehouseId, label);
		if (row.costCenterId) await this.costCenter(m, company, row.costCenterId, label);

		const itemTaxTemplateId = row.itemTaxTemplateId ?? item.itemTaxTemplateId;
		const itemTaxRates = await this.itemTaxRates(m, company, itemTaxTemplateId, label);
		const facts: ItemFacts = { item, isStockItem: item.isStockItem, itemTaxRates };
		return {
			item,
			facts,
			fields: {
				itemId: item.id,
				qty,
				uomId,
				conversionFactor,
				priceListRate: row.priceListRate ? dec(row.priceListRate) : null,
				discountPercentage: row.discountPercentage ? dec(row.discountPercentage) : null,
				rate: row.rate,
				itemTaxTemplateId,
				warehouseId: warehouseId ?? null,
				costCenterId: row.costCenterId,
				description: row.description ?? item.description,
			} as Row,
		};
	}

	// A stock row's batch and serial numbers, checked on save (the stock ledger checks stock on submit). An inward
	// row of an item with Create New Batch or a serial number series may leave them blank: they are made on submit.
	async tracking(
		m: EntityManager,
		company: Company,
		item: Item,
		row: Row,
		fields: Row,
		label: string,
		inward: boolean,
	) {
		const serialNos: string[] = row.serialNos ?? [];
		const batchId: string | null = row.batchId ?? null;
		if (item.hasBatchNo) {
			if (batchId) {
				const batch = await m.findOneBy(Batch, { companyId: company.id, id: batchId });
				if (!batch || batch.itemId !== item.id) {
					throw invalid(`${label}: Batch ${batch?.name ?? ""} does not belong to item ${item.name}`);
				}
			} else if (!(inward && item.createNewBatch)) {
				throw invalid(`${label}: Batch No is mandatory for item ${item.name}`);
			}
		} else if (batchId) {
			throw invalid(`${label}: Item ${item.name} does not have batches`);
		}
		if (item.hasSerialNo) {
			const units = fields.qty.mul(fields.conversionFactor).abs();
			const generated = inward && item.serialNoSeries && !serialNos.length;
			if (!generated && !units.eq(serialNos.length)) {
				throw invalid(
					`${label}: Item ${item.name} needs ${units.toString()} serial numbers, ${serialNos.length} given`,
				);
			}
		} else if (serialNos.length) {
			throw invalid(`${label}: Item ${item.name} does not have serial numbers`);
		}
		return { batchId, serialNos: serialNos.length ? serialNos : null };
	}

	// A receipt's or delivery note's billed percentage (by amount) and returned percentage (by stock quantity).
	deliveryProgress(rows: Row[]) {
		let amount = ZERO;
		let billed = ZERO;
		let qty = ZERO;
		let returned = ZERO;
		for (const row of rows) {
			amount = amount.plus(row.amount);
			billed = billed.plus(Decimal.min(Decimal.max(row.billedAmount, 0), row.amount));
			qty = qty.plus(row.stockQty);
			returned = returned.plus(Decimal.min(row.returnedQty, row.stockQty));
		}
		const percent = (part: Decimal, whole: Decimal) =>
			whole.lte(0) ? HUNDRED_PERCENT : part.div(whole).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
		return { perBilled: percent(billed, amount), perReturned: qty.lte(0) ? ZERO : percent(returned, qty) };
	}

	async itemTaxRates(m: EntityManager, company: Company, templateId: string | null, label: string) {
		const rates: Record<string, string> = {};
		if (!templateId) return rates;
		if (!(await m.existsBy(ItemTaxTemplate, { companyId: company.id, id: templateId }))) {
			throw invalid(`${label}: Item Tax Template does not exist`);
		}
		const rows = await m.find(ItemTaxRow, { where: { companyId: company.id, parentId: templateId } });
		for (const tax of rows) rates[tax.taxTypeId] = tax.taxRate.toString();
		return rates;
	}

	// Item facts of saved rows (for posting).
	async itemFacts(m: EntityManager, companyId: string, rows: Row[]): Promise<ItemFacts[]> {
		const company = { id: companyId } as Company;
		const facts: ItemFacts[] = [];
		for (const [index, row] of rows.entries()) {
			const item = await m.findOneBy(Item, { companyId, id: row.itemId });
			if (!item) throw invalid(`Row ${index + 1}: Item does not exist`);
			const itemTaxRates = await this.itemTaxRates(m, company, row.itemTaxTemplateId, `Row ${index + 1}`);
			facts.push({ item, isStockItem: item.isStockItem, itemTaxRates });
		}
		return facts;
	}

	// The row's UOM (the stock UOM when blank) and its conversion factor from the item.
	async uom(m: EntityManager, company: Company, item: Item, uomId: string | null, label: string) {
		const id = uomId ?? item.stockUomId;
		const row = await m.findOneBy(ItemUom, { companyId: company.id, parentId: item.id, uomId: id });
		if (!row) {
			const uom = await m.findOneBy(Uom, { id });
			throw invalid(`${label}: UOM ${uom?.name ?? ""} is not set for item ${item.name}`);
		}
		return { uomId: id, conversionFactor: row.conversionFactor };
	}

	async warehouse(m: EntityManager, company: Company, id: string, label: string) {
		const warehouse = await m.findOneBy(Warehouse, { companyId: company.id, id });
		if (!warehouse) throw invalid(`${label}: Warehouse does not exist`);
		if (warehouse.isGroup) throw invalid(`${label}: Warehouse ${warehouse.name} is a group`);
		if (warehouse.disabled) throw invalid(`${label}: Warehouse ${warehouse.name} is disabled`);
		return warehouse;
	}

	// A project of the company that is not cancelled (blank stays blank).
	async project(m: EntityManager, company: Company, id: string | null, label = "Project") {
		if (!id) return null;
		const project = await m.findOneBy(Project, { companyId: company.id, id });
		if (!project) throw invalid(`${label}: Project does not exist`);
		if (project.status === "Cancelled") throw invalid(`${label}: Project ${project.name} is cancelled`);
		return project.id;
	}

	async costCenter(m: EntityManager, company: Company, id: string, label: string) {
		const center = await m.findOneBy(CostCenter, { companyId: company.id, id });
		if (!center || center.isGroup) throw invalid(`${label}: select a ledger cost center`);
		return center;
	}

	// An enabled ledger account of the company (of the given account type, when one is given).
	async ledgerAccount(
		m: EntityManager,
		company: Company,
		id: string | null,
		what: string,
		accountType?: string,
	) {
		const account = id ? await m.findOneBy(Account, { companyId: company.id, id }) : null;
		if (!account) throw invalid(`Set the ${what}`);
		if (account.isGroup || account.disabled)
			throw invalid(`${account.name} must be an enabled ledger account`);
		if (accountType && account.accountType !== accountType) {
			throw invalid(`${account.name} must be an account of type ${accountType}`);
		}
		return account;
	}

	// A row linked to a row of an earlier document: a submitted document of the same party, currency and item, and
	// (for an order) not on hold or closed.
	async sourceLink(
		m: EntityManager,
		company: Company,
		source: { doctype: string; rows: EntityTarget<Row>; header: EntityTarget<Row>; isOrder?: boolean },
		id: string,
		ctx: { side: TradeSide; partyId: string; currency: string; itemId: string; label: string },
	): Promise<Row> {
		const row = await m.findOneBy(source.rows, { companyId: company.id, id });
		if (!row) throw invalid(`${ctx.label}: the linked ${source.doctype} row does not exist`);
		const [doc, header] = await Promise.all([
			m.findOneByOrFail(Document, { id: row.parentId }),
			m.findOneByOrFail(source.header, { id: row.parentId }),
		]);
		const noun = ctx.side.partyLabel.toLowerCase();
		if (doc.docstatus !== 1) throw invalid(`${ctx.label}: ${source.doctype} ${doc.name} is not submitted`);
		if (header[ctx.side.partyField] !== ctx.partyId) {
			throw invalid(`${ctx.label}: ${source.doctype} ${doc.name} is for another ${noun}`);
		}
		if (header.currency !== ctx.currency)
			throw invalid(`${ctx.label}: ${source.doctype} ${doc.name} is in ${header.currency}`);
		if (row.itemId !== ctx.itemId)
			throw invalid(`${ctx.label}: the item differs from ${source.doctype} ${doc.name}`);
		if (source.isOrder && (header.onHold || header.closed)) {
			throw invalid(`${source.doctype} ${doc.name} is ${header.onHold ? "on hold" : "closed"}`);
		}
		return row;
	}

	// Maintain the same rate through the cycle (ERPNext's default): per stock unit, as on the order.
	sameRate(ordered: Row, rate: Decimal, conversionFactor: Decimal, label: string, doctype: string) {
		const perStock = rate.div(conversionFactor);
		const orderedPerStock = ordered.rate.div(ordered.conversionFactor);
		if (!perStock.toDecimalPlaces(4).equals(orderedPerStock.toDecimalPlaces(4))) {
			throw invalid(`${label}: Rate must be the same as the ${doctype}'s (${ordered.rate.toFixed(2)})`);
		}
	}

	// The invoice a return is against: submitted, not itself a return, same party and currency.
	async returnAgainst(
		m: EntityManager,
		company: Company,
		side: TradeSide,
		invoices: EntityTarget<Row>,
		doctype: string,
		returnNoun: string,
		input: Row,
	) {
		const original = await m.findOneBy(invoices, { companyId: company.id, id: input.returnAgainstId });
		if (!original) throw invalid("The invoice to return against does not exist");
		const doc = await m.findOneByOrFail(Document, { id: original.id });
		if (doc.docstatus !== 1 || original.isReturn) {
			throw invalid(`${doctype} ${doc.name} must be a submitted invoice to return against`);
		}
		if (original[side.partyField] !== input[side.partyField]) {
			throw invalid(`${doctype} ${doc.name} is for another ${side.partyLabel.toLowerCase()}`);
		}
		if ((input.currency ?? original.currency) !== original.currency) {
			throw invalid(`${doctype} ${doc.name} is in ${original.currency}`);
		}
		if (!input.isReturn) throw invalid(`Only a ${returnNoun} returns against an invoice`);
		input.currency = original.currency;
		input.conversionRate ??= original.conversionRate.toString();
		return { header: original, doc };
	}

	// The original row a return row returns: the linked one, else the first row of the same item.
	async returnRow(
		m: EntityManager,
		rows: EntityTarget<Row>,
		original: { header: Row; doc: Document },
		item: Item,
		row: Row,
		label: string,
		doctype: string,
	) {
		const where = row.returnAgainstItemId
			? { parentId: original.header.id, id: row.returnAgainstItemId }
			: { parentId: original.header.id, itemId: item.id };
		const match = await m.findOne(rows, { where, order: { idx: "ASC" } });
		if (!match || match.itemId !== item.id) {
			throw invalid(`${label}: Item ${item.name} is not on ${doctype} ${original.doc.name}`);
		}
		return match.id as string;
	}

	// An order's fulfilled (received or delivered, stock items only) and billed percentages, from its rows.
	async refreshOrderProgress(
		m: EntityManager,
		order: { header: EntityTarget<Row>; rows: EntityTarget<Row> },
		orderId: string,
		fields: { qty: "receivedQty" | "deliveredQty"; percent: "perReceived" | "perDelivered" },
	) {
		const header = await m.findOneByOrFail(order.header, { id: orderId });
		const rows = await m.find(order.rows, { where: { parentId: orderId } });
		const items = rows.length ? await m.find(Item, { where: { id: In(rows.map((row) => row.itemId)) } }) : [];
		const isStock = new Set(items.filter((item) => item.isStockItem).map((item) => item.id));
		let ordered = ZERO;
		let fulfilled = ZERO;
		let amount = ZERO;
		let billed = ZERO;
		for (const row of rows) {
			amount = amount.plus(row.amount);
			billed = billed.plus(Decimal.min(Decimal.max(row.billedAmount, 0), row.amount));
			if (isStock.has(row.itemId)) {
				ordered = ordered.plus(row.stockQty);
				fulfilled = fulfilled.plus(Decimal.min(Decimal.max(row[fields.qty], 0), row.stockQty));
			}
		}
		const percent = (part: Decimal, whole: Decimal) =>
			whole.isZero() ? HUNDRED_PERCENT : part.div(whole).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
		header[fields.percent] = percent(fulfilled, ordered);
		header.perBilled = percent(billed, amount);
		await m.save(order.header, header);
	}
}

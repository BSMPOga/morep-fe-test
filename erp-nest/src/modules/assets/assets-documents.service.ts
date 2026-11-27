import { Injectable, NotFoundException } from "@nestjs/common";
import {
	assetSchemas,
	depreciationRate,
	depreciationSchedule,
	DepreciationError,
	fiscalYearOf,
	lastDayOfMonth,
	likePattern,
	type AssetDoctype,
	type DepreciationMethod,
	type OptionsQuery,
	type ScheduleRow,
} from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import {
	PurchaseInvoice,
	PurchaseInvoiceItem,
	PurchaseReceipt,
	PurchaseReceiptItem,
} from "../buying/entities/buying.entity";
import { Company } from "../company/entities/company.entity";
import { DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import {
	Account,
	AssetCategory,
	CostCenter,
	Employee,
	FiscalYear,
	Item,
	Location,
} from "../setup/entities/masters.entity";
import {
	bodyOf,
	copyDocument,
	dec,
	DoctypeTables,
	documentRows,
	Row,
	today,
	writeDocument,
	ZERO,
} from "../transactions/document-tables";
import { TransactionsService } from "../transactions/transactions.service";
import {
	Asset,
	AssetDepreciationRow,
	AssetMaintenance,
	AssetMaintenanceLog,
	AssetMaintenanceTask,
	AssetMovement,
	AssetMovementItem,
	AssetRepair,
	AssetCapitalization,
	AssetCapitalizationAssetItem,
	AssetCapitalizationServiceItem,
	AssetCapitalizationStockItem,
	AssetRepairInvoice,
	AssetRepairStockItem,
	AssetValueAdjustment,
} from "./entities/assets.entity";

const invalid = (message: string) => new BusinessRuleException(message);

// Where an asset was bought: its document, rows and the asset's link fields.
interface PurchaseSource {
	doctype: "Purchase Invoice" | "Purchase Receipt";
	header: typeof PurchaseInvoice | typeof PurchaseReceipt;
	rows: typeof PurchaseInvoiceItem | typeof PurchaseReceiptItem;
	field: "purchaseInvoiceId" | "purchaseReceiptId";
	rowField: "purchaseInvoiceItemId" | "purchaseReceiptItemId";
}
const INVOICE: PurchaseSource = {
	doctype: "Purchase Invoice",
	header: PurchaseInvoice,
	rows: PurchaseInvoiceItem,
	field: "purchaseInvoiceId",
	rowField: "purchaseInvoiceItemId",
};
const RECEIPT: PurchaseSource = {
	doctype: "Purchase Receipt",
	header: PurchaseReceipt,
	rows: PurchaseReceiptItem,
	field: "purchaseReceiptId",
	rowField: "purchaseReceiptItemId",
};

export const ASSET_TABLES: Record<AssetDoctype, DoctypeTables> = {
	Asset: { header: Asset, children: { schedules: AssetDepreciationRow }, series: "ACC-ASS" },
	"Asset Movement": { header: AssetMovement, children: { assets: AssetMovementItem }, series: "ACC-ASM" },
	"Asset Repair": {
		header: AssetRepair,
		children: { invoices: AssetRepairInvoice, stockItems: AssetRepairStockItem },
		series: "ACC-ASR",
	},
	"Asset Maintenance Log": { header: AssetMaintenanceLog, children: {}, series: "ACC-AML" },
	"Asset Value Adjustment": { header: AssetValueAdjustment, children: {}, series: "ACC-AVA" },
	"Asset Capitalization": {
		header: AssetCapitalization,
		children: {
			stockItems: AssetCapitalizationStockItem,
			assetItems: AssetCapitalizationAssetItem,
			serviceItems: AssetCapitalizationServiceItem,
		},
		series: "ACC-ASC",
	},
};

// Statuses of an asset that has left the books.
export const DISPOSED = ["Sold", "Scrapped", "Capitalized"];

// What the asset is booked at in its fixed asset account: cost, capitalized repairs and value adjustments.
export const grossValue = (asset: Asset) =>
	asset.netPurchaseAmount.plus(asset.additionalAssetCost).plus(asset.valueAdjustmentAmount);

// Purposes that place an asset at a location, and those that hand it to an employee.
const LOCATION_PURPOSES = ["Receipt", "Transfer", "Transfer and Issue"];
const CUSTODY_PURPOSES = ["Issue", "Transfer and Issue"];

// Asset, Asset Movement, Asset Repair and Asset Maintenance Log: validation, storage, the depreciation schedule,
// statuses and the asset made from a purchase invoice. Posting is in AssetsPostingService.
@Injectable()
export class AssetsDocumentsService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly transactions: TransactionsService,
	) {}

	store(doctype: AssetDoctype): DocumentStore {
		return {
			save: (m, doc, body) => this.save(m, doctype, doc, body),
			load: (m, doc) => this.load(m, doctype, doc),
			copy: (m, from, to) => this.copy(m, doctype, from, to),
		};
	}

	rows(m: EntityManager, doctype: AssetDoctype, id: string, lock = false) {
		return documentRows(m, doctype, ASSET_TABLES[doctype], id, lock);
	}

	// Statuses

	// Draft assets with a pending repair, and assets with maintenance due, by id.
	async conditions(m: EntityManager, ids: string[]) {
		if (!ids.length) return { repairs: new Set<string>(), maintenance: new Set<string>() };
		const repairs: { id: string }[] = await m.query(
			`SELECT DISTINCT r."assetId" AS id FROM asset_repairs r JOIN documents d ON d.id = r.id
			 WHERE r."assetId" = ANY($1::uuid[]) AND d.docstatus = 0 AND r."repairStatus" = 'Pending'`,
			[ids],
		);
		const maintenance: { id: string }[] = await m.query(
			`SELECT DISTINCT l."assetId" AS id FROM asset_maintenance_logs l JOIN documents d ON d.id = l.id
			 WHERE l."assetId" = ANY($1::uuid[]) AND d.docstatus = 0
			 AND l."maintenanceStatus" IN ('Planned', 'Overdue') AND l."dueDate" <= $2`,
			[ids, today()],
		);
		return { repairs: new Set(repairs.map((r) => r.id)), maintenance: new Set(maintenance.map((r) => r.id)) };
	}

	assetStatus(
		docstatus: number,
		asset: Asset | null,
		flags: { repair?: boolean; maintenance?: boolean } = {},
	) {
		if (docstatus === 0 || !asset) return "Draft";
		if (docstatus === 2) return "Cancelled";
		if (asset.scrapVoucherNo) return "Scrapped";
		if (asset.capitalizationId) return "Capitalized";
		if (asset.disposalDate) return "Sold";
		if (flags.repair) return "Out of Order";
		if (flags.maintenance && asset.maintenanceRequired) return "In Maintenance";
		if (asset.calculateDepreciation) {
			if (asset.valueAfterDepreciation.lte(asset.expectedValueAfterUsefulLife)) return "Fully Depreciated";
			if (asset.valueAfterDepreciation.lt(grossValue(asset))) {
				return "Partially Depreciated";
			}
		}
		return "Submitted";
	}

	async status(m: EntityManager, doctype: AssetDoctype, doc: Document, header: Row | null) {
		if (doctype === "Asset") {
			const flags = await this.conditions(m, [doc.id]);
			return this.assetStatus(doc.docstatus, header as Asset | null, {
				repair: flags.repairs.has(doc.id),
				maintenance: flags.maintenance.has(doc.id),
			});
		}
		return this.otherStatus(doctype, doc.docstatus, header);
	}

	private otherStatus(doctype: AssetDoctype, docstatus: number, header: Row | null) {
		if (docstatus === 2) return "Cancelled";
		if (doctype === "Asset Repair" && header) return docstatus === 1 ? "Completed" : header.repairStatus;
		if (doctype === "Asset Maintenance Log" && header) {
			const open = ["Planned", "Overdue"].includes(header.maintenanceStatus);
			if (docstatus === 0 && open) return header.dueDate && header.dueDate < today() ? "Overdue" : "Planned";
			return header.maintenanceStatus;
		}
		return docstatus === 1 ? "Submitted" : "Draft";
	}

	// For the lists: each document's status and the fields the list shows.
	async summaries(doctype: AssetDoctype, docs: Document[]): Promise<Row[]> {
		const m = this.dataSource.manager;
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length ? await m.find(ASSET_TABLES[doctype].header, { where: { id: In(ids) } }) : [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		const flags = doctype === "Asset" ? await this.conditions(m, ids) : null;
		const assetIds = [
			...new Set(headers.map((row) => (doctype === "Asset" ? row.id : row.assetId)).filter(Boolean)),
		];
		const assets = assetIds.length ? await m.find(Asset, { where: { id: In(assetIds) } }) : [];
		const assetName = new Map(assets.map((row) => [row.id, row.assetName]));
		const locations = await this.names(
			m,
			Location,
			assets.map((row) => row.locationId),
		);
		return docs.map((doc) => {
			const header = byId.get(doc.id) ?? null;
			const status =
				doctype === "Asset"
					? this.assetStatus(doc.docstatus, header as Asset | null, {
							repair: flags!.repairs.has(doc.id),
							maintenance: flags!.maintenance.has(doc.id),
						})
					: this.otherStatus(doctype, doc.docstatus, header);
			const asset = header && doctype === "Asset" ? (header as Asset) : null;
			return {
				...doc,
				status,
				assetName: header ? (assetName.get(doctype === "Asset" ? header.id : header.assetId) ?? null) : null,
				location: asset ? (locations.get(asset.locationId) ?? null) : null,
				valueAfterDepreciation: asset?.valueAfterDepreciation ?? null,
				purpose: header?.purpose ?? null,
				date:
					header?.transactionDate ??
					header?.failureDate ??
					header?.dueDate ??
					header?.date ??
					header?.purchaseDate ??
					null,
			};
		});
	}

	private async names(m: EntityManager, entity: typeof Location | typeof Employee, ids: (string | null)[]) {
		const wanted = [...new Set(ids.filter(Boolean))] as string[];
		const rows = wanted.length ? await m.find(entity, { where: { id: In(wanted) } }) : [];
		return new Map(rows.map((row) => [row.id, row.name]));
	}

	async load(m: EntityManager, doctype: AssetDoctype, doc: Document): Promise<Row | null> {
		const header = await m.findOne(ASSET_TABLES[doctype].header, { where: { id: doc.id } });
		if (!header) return null;
		const { children } = await this.rows(m, doctype, doc.id);
		const body: Row = { ...bodyOf(header, children), status: await this.status(m, doctype, doc, header) };
		if (doctype === "Asset") {
			const asset = header as Asset;
			body.totalAssetCost = grossValue(asset);
			// The schedule keeps its row ids out of the body; whether a row is posted is what the form shows.
			body.schedules = children.schedules.map((row) => ({
				scheduleDate: row.scheduleDate,
				depreciationAmount: row.depreciationAmount,
				accumulatedDepreciationAmount: row.accumulatedDepreciationAmount,
				voucherNo: row.voucherNo,
			}));
		}
		return body;
	}

	async copy(m: EntityManager, doctype: AssetDoctype, from: Document, to: Document): Promise<void> {
		await copyDocument(m, doctype, ASSET_TABLES[doctype], from, to, {
			header:
				doctype === "Asset"
					? {
							additionalAssetCost: ZERO,
							valueAdjustmentAmount: ZERO,
							increaseInAssetLife: 0,
							disposalDate: null,
							scrapVoucherNo: null,
							capitalizationId: null,
						}
					: doctype === "Asset Value Adjustment"
						? { journalEntry: null }
						: doctype === "Asset Repair"
							? { consumedItemsCost: ZERO }
							: {},
			row: () => (doctype === "Asset" ? { voucherNo: null } : {}),
		});
		if (doctype === "Asset") {
			const asset = await m.findOneByOrFail(Asset, { id: to.id });
			asset.valueAfterDepreciation = asset.netPurchaseAmount.minus(asset.openingAccumulatedDepreciation);
			await m.save(Asset, asset);
			await this.reschedule(m, asset);
		}
	}

	async save(m: EntityManager, doctype: AssetDoctype, doc: Document, body: unknown): Promise<void> {
		const parsed = assetSchemas[doctype].safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const tables = ASSET_TABLES[doctype];
		switch (doctype) {
			case "Asset": {
				const header = await this.prepareAsset(m, company, doc, input);
				await writeDocument(m, tables, doc, header, { schedules: [] });
				await this.reschedule(m, await m.findOneByOrFail(Asset, { id: doc.id }));
				return;
			}
			case "Asset Movement": {
				const rows = await this.checkMovement(m, company, input, doc.id);
				await writeDocument(
					m,
					tables,
					doc,
					{ purpose: input.purpose, transactionDate: input.transactionDate },
					{
						assets: rows,
					},
				);
				return;
			}
			case "Asset Repair": {
				const { header, invoices, stockItems } = await this.prepareRepair(m, company, doc, input);
				await writeDocument(m, tables, doc, header, { invoices, stockItems });
				return;
			}
			case "Asset Maintenance Log": {
				const existing = await m.findOneBy(AssetMaintenanceLog, { id: doc.id });
				await writeDocument(m, tables, doc, await this.prepareLog(m, company, input, existing), {});
				return;
			}
			case "Asset Capitalization": {
				const { header, children } = await this.prepareCapitalization(m, company, input);
				await writeDocument(m, tables, doc, header, children);
				return;
			}
			case "Asset Value Adjustment": {
				const asset = await this.submittedAsset(m, company, input.assetId, "adjusted");
				await this.checkAdjustment(m, asset, input.date);
				const account = await m.findOneBy(Account, { companyId: company.id, id: input.differenceAccountId });
				if (!account) throw invalid("Difference Account does not exist");
				if (account.isGroup) throw invalid(`Account ${account.name} is a group account`);
				if (input.costCenterId)
					await this.transactions.costCenter(m, company, input.costCenterId, "Cost Center");
				const value = dec(input.newAssetValue);
				const difference = value.minus(asset.valueAfterDepreciation);
				if (difference.isZero()) throw invalid("New Asset Value is the same as the current asset value");
				if (asset.calculateDepreciation && value.lt(asset.expectedValueAfterUsefulLife)) {
					throw invalid(
						`New Asset Value cannot be less than the expected value after useful life (${asset.expectedValueAfterUsefulLife.toFixed(2)})`,
					);
				}
				await writeDocument(
					m,
					tables,
					doc,
					{
						assetId: asset.id,
						date: input.date,
						currentAssetValue: asset.valueAfterDepreciation,
						newAssetValue: value,
						differenceAmount: difference,
						differenceAccountId: account.id,
						costCenterId: input.costCenterId,
						journalEntry: null,
					},
					{},
				);
				return;
			}
		}
	}

	// Asset

	private async prepareAsset(m: EntityManager, company: Company, doc: Document, input: Row): Promise<Row> {
		const existing = await m.findOneBy(Asset, { id: doc.id });
		const item = await m.findOneBy(Item, { companyId: company.id, id: input.itemId });
		if (!item) throw invalid("Item does not exist");
		if (item.disabled) throw invalid(`Item ${item.name} has been disabled`);
		if (!item.isFixedAsset) throw invalid(`Item ${item.name} must be a Fixed Asset Item`);
		if (item.isStockItem) throw invalid(`Item ${item.name} must be a non-stock item`);
		const categoryId = input.assetCategoryId ?? item.assetCategoryId;
		const category = categoryId
			? await m.findOneBy(AssetCategory, { companyId: company.id, id: categoryId })
			: null;
		if (!category) throw invalid("Asset Category does not exist");
		if (!(await m.existsBy(Location, { companyId: company.id, id: input.locationId }))) {
			throw invalid("Location does not exist");
		}
		if (input.costCenterId) {
			const center = await m.findOneBy(CostCenter, { companyId: company.id, id: input.costCenterId });
			if (!center) throw invalid("Cost Center does not exist");
			if (center.isGroup) {
				throw invalid(
					`Cost Center ${center.name} is a group cost center and group cost centers cannot be used in transactions`,
				);
			}
		} else if (!company.depreciationCostCenterId) {
			throw invalid(
				"Please set a Cost Center for the Asset or set an Asset Depreciation Cost Center for the Company",
			);
		}

		// A composite asset's cost comes from its capitalizations.
		const composite = Boolean(input.isCompositeAsset);
		const net = composite ? (existing?.netPurchaseAmount ?? ZERO) : dec(input.netPurchaseAmount);
		if (composite && (input.isExistingAsset || input.purchaseInvoiceId || input.purchaseReceiptId)) {
			throw invalid("A composite asset is built by Asset Capitalization, not bought or brought in");
		}
		if (!composite && net.lte(0)) throw invalid("Net Purchase Amount is mandatory");
		if (input.purchaseInvoiceId && input.purchaseReceiptId) {
			throw invalid("Link the asset to its Purchase Invoice or its Purchase Receipt, not both");
		}
		const existingAsset = input.isExistingAsset;
		let opening = existingAsset ? dec(input.openingAccumulatedDepreciation) : ZERO;
		let openingCount = existingAsset ? (input.openingNumberOfBookedDepreciations ?? 0) : 0;
		if (existingAsset) {
			if (input.purchaseInvoiceId || input.purchaseReceiptId) {
				throw invalid(`Purchase Invoice cannot be made against an existing asset ${doc.name}`);
			}
		} else if (input.availableForUseDate < input.purchaseDate) {
			throw invalid("Available-for-use Date should be after purchase date");
		}
		if (input.purchaseInvoiceId) await this.checkPurchase(m, company, doc, input, item, net, INVOICE);
		else input.purchaseInvoiceItemId = null;
		if (input.purchaseReceiptId) await this.checkPurchase(m, company, doc, input, item, net, RECEIPT);
		else input.purchaseReceiptItemId = null;

		const header: Row = {
			itemId: item.id,
			assetName: input.assetName ?? item.itemName,
			assetCategoryId: category.id,
			locationId: input.locationId,
			// The location and custodian follow movements once submitted.
			custodianId: existing?.custodianId ?? null,
			costCenterId: input.costCenterId,
			purchaseDate: input.purchaseDate,
			availableForUseDate: input.availableForUseDate,
			isExistingAsset: existingAsset,
			purchaseInvoiceId: input.purchaseInvoiceId,
			purchaseInvoiceItemId: input.purchaseInvoiceItemId,
			purchaseReceiptId: input.purchaseReceiptId,
			purchaseReceiptItemId: input.purchaseReceiptItemId,
			isCompositeAsset: composite,
			capitalizationId: existing?.capitalizationId ?? null,
			netPurchaseAmount: net,
			additionalAssetCost: existing?.additionalAssetCost ?? ZERO,
			valueAdjustmentAmount: existing?.valueAdjustmentAmount ?? ZERO,
			maintenanceRequired: input.maintenanceRequired,
			calculateDepreciation: input.calculateDepreciation,
			depreciationMethod: null,
			totalNumberOfDepreciations: null,
			frequencyOfDepreciation: null,
			depreciationStartDate: null,
			expectedValueAfterUsefulLife: ZERO,
			rateOfDepreciation: null,
			increaseInAssetLife: existing?.increaseInAssetLife ?? 0,
		};

		if (input.calculateDepreciation) {
			if (category.nonDepreciableCategory) {
				throw invalid(
					"This asset category is marked as non-depreciable. Please disable depreciation calculation or choose a different category.",
				);
			}
			await this.depreciationAccounts(m, company, category);
			const method = (input.depreciationMethod ?? category.depreciationMethod) as DepreciationMethod | null;
			const total = input.totalNumberOfDepreciations ?? category.totalNumberOfDepreciations ?? 0;
			const frequency = input.frequencyOfDepreciation ?? category.frequencyOfDepreciation ?? 0;
			if (!method) throw invalid("Enter depreciation details");
			if (total <= 0) throw invalid("Total Number of Depreciations must be greater than zero");
			if (frequency <= 0) throw invalid("Frequency of Depreciation must be greater than zero");
			const expected = dec(input.expectedValueAfterUsefulLife);
			// A composite asset waiting for its capitalizations is checked again when submitted.
			if (expected.gte(net) && !(composite && net.isZero()))
				throw invalid("Expected Value After Useful Life must be less than Net Purchase Amount");
			const start = input.depreciationStartDate ?? lastDayOfMonth(input.availableForUseDate);
			if (start < input.purchaseDate) throw invalid("Depreciation Start Date cannot be before Purchase Date");
			if (start < input.availableForUseDate) {
				throw invalid("Depreciation Start Date cannot be before Available-for-use Date");
			}
			if (existingAsset) {
				const depreciable = net.minus(expected);
				if (opening.gt(depreciable)) {
					throw invalid(
						`Opening Accumulated Depreciation must be less than or equal to ${depreciable.toFixed(2)}`,
					);
				}
				if (opening.gt(0) && !openingCount)
					throw invalid("Please set opening number of booked depreciations");
				if (opening.isZero()) openingCount = 0;
				if (total <= openingCount) {
					throw invalid(
						"Total Number of Depreciations cannot be less than or equal to Opening Number of Booked Depreciations",
					);
				}
			}
			const rate = net.isZero()
				? null
				: this.rateOrThrow(() =>
						depreciationRate({
							method,
							rateOfDepreciation: input.rateOfDepreciation,
							expectedValueAfterUsefulLife: expected,
							valueAfterDepreciation: net.minus(opening),
							totalNumberOfDepreciations: total,
							frequencyOfDepreciation: frequency,
							openingNumberOfBookedDepreciations: openingCount,
						}),
					);
			Object.assign(header, {
				depreciationMethod: method,
				totalNumberOfDepreciations: total,
				frequencyOfDepreciation: frequency,
				depreciationStartDate: start,
				expectedValueAfterUsefulLife: expected,
				rateOfDepreciation: method === "Straight Line" ? null : rate,
			});
		} else if (existingAsset && opening.gt(net)) {
			throw invalid(`Opening Accumulated Depreciation must be less than or equal to ${net.toFixed(2)}`);
		}
		if (!existingAsset) {
			opening = ZERO;
			openingCount = 0;
		}
		header.openingAccumulatedDepreciation = opening;
		header.openingNumberOfBookedDepreciations = openingCount;
		header.valueAfterDepreciation = net
			.minus(opening)
			.plus(header.additionalAssetCost)
			.plus(header.valueAdjustmentAmount);
		return header;
	}

	private rateOrThrow(rate: () => Decimal) {
		try {
			return rate();
		} catch (error) {
			if (error instanceof DepreciationError) throw invalid(error.message);
			throw error;
		}
	}

	// An asset bought on a purchase invoice or received on a purchase receipt: the document is submitted (not a
	// return), the row is of the asset's item, no more assets than units bought (cancelled assets do not count), and
	// the asset costs what one unit cost.
	private async checkPurchase(
		m: EntityManager,
		company: Company,
		doc: Document,
		input: Row,
		item: Item,
		net: Decimal,
		source: PurchaseSource,
	) {
		const sourceDoc = await m.findOneBy(Document, {
			companyId: company.id,
			id: input[source.field],
			doctype: source.doctype,
		});
		if (!sourceDoc) throw invalid(`${source.doctype} does not exist`);
		if (sourceDoc.docstatus !== 1) {
			throw invalid(`${source.doctype} ${sourceDoc.name} is in Draft. Submit it before creating the Asset.`);
		}
		if ((await m.findOneByOrFail(source.header, { id: sourceDoc.id })).isReturn) {
			throw invalid(`${source.doctype} ${sourceDoc.name} is a return`);
		}
		const rows = await m.find(source.rows, { where: { parentId: sourceDoc.id, itemId: item.id } });
		const row = input[source.rowField]
			? rows.find((line) => line.id === input[source.rowField])
			: (rows.find((line) => line.baseNetRate.equals(net)) ?? rows[0]);
		if (!row) throw invalid(`Selected ${source.doctype} does not contain the Item Code ${item.name}`);
		input[source.rowField] = row.id;
		const [{ count }] = await m.query(
			`SELECT COUNT(*)::int AS count FROM assets a JOIN documents d ON d.id = a.id
			 WHERE a."${source.rowField}" = $1 AND d.docstatus <> 2 AND a.id <> $2`,
			[row.id, doc.id],
		);
		if (row.stockQty.lt(count + 1)) {
			throw invalid(
				`Cannot create asset: only ${row.stockQty.toString()} of ${item.name} were bought on ${sourceDoc.name} and ${count} asset(s) already exist against it`,
			);
		}
		if (!net.equals(row.baseNetRate)) {
			throw invalid(
				`Net Purchase Amount should be equal to purchase amount of one single Asset (${row.baseNetRate.toFixed(2)})`,
			);
		}
	}

	// The fixed asset, accumulated depreciation and depreciation expense accounts: the category's, else the company's.
	async depreciationAccounts(m: EntityManager, company: Company, category: AssetCategory) {
		const accumulated = category.accumulatedDepreciationAccountId ?? company.accumulatedDepreciationAccountId;
		const expense = category.depreciationExpenseAccountId ?? company.depreciationExpenseAccountId;
		if (!accumulated || !expense) {
			throw invalid(
				`Please set Depreciation related Accounts in Asset Category ${category.name} or Company ${company.name}`,
			);
		}
		const account = await m.findOneByOrFail(Account, { id: expense });
		if (account.rootType !== "Expense") {
			throw invalid(`Depreciation Expense Account ${account.name} should be an Expense account`);
		}
		return { fixedAsset: category.fixedAssetAccountId, accumulated, expense };
	}

	// Works out the rows not yet posted again, from the asset's value now, and ends them on the disposal date when one
	// is given.
	async reschedule(m: EntityManager, asset: Asset, disposalDate?: string | null) {
		const saved = await m.find(AssetDepreciationRow, {
			where: { parentId: asset.id },
			order: { idx: "ASC" },
		});
		const posted = saved.filter((row) => row.voucherNo);
		const open = saved.filter((row) => !row.voucherNo);
		if (open.length) await m.delete(AssetDepreciationRow, { id: In(open.map((row) => row.id)) });
		if (!asset.calculateDepreciation) {
			if (posted.length) throw invalid("Depreciation has been posted for this asset");
			return;
		}
		// A composite asset has nothing to depreciate until a capitalization gives it a cost.
		if (asset.netPurchaseAmount.isZero()) return;
		const years = (await m.find(FiscalYear, { where: { companyId: asset.companyId } })).map((year) => ({
			start: year.startDate,
			end: year.endDate,
		}));
		let rows: ScheduleRow[];
		try {
			rows = depreciationSchedule({
				method: asset.depreciationMethod as DepreciationMethod,
				valueAfterDepreciation: asset.valueAfterDepreciation,
				netPurchaseAmount: asset.netPurchaseAmount,
				expectedValueAfterUsefulLife: asset.expectedValueAfterUsefulLife,
				totalNumberOfDepreciations: asset.totalNumberOfDepreciations!,
				frequencyOfDepreciation: asset.frequencyOfDepreciation!,
				depreciationStartDate: asset.depreciationStartDate!,
				availableForUseDate: asset.availableForUseDate,
				openingAccumulatedDepreciation: asset.openingAccumulatedDepreciation,
				openingNumberOfBookedDepreciations: asset.openingNumberOfBookedDepreciations,
				rateOfDepreciation: asset.rateOfDepreciation ?? 0,
				increaseInAssetLife: asset.increaseInAssetLife,
				posted,
				disposalDate,
				fiscalYear: (date) => fiscalYearOf(years, date),
			});
		} catch (error) {
			if (error instanceof DepreciationError) throw invalid(error.message);
			throw error;
		}
		const fresh = rows.slice(posted.length).map((row, k) => ({
			companyId: asset.companyId,
			parentId: asset.id,
			idx: posted.length + k + 1,
			scheduleDate: row.scheduleDate,
			depreciationAmount: row.depreciationAmount,
			accumulatedDepreciationAmount: row.accumulatedDepreciationAmount,
			voucherNo: null,
		}));
		if (fresh.length) await m.insert(AssetDepreciationRow, fresh);
	}

	// Asset Movement

	// The rows to store, checked against each asset's current location and custodian (as ERPNext checks them).
	async checkMovement(m: EntityManager, company: Company, input: Row, movementId: string): Promise<Row[]> {
		const seen = new Set<string>();
		const rows: Row[] = [];
		for (const [index, row] of (input.assets as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const asset = await m.findOneBy(Asset, { companyId: company.id, id: row.assetId });
			const assetDoc = asset ? await m.findOneByOrFail(Document, { id: asset.id }) : null;
			if (!asset || !assetDoc) throw invalid(`${label}: Asset does not exist`);
			if (seen.has(asset.id))
				throw invalid(`${label}: Asset ${assetDoc.name} is already added in another row`);
			seen.add(asset.id);
			const status = this.assetStatus(assetDoc.docstatus, asset);
			if (assetDoc.docstatus !== 1 || DISPOSED.includes(status)) {
				throw invalid(`Asset ${assetDoc.name} is ${status} and cannot be moved`);
			}
			for (const field of ["sourceLocationId", "targetLocationId"]) {
				if (row[field] && !(await m.existsBy(Location, { companyId: company.id, id: row[field] }))) {
					throw invalid(`${label}: Location does not exist`);
				}
			}
			for (const field of ["fromEmployeeId", "toEmployeeId"]) {
				if (row[field] && !(await m.existsBy(Employee, { companyId: company.id, id: row[field] }))) {
					throw invalid(`${label}: Employee ${row[field]} does not belong to this company`);
				}
			}
			if (LOCATION_PURPOSES.includes(input.purpose) && input.purpose !== "Receipt") {
				if (row.sourceLocationId && row.sourceLocationId !== asset.locationId) {
					throw invalid(`Asset ${assetDoc.name} does not belong to that source location`);
				}
				row.sourceLocationId = asset.locationId;
				if (!row.targetLocationId) {
					throw invalid(`Target Location is required for transferring Asset ${assetDoc.name}`);
				}
				if (row.sourceLocationId === row.targetLocationId) {
					throw invalid("Source and Target Location cannot be same");
				}
			}
			if (input.purpose === "Receipt" && !row.targetLocationId) {
				throw invalid(`Target Location is required while receiving Asset ${assetDoc.name}`);
			}
			if (CUSTODY_PURPOSES.includes(input.purpose)) {
				if (input.purpose === "Transfer and Issue" && !row.fromEmployeeId && asset.custodianId) {
					row.fromEmployeeId = asset.custodianId;
				}
				if (!row.toEmployeeId) throw invalid(`Employee is required while issuing Asset ${assetDoc.name}`);
			}
			if (row.fromEmployeeId && row.fromEmployeeId !== asset.custodianId) {
				throw invalid(`Asset ${assetDoc.name} does not belong to that custodian`);
			}
			const [previous] = await m.query(
				`SELECT MAX(h."transactionDate")::text AS date FROM asset_movement_items i
				 JOIN asset_movements h ON h.id = i."parentId" JOIN documents d ON d.id = h.id
				 WHERE i."assetId" = $1 AND d.docstatus = 1 AND h.id <> $2`,
				[asset.id, movementId],
			);
			if (previous?.date && previous.date > input.transactionDate) {
				throw invalid("Transaction date can't be earlier than previous movement date");
			}
			rows.push({
				assetId: asset.id,
				sourceLocationId: row.sourceLocationId,
				targetLocationId: row.targetLocationId,
				fromEmployeeId: row.fromEmployeeId,
				toEmployeeId: row.toEmployeeId,
			});
		}
		return rows;
	}

	// An asset's location and custodian, from its latest submitted movements: the location from the latest one that
	// places it, the custodian from the latest one about custody (an issue, or a receipt from or to an employee).
	async refreshPlacement(m: EntityManager, assetId: string) {
		const latest = async (condition: string, purposes: string[]) =>
			(
				await m.query(
					`SELECT i."targetLocationId" AS location, i."toEmployeeId" AS employee FROM asset_movement_items i
					 JOIN asset_movements h ON h.id = i."parentId" JOIN documents d ON d.id = h.id
					 WHERE i."assetId" = $1 AND d.docstatus = 1 AND (${condition})
					 ORDER BY h."transactionDate" DESC, d."createdAt" DESC LIMIT 1`,
					[assetId, purposes],
				)
			)[0];
		const placed = await latest(
			`h.purpose = ANY($2) AND i."targetLocationId" IS NOT NULL`,
			LOCATION_PURPOSES,
		);
		const custody = await latest(
			`h.purpose = ANY($2) OR i."toEmployeeId" IS NOT NULL OR i."fromEmployeeId" IS NOT NULL`,
			CUSTODY_PURPOSES,
		);
		const patch: Row = { custodianId: custody?.employee ?? null };
		if (placed?.location) patch.locationId = placed.location;
		await m.update(Asset, { id: assetId }, patch);
	}

	// Asset Repair

	private async prepareRepair(m: EntityManager, company: Company, doc: Document, input: Row) {
		const asset = await this.submittedAsset(m, company, input.assetId, "repaired");
		if (input.repairStatus === "Completed" && !input.completionDate) {
			throw invalid("Completion Date is mandatory for a completed Asset Repair");
		}
		if (input.completionDate && input.completionDate < input.failureDate) {
			throw invalid("Completion Date can not be before Failure Date. Please adjust the dates accordingly.");
		}
		if (input.costCenterId) await this.transactions.costCenter(m, company, input.costCenterId, "Cost Center");
		if (this.assetStatus(1, asset) === "Fully Depreciated" || !input.capitalizeRepairCost) {
			input.capitalizeRepairCost = false;
			input.increaseInAssetLife = 0;
		}
		const invoices = await this.checkRepairInvoices(m, company, input.invoices, doc.id);
		const stockItems = await this.consumedStock(m, company, input.stockItems, "Spare part row");
		return {
			stockItems,
			header: {
				assetId: asset.id,
				failureDate: input.failureDate,
				repairStatus: input.repairStatus,
				completionDate: input.completionDate,
				description: input.description,
				actionsPerformed: input.actionsPerformed,
				costCenterId: input.costCenterId,
				capitalizeRepairCost: input.capitalizeRepairCost,
				increaseInAssetLife: input.increaseInAssetLife ?? 0,
				repairCost: invoices.reduce((sum, row) => sum.plus(row.repairCost), ZERO),
				consumedItemsCost: ZERO,
			},
			invoices,
		};
	}

	// Asset Value Adjustment

	// An adjustment is dated on or after the asset's purchase date and its last posted depreciation.
	async checkAdjustment(m: EntityManager, asset: Asset, date: string) {
		if (date < asset.purchaseDate) {
			throw invalid(
				`Asset Value Adjustment cannot be posted before Asset's purchase date ${asset.purchaseDate}.`,
			);
		}
		const [last] = await m.query(
			`SELECT MAX("scheduleDate")::text AS date FROM asset_depreciation_schedules
			 WHERE "parentId" = $1 AND "voucherNo" IS NOT NULL`,
			[asset.id],
		);
		if (last?.date && date < last.date) {
			throw invalid(
				`Asset Value Adjustment cannot be posted before the last depreciation entry dated ${last.date}`,
			);
		}
	}

	// Stock rows a repair or a capitalization takes: stock items, a ledger warehouse, a quantity, and the batch and
	// serial numbers they leave with. Their value comes from the stock ledger on submit.
	private async consumedStock(m: EntityManager, company: Company, rows: Row[], noun: string) {
		const out: Row[] = [];
		for (const [index, row] of rows.entries()) {
			const label = `${noun} ${index + 1}`;
			const item = await m.findOneBy(Item, { companyId: company.id, id: row.itemId });
			if (!item) throw invalid(`${label}: Item does not exist`);
			if (!item.isStockItem) throw invalid(`${label}: Item ${item.name} is not a stock item`);
			await this.transactions.warehouse(m, company, row.warehouseId, label);
			const qty = dec(row.qty);
			if (!qty.gt(0)) throw invalid(`${label}: Qty must be a positive number`);
			const tracked = await this.transactions.tracking(
				m,
				company,
				item,
				row,
				{ qty, conversionFactor: new Decimal(1) },
				label,
				false,
			);
			out.push({
				itemId: item.id,
				warehouseId: row.warehouseId,
				qty,
				...tracked,
				valuationRate: ZERO,
				amount: ZERO,
			});
		}
		return out;
	}

	// Asset Capitalization

	private async prepareCapitalization(m: EntityManager, company: Company, input: Row) {
		await this.transactions.fiscalYear(m, company, input.postingDate);
		if (input.postingDate > today()) throw invalid("Posting Date cannot be a future date");
		const target = await this.compositeTarget(m, company, input.targetAssetId);
		if (input.costCenterId) await this.transactions.costCenter(m, company, input.costCenterId, "Cost Center");
		const stockItems = await this.consumedStock(m, company, input.stockItems, "Stock row");
		const assetItems: Row[] = [];
		const seen = new Set<string>();
		for (const [index, row] of (input.assetItems as Row[]).entries()) {
			const label = `Asset row ${index + 1}`;
			const asset = await this.submittedAsset(m, company, row.assetId, "capitalized");
			const assetDoc = await m.findOneByOrFail(Document, { id: asset.id });
			if (asset.id === target.id)
				throw invalid(`${label}: Consumed Asset ${assetDoc.name} cannot be the same as the Target Asset`);
			if (seen.has(asset.id))
				throw invalid(`${label}: Consumed Asset ${assetDoc.name} is added more than once`);
			seen.add(asset.id);
			const [last] = await m.query(
				`SELECT MAX("scheduleDate")::text AS date FROM asset_depreciation_schedules
				 WHERE "parentId" = $1 AND "voucherNo" IS NOT NULL`,
				[asset.id],
			);
			if (last?.date && input.postingDate < last.date) {
				throw invalid(
					`${label}: Consumed Asset ${assetDoc.name} cannot be capitalized before its last depreciation entry dated ${last.date}`,
				);
			}
			assetItems.push({ assetId: asset.id, assetValue: asset.valueAfterDepreciation });
		}
		const serviceItems: Row[] = [];
		for (const [index, row] of (input.serviceItems as Row[]).entries()) {
			const label = `Service row ${index + 1}`;
			const item = await m.findOneBy(Item, { companyId: company.id, id: row.itemId });
			if (!item) throw invalid(`${label}: Item does not exist`);
			if (item.isStockItem || item.isFixedAsset)
				throw invalid(`${label}: Item ${item.name} is not a service item`);
			const account = await this.transactions.ledgerAccount(
				m,
				company,
				row.expenseAccountId,
				`${label}: expense account`,
			);
			const qty = dec(row.qty);
			const rate = dec(row.rate);
			if (!qty.gt(0)) throw invalid(`${label}: Qty must be a positive number`);
			if (!rate.gt(0)) throw invalid(`${label}: Amount must be a positive number`);
			serviceItems.push({
				itemId: item.id,
				expenseAccountId: account.id,
				qty,
				rate,
				amount: qty.mul(rate).toDecimalPlaces(2),
			});
		}
		if (!stockItems.length && !assetItems.length && !serviceItems.length) {
			throw invalid(
				"Consumed Stock Items, Consumed Asset Items or Consumed Service Items is mandatory for Capitalization",
			);
		}
		const sum = (rows: Row[], field: string) => rows.reduce((total, row) => total.plus(row[field]), ZERO);
		const assetItemsTotal = sum(assetItems, "assetValue");
		const serviceItemsTotal = sum(serviceItems, "amount");
		return {
			header: {
				targetAssetId: target.id,
				postingDate: input.postingDate,
				costCenterId: input.costCenterId,
				stockItemsTotal: ZERO,
				assetItemsTotal,
				serviceItemsTotal,
				totalValue: assetItemsTotal.plus(serviceItemsTotal),
			},
			children: { stockItems, assetItems, serviceItems },
		};
	}

	// The target of a capitalization: a draft composite asset of the company.
	async compositeTarget(m: EntityManager, company: Company, assetId: string) {
		const asset = await m.findOneBy(Asset, { companyId: company.id, id: assetId });
		const doc = asset ? await m.findOneByOrFail(Document, { id: asset.id }) : null;
		if (!asset || !doc) throw invalid("Target Asset does not exist");
		if (!asset.isCompositeAsset) throw invalid(`Target Asset ${doc.name} needs to be a composite asset`);
		if (doc.docstatus === 1) throw invalid(`Target Asset ${doc.name} cannot be submitted`);
		if (doc.docstatus === 2) throw invalid(`Target Asset ${doc.name} cannot be cancelled`);
		return asset;
	}

	// A composite asset's cost changed (a capitalization submitted or cancelled): its value and schedule follow, and a
	// written down value rate is worked out from the new cost when none was typed.
	async addToComposite(m: EntityManager, asset: Asset, amount: Decimal) {
		asset.netPurchaseAmount = asset.netPurchaseAmount.plus(amount);
		asset.valueAfterDepreciation = asset.valueAfterDepreciation.plus(amount);
		if (
			asset.calculateDepreciation &&
			asset.depreciationMethod !== "Straight Line" &&
			asset.netPurchaseAmount.gt(asset.expectedValueAfterUsefulLife)
		) {
			asset.rateOfDepreciation ??= this.rateOrThrow(() =>
				depreciationRate({
					method: asset.depreciationMethod as DepreciationMethod,
					rateOfDepreciation: null,
					expectedValueAfterUsefulLife: asset.expectedValueAfterUsefulLife,
					valueAfterDepreciation: asset.valueAfterDepreciation,
					totalNumberOfDepreciations: asset.totalNumberOfDepreciations!,
					frequencyOfDepreciation: asset.frequencyOfDepreciation!,
					openingNumberOfBookedDepreciations: 0,
				}),
			);
		}
		await m.save(Asset, asset);
		await this.reschedule(m, asset);
	}

	// A submitted asset of the company that is not sold or scrapped.
	async submittedAsset(m: EntityManager, company: Company, assetId: string, verb: string) {
		const asset = await m.findOneBy(Asset, { companyId: company.id, id: assetId });
		const doc = asset ? await m.findOneByOrFail(Document, { id: asset.id }) : null;
		if (!asset || !doc) throw invalid("Asset does not exist");
		if (doc.docstatus !== 1) throw invalid(`Asset ${doc.name} must be submitted`);
		const status = this.assetStatus(1, asset);
		if (DISPOSED.includes(status)) {
			throw invalid(`Asset ${doc.name} is in ${status} status and cannot be ${verb}.`);
		}
		return asset;
	}

	// Each row takes part of an expense account of a submitted purchase invoice (non-stock rows only), never more
	// than other submitted repairs left of it.
	async checkRepairInvoices(m: EntityManager, company: Company, rows: Row[], repairId: string) {
		const seen = new Set<string>();
		const out: Row[] = [];
		for (const [index, row] of rows.entries()) {
			const label = `Row ${index + 1}`;
			const key = `${row.purchaseInvoiceId}|${row.expenseAccountId}`;
			if (seen.has(key))
				throw invalid(`${label}: the same purchase invoice and expense account are entered twice`);
			seen.add(key);
			const invoice = await m.findOneBy(Document, {
				companyId: company.id,
				id: row.purchaseInvoiceId,
				doctype: "Purchase Invoice",
			});
			if (!invoice) throw invalid(`${label}: Purchase Invoice does not exist`);
			if (invoice.docstatus !== 1)
				throw invalid(`${label}: Purchase Invoice ${invoice.name} is not submitted`);
			const accounts: { id: string }[] = await m.query(
				`SELECT DISTINCT r."expenseAccountId" AS id FROM purchase_invoice_items r JOIN items i ON i.id = r."itemId"
				 WHERE r."parentId" = $1 AND NOT i."isStockItem" AND NOT i."isFixedAsset"`,
				[invoice.id],
			);
			if (!accounts.some((account) => account.id === row.expenseAccountId)) {
				const account = await m.findOneBy(Account, { id: row.expenseAccountId });
				throw invalid(
					`${label}: Expense account ${account?.name ?? ""} is not valid for Purchase Invoice ${invoice.name}. Only expense accounts from non-stock items are allowed.`,
				);
			}
			const cost = dec(row.repairCost);
			const available = await this.unallocatedRepairCost(m, invoice, row.expenseAccountId, repairId);
			if (cost.gt(available)) {
				throw invalid(
					`${label}: Repair cost ${cost.toFixed(2)} exceeds available amount ${available.toFixed(2)} for Purchase Invoice ${invoice.name}`,
				);
			}
			out.push({ purchaseInvoiceId: invoice.id, expenseAccountId: row.expenseAccountId, repairCost: cost });
		}
		return out;
	}

	// What the invoice booked to the account, less what other submitted repairs already took of it.
	private async unallocatedRepairCost(
		m: EntityManager,
		invoice: Document,
		accountId: string,
		repairId: string,
	) {
		const [booked] = await m.query(
			`SELECT COALESCE(SUM(debit - credit), 0)::text AS total FROM gl_entries
			 WHERE "companyId" = $1 AND "voucherNo" = $2 AND "voucherType" = 'Purchase Invoice' AND "accountId" = $3`,
			[invoice.companyId, invoice.name, accountId],
		);
		const [used] = await m.query(
			`SELECT COALESCE(SUM(r."repairCost"), 0)::text AS total FROM asset_repair_invoices r
			 JOIN documents d ON d.id = r."parentId"
			 WHERE r."purchaseInvoiceId" = $1 AND r."expenseAccountId" = $2 AND d.docstatus = 1 AND d.id <> $3`,
			[invoice.id, accountId, repairId],
		);
		return new Decimal(booked.total).minus(used.total);
	}

	// Asset Maintenance Log

	private async prepareLog(
		m: EntityManager,
		company: Company,
		input: Row,
		existing: AssetMaintenanceLog | null,
	) {
		const plan = await m.findOneBy(AssetMaintenance, { companyId: company.id, id: input.assetMaintenanceId });
		if (!plan) throw invalid("Asset Maintenance does not exist");
		const task = await m.findOneBy(AssetMaintenanceTask, { id: input.taskId, parentId: plan.id });
		if (!task) throw invalid(`The task does not belong to Asset Maintenance ${plan.name}`);
		const dueDate = existing?.taskId === task.id ? existing.dueDate : task.nextDueDate;
		let status = input.maintenanceStatus;
		if (["Planned", "Overdue"].includes(status))
			status = dueDate && dueDate < today() ? "Overdue" : "Planned";
		if (status === "Completed" && !input.completionDate) {
			throw invalid("Please select Completion Date for Completed Asset Maintenance Log");
		}
		if (input.completionDate && input.completionDate > today()) {
			throw invalid("Completion Date cannot be in the future");
		}
		if (status !== "Completed" && input.completionDate) {
			throw invalid("Please select Maintenance Status as Completed or remove Completion Date");
		}
		return {
			assetMaintenanceId: plan.id,
			taskId: task.id,
			assetId: plan.assetId,
			dueDate,
			completionDate: input.completionDate,
			maintenanceStatus: status,
			periodicity: task.periodicity,
			actionsPerformed: input.actionsPerformed,
		};
	}

	// Mapping

	// A draft asset for a fixed-asset row of a submitted purchase invoice or receipt (the given row, else the first
	// with units left to make into assets).
	async fromPurchase(m: EntityManager, doc: Document, options: Row): Promise<{ body: Row }> {
		const source = doc.doctype === "Purchase Receipt" ? RECEIPT : INVOICE;
		if (doc.docstatus !== 1) throw invalid(`${source.doctype} ${doc.name} is not submitted`);
		const header = await m.findOneByOrFail(source.header, { id: doc.id });
		if (header.isReturn) throw invalid(`${source.doctype} ${doc.name} is a return`);
		const rows = await m.find(source.rows, { where: { parentId: doc.id }, order: { idx: "ASC" } });
		const items = await m.find(Item, {
			where: { id: In(rows.map((row) => row.itemId)), isFixedAsset: true },
		});
		const assetItems = new Map(items.map((item) => [item.id, item]));
		const wanted = options.purchaseInvoiceItemId ?? options.purchaseReceiptItemId;
		for (const row of rows) {
			const item = assetItems.get(row.itemId);
			if (!item || (wanted && wanted !== row.id)) continue;
			const [{ count }]: { count: number }[] = await m.query(
				`SELECT COUNT(*)::int AS count FROM assets a JOIN documents d ON d.id = a.id
				 WHERE a."${source.rowField}" = $1 AND d.docstatus <> 2`,
				[row.id],
			);
			if (row.stockQty.lte(count)) continue;
			const category = item.assetCategoryId
				? await m.findOneBy(AssetCategory, { id: item.assetCategoryId })
				: null;
			// Where it goes: the location asked for, else the company's first location that is not a group.
			const location =
				options.locationId ??
				(
					await m.findOne(Location, {
						where: { companyId: doc.companyId, isGroup: false },
						order: { name: "ASC" },
					})
				)?.id;
			if (!location) throw invalid("Create a Location for the asset first");
			return {
				body: {
					itemId: item.id,
					assetName: item.itemName,
					assetCategoryId: item.assetCategoryId,
					locationId: location,
					costCenterId: row.costCenterId,
					purchaseDate: header.postingDate,
					availableForUseDate: header.postingDate,
					[source.field]: doc.id,
					[source.rowField]: row.id,
					netPurchaseAmount: row.baseNetRate.toFixed(2),
					calculateDepreciation: Boolean(category?.depreciationMethod && !category.nonDepreciableCategory),
				},
			};
		}
		throw invalid(`${source.doctype} ${doc.name} has no fixed asset left to make into an asset`);
	}

	// Link options for asset pickers: submitted assets first, by name.
	// A picker's search over the label it shows (asset name and ID), or given assets by id.
	async options(companyId: string, query: OptionsQuery) {
		const match = query.ids
			? `AND d.id = ANY($2::uuid[])`
			: query.q
				? `AND (a."assetName" || ' (' || d.name || ')') ILIKE $2`
				: "";
		const params: unknown[] = [companyId];
		if (query.ids) params.push(query.ids);
		else if (query.q) params.push(likePattern(query.q));
		const rows: {
			id: string;
			name: string;
			assetName: string;
			docstatus: number;
			disposalDate: string | null;
		}[] = await this.dataSource.query(
			`SELECT d.id, d.name, a."assetName", d.docstatus, a."disposalDate"::text AS "disposalDate"
				 FROM assets a JOIN documents d ON d.id = a.id WHERE a."companyId" = $1 AND d.docstatus <> 2 ${match}
				 ORDER BY d.name, d.id LIMIT ${query.limit} OFFSET ${query.offset}`,
			params,
		);
		return rows.map((row) => ({
			id: row.id,
			name: `${row.assetName} (${row.name})`,
			itemName: row.assetName,
			disabled: row.docstatus !== 1 || Boolean(row.disposalDate),
		}));
	}

	async findAsset(m: EntityManager, companyId: string, name: string) {
		const doc = await m.findOneBy(Document, { companyId, doctype: "Asset", name });
		if (!doc) throw new NotFoundException(`Asset ${name} not found`);
		return doc;
	}
}

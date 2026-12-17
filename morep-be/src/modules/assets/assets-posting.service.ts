import { writePostedJournal } from "../accounts/journal-tables";
import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { addMonths, lastDayOfMonth, isLastDayOfMonth, type AssetDoctype } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, IsNull, LessThanOrEqual } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { Company } from "../company/entities/company.entity";
import { NamingSeriesService } from "../naming-series/naming-series.service";
import { AuditService } from "../platform/audit.service";
import { DocumentHandler } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { GlLedgerService } from "../platform/gl-ledger.service";
import { StockLedgerService } from "../platform/stock-ledger.service";
import { AssetCategory, Item } from "../setup/entities/masters.entity";
import { LedgerChecksService } from "../setup/ledger-checks.service";
import { dec, Row, today, ZERO } from "../transactions/document-tables";
import { GlLines } from "../transactions/gl-lines";
import { AssetsDocumentsService, DISPOSED, grossValue } from "./assets-documents.service";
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
import { nextDueDate, syncMaintenanceLogs } from "./maintenance";

const invalid = (message: string) => new BusinessRuleException(message);
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

// What submitting and cancelling an asset document posts, depreciation posting, scrapping and restoring an asset, and
// the disposal a sales invoice makes when it sells one (and undoes when a credit note returns it). Depreciation,
// scrapping and value adjustments post submitted Journal Entries, as ERPNext does.
@Injectable()
export class AssetsPostingService {
	private readonly logger = new Logger(AssetsPostingService.name);

	constructor(
		private readonly dataSource: DataSource,
		private readonly documents: AssetsDocumentsService,
		private readonly gl: GlLedgerService,
		private readonly stock: StockLedgerService,
		private readonly checks: LedgerChecksService,
		private readonly naming: NamingSeriesService,
		private readonly audit: AuditService,
	) {}

	handler(doctype: AssetDoctype): DocumentHandler {
		switch (doctype) {
			case "Asset":
				return {
					onSubmit: (m, doc) => this.submitAsset(m, doc),
					onCancel: (m, doc) => this.cancelAsset(m, doc),
				};
			case "Asset Movement":
				return {
					onSubmit: (m, doc) => this.moveAssets(m, doc, true),
					onCancel: (m, doc) => this.moveAssets(m, doc, false),
				};
			case "Asset Repair":
				return {
					onSubmit: (m, doc) => this.repair(m, doc, 1),
					onCancel: (m, doc) => this.repair(m, doc, -1),
				};
			case "Asset Maintenance Log":
				return { onSubmit: (m, doc) => this.submitLog(m, doc), onCancel: (m, doc) => this.cancelLog(m, doc) };
			case "Asset Value Adjustment":
				return {
					onSubmit: (m, doc) => this.adjust(m, doc, 1),
					onCancel: (m, doc) => this.adjust(m, doc, -1),
				};
			case "Asset Capitalization":
				return {
					onSubmit: (m, doc) => this.capitalize(m, doc),
					onCancel: (m, doc) => this.uncapitalize(m, doc),
				};
		}
	}

	// Journal Entries

	// A submitted Journal Entry made by an asset: its lines in the GL, and in its body for the form and print.
	private async journal(
		m: EntityManager,
		company: Company,
		entry: {
			voucherType: "Journal Entry" | "Depreciation Entry";
			date: string;
			remark: string;
			lines: GlLines;
		},
	): Promise<string> {
		await this.checks.fiscalYear(m, company.id, entry.date);
		const lines = await entry.lines.toGl(m, company);
		const name = await this.naming.next(m, company.id, `Journal Entry-${entry.date.slice(0, 4)}`);
		const doc = await m.save(
			Document,
			m.create(Document, { companyId: company.id, doctype: "Journal Entry", name, docstatus: 1 }),
		);
		await writePostedJournal(
			m,
			doc,
			{ postingDate: entry.date, voucherType: entry.voucherType, userRemark: entry.remark },
			lines,
		);
		await this.gl.post(
			{
				companyId: company.id,
				voucherNo: name,
				voucherType: "Journal Entry",
				postingDate: entry.date,
				currency: company.currency,
				lines,
			},
			m,
		);
		await this.audit.record(m, {
			companyId: company.id,
			action: "submit",
			entityType: "Journal Entry",
			entityId: name,
			changes: { remark: entry.remark },
		});
		return name;
	}

	// Cancels a Journal Entry an asset made (its GL reversed), when the asset itself undoes it.
	private async cancelJournal(m: EntityManager, companyId: string, name: string, by: string) {
		await m.update(Document, { companyId, doctype: "Journal Entry", name }, { docstatus: 2 });
		await this.gl.reverse(companyId, name, m);
		await this.audit.record(m, {
			companyId,
			action: "cancel",
			entityType: "Journal Entry",
			entityId: name,
			changes: { by },
		});
	}

	// A Journal Entry cancelled by hand. A depreciation entry gives its row back to the schedule (to be posted again);
	// the entries that scrapped an asset or adjusted its value are undone from the asset or the adjustment instead.
	async journalCancelled(m: EntityManager, doc: Document) {
		const scrapped = await m.findOneBy(Asset, { companyId: doc.companyId, scrapVoucherNo: doc.name });
		if (scrapped) {
			throw invalid("Journal Entry for Asset scrapping cannot be cancelled. Please restore the Asset.");
		}
		const [adjustment] = await m.query(
			`SELECT d.name FROM asset_value_adjustments v JOIN documents d ON d.id = v.id
			 WHERE v."companyId" = $1 AND v."journalEntry" = $2 AND d.docstatus = 1`,
			[doc.companyId, doc.name],
		);
		if (adjustment) {
			throw invalid(
				`Cannot cancel this document as it is linked with the submitted Asset Value Adjustment ${adjustment.name}. Please cancel the Asset Value Adjustment to continue.`,
			);
		}
		const row = await m.findOneBy(AssetDepreciationRow, { companyId: doc.companyId, voucherNo: doc.name });
		if (!row) return;
		const asset = await m.findOneOrFail(Asset, {
			where: { id: row.parentId },
			lock: { mode: "pessimistic_write" },
		});
		if (asset.disposalDate) {
			const assetDoc = await m.findOneByOrFail(Document, { id: asset.id });
			throw invalid(`Asset ${assetDoc.name} has been disposed of; its depreciation can no longer change`);
		}
		row.voucherNo = null;
		await m.save(AssetDepreciationRow, row);
		asset.valueAfterDepreciation = asset.valueAfterDepreciation.plus(row.depreciationAmount);
		await m.save(Asset, asset);
	}

	// Asset

	// The schedule is worked out again from today's fiscal years, and the asset is received at its location.
	private async submitAsset(m: EntityManager, doc: Document) {
		const asset = (await this.documents.rows(m, "Asset", doc.id, true)).header as Asset;
		const item = await m.findOneByOrFail(Item, { id: asset.itemId });
		if (!item.isFixedAsset || item.disabled)
			throw invalid(`Item ${item.name} must be an enabled Fixed Asset Item`);
		let receivedOn = asset.purchaseDate;
		for (const [id, table] of [
			[asset.purchaseInvoiceId, "purchase_invoices"],
			[asset.purchaseReceiptId, "purchase_receipts"],
		] as const) {
			if (!id) continue;
			const bought = await m.findOneByOrFail(Document, { id });
			if (bought.docstatus !== 1) throw invalid(`${bought.doctype} ${bought.name} is not submitted`);
			receivedOn = (await m.query(`SELECT "postingDate"::text AS date FROM ${table} WHERE id = $1`, [id]))[0]
				.date;
		}
		if (asset.isCompositeAsset) {
			if (asset.netPurchaseAmount.lte(0)) {
				throw invalid("A composite asset gets its cost from an Asset Capitalization; submit one first");
			}
			if (asset.calculateDepreciation && asset.expectedValueAfterUsefulLife.gte(asset.netPurchaseAmount)) {
				throw invalid("Expected Value After Useful Life must be less than Net Purchase Amount");
			}
		}
		await this.documents.reschedule(m, asset);
		await this.moveOutOfCwip(m, asset, doc);
		const name = await this.naming.next(m, doc.companyId, `ACC-ASM-${new Date().getUTCFullYear()}`);
		const movement = await m.save(
			Document,
			m.create(Document, { companyId: doc.companyId, doctype: "Asset Movement", name, docstatus: 1 }),
		);
		await m.insert(AssetMovement, {
			id: movement.id,
			companyId: doc.companyId,
			purpose: "Receipt",
			transactionDate: receivedOn,
		});
		await m.insert(AssetMovementItem, {
			companyId: doc.companyId,
			parentId: movement.id,
			idx: 1,
			assetId: asset.id,
			targetLocationId: asset.locationId,
		});
	}

	// A bought (or composite) asset of a CWIP category moves its cost from Capital Work in Progress to its fixed asset
	// account, dated the day it is available for use.
	private async moveOutOfCwip(m: EntityManager, asset: Asset, doc: Document) {
		const category = await m.findOneByOrFail(AssetCategory, { id: asset.assetCategoryId });
		if (!category.enableCwipAccounting) return;
		if (!asset.purchaseInvoiceId && !asset.purchaseReceiptId && !asset.isCompositeAsset) return;
		const company = await m.findOneByOrFail(Company, { id: asset.companyId });
		await this.checks.fiscalYear(m, company.id, asset.availableForUseDate);
		const costCenterId = asset.costCenterId ?? company.depreciationCostCenterId;
		const lines = new GlLines();
		lines.add(category.fixedAssetAccountId, asset.netPurchaseAmount, costCenterId, {
			againstVoucherType: "Asset",
			againstVoucherNo: doc.name,
		});
		lines.add(
			category.capitalWorkInProgressAccountId ?? company.capitalWorkInProgressAccountId,
			asset.netPurchaseAmount.neg(),
			costCenterId,
			{},
			"Capital Work in Progress account",
		);
		await this.gl.post(
			{
				companyId: company.id,
				voucherNo: doc.name,
				voucherType: "Asset",
				postingDate: asset.availableForUseDate,
				currency: company.currency,
				lines: await lines.toGl(m, company),
			},
			m,
		);
	}

	// Cancelling takes back the asset's movements and its posted depreciation.
	private async cancelAsset(m: EntityManager, doc: Document) {
		const { header, children } = await this.documents.rows(m, "Asset", doc.id, true);
		const asset = header as Asset;
		const status = await this.documents.status(m, "Asset", doc, asset);
		if (DISPOSED.includes(status)) {
			throw invalid(`Asset cannot be cancelled, as it is already ${status}`);
		}
		if (["Out of Order", "In Maintenance"].includes(status)) {
			throw invalid(
				"There are active maintenance or repairs against the asset. You must complete all of them before cancelling the asset.",
			);
		}
		const movements: { id: string; name: string }[] = await m.query(
			`SELECT DISTINCT d.id, d.name FROM asset_movement_items i JOIN documents d ON d.id = i."parentId"
			 WHERE i."assetId" = $1 AND d.docstatus = 1`,
			[asset.id],
		);
		for (const movement of movements) {
			await m.update(Document, { id: movement.id }, { docstatus: 2 });
			await this.audit.record(m, {
				companyId: doc.companyId,
				action: "cancel",
				entityType: "Asset Movement",
				entityId: movement.name,
				changes: { by: doc.name },
			});
			const others = await m.find(AssetMovementItem, { where: { parentId: movement.id } });
			for (const row of others) {
				if (row.assetId !== asset.id) await this.documents.refreshPlacement(m, row.assetId);
			}
		}
		for (const row of children.schedules as AssetDepreciationRow[]) {
			if (row.voucherNo) await this.cancelJournal(m, doc.companyId, row.voucherNo, doc.name);
		}
		// The CWIP transfer, if any.
		await this.gl.reverse(doc.companyId, doc.name, m);
	}

	// Depreciation

	// Posts every depreciation row due on or before the date, asset by asset, each in its own transaction (as
	// ERPNext's daily run does). An asset that fails is reported and the rest go on. The automatic run skips assets
	// out of order or in maintenance; they catch up on a later run.
	async postDue(companyId: string, date: string, automatic = true) {
		if (!isoDate.test(date))
			throw validationError([{ path: ["date"], message: "Enter a date", code: "custom" }]);
		const candidates: { id: string; name: string }[] = await this.dataSource.query(
			`SELECT DISTINCT a.id, d.name FROM assets a JOIN documents d ON d.id = a.id
			 JOIN asset_depreciation_schedules s ON s."parentId" = a.id
			 WHERE a."companyId" = $1 AND d.docstatus = 1 AND a."calculateDepreciation" AND a."disposalDate" IS NULL
			 AND s."voucherNo" IS NULL AND s."scheduleDate" <= $2 ORDER BY d.name`,
			[companyId, date],
		);
		let posted = 0;
		const failed: { asset: string; message: string }[] = [];
		for (const candidate of candidates) {
			try {
				posted += await this.dataSource.transaction(async (m) => {
					const { doc, asset } = await this.lockAsset(m, companyId, candidate.name);
					if (automatic) {
						const status = await this.documents.status(m, "Asset", doc, asset);
						if (!["Submitted", "Partially Depreciated"].includes(status)) return 0;
					}
					return this.postRows(m, asset, doc, date);
				});
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				this.logger.warn(`Depreciation of Asset ${candidate.name} failed: ${message}`);
				failed.push({ asset: candidate.name, message });
			}
		}
		return { posted, failed };
	}

	// One asset's due depreciation, now (the form's action).
	depreciate(companyId: string, name: string, actorId: string) {
		return this.dataSource.transaction(async (m) => {
			const { doc, asset } = await this.lockAsset(m, companyId, name);
			if (doc.docstatus !== 1) throw invalid(`Asset ${name} must be submitted`);
			if (asset.disposalDate) throw invalid(`Asset ${name} has been disposed of`);
			const posted = await this.postRows(m, asset, doc, today());
			if (!posted) throw invalid(`Asset ${name} has no depreciation due`);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "depreciate",
				entityType: "Asset",
				entityId: name,
			});
		});
	}

	// Posts the asset's unposted rows dated on or before upTo: depreciation expense debited, accumulated depreciation
	// credited, one Depreciation Entry per row. Returns how many were posted.
	private async postRows(m: EntityManager, asset: Asset, doc: Document, upTo: string): Promise<number> {
		const rows = await m.find(AssetDepreciationRow, {
			where: { parentId: asset.id, voucherNo: IsNull(), scheduleDate: LessThanOrEqual(upTo) },
			order: { idx: "ASC" },
		});
		if (!rows.length) return 0;
		const company = await m.findOneByOrFail(Company, { id: asset.companyId });
		const category = await m.findOneByOrFail(AssetCategory, { id: asset.assetCategoryId });
		const accounts = await this.documents.depreciationAccounts(m, company, category);
		const costCenterId = asset.costCenterId ?? company.depreciationCostCenterId;
		const against = { againstVoucherType: "Asset", againstVoucherNo: doc.name };
		for (const row of rows) {
			const lines = new GlLines();
			lines.add(accounts.expense, row.depreciationAmount, costCenterId, against);
			lines.add(accounts.accumulated, row.depreciationAmount.neg(), costCenterId, against);
			row.voucherNo = await this.journal(m, company, {
				voucherType: "Depreciation Entry",
				date: row.scheduleDate,
				remark: `Depreciation Entry against ${doc.name} worth ${row.depreciationAmount.toFixed(2)}`,
				lines,
			});
			await m.save(AssetDepreciationRow, row);
			asset.valueAfterDepreciation = asset.valueAfterDepreciation.minus(row.depreciationAmount);
		}
		await m.save(Asset, asset);
		return rows.length;
	}

	// Disposal

	// Scraps a submitted asset on a date (today when none): depreciation up to that date is posted, then the asset
	// leaves the books with its loss on Gain/Loss on Asset Disposal.
	scrap(companyId: string, name: string, actorId: string, body: Row = {}) {
		const date = body.date ?? today();
		if (typeof date !== "string" || !isoDate.test(date)) {
			throw validationError([{ path: ["date"], message: "Enter a date", code: "custom" }]);
		}
		return this.dataSource.transaction(async (m) => {
			const { doc, asset } = await this.lockAsset(m, companyId, name);
			if (doc.docstatus !== 1) throw invalid(`Asset ${name} must be submitted`);
			const status = await this.documents.status(m, "Asset", doc, asset);
			if (DISPOSED.includes(status)) {
				throw invalid(`Asset ${name} cannot be scrapped, as it is already ${status}`);
			}
			if (date > today()) throw invalid("Future date is not allowed");
			if (date < asset.purchaseDate) throw invalid("Scrap date cannot be before purchase date");
			await this.checkAfterLastDepreciation(m, asset, date, "scrapped");
			const company = await m.findOneByOrFail(Company, { id: companyId });
			await this.depreciateTo(m, asset, doc, date);
			const lines = new GlLines();
			await this.disposalLines(m, lines, company, asset, doc.name, ZERO);
			const voucherNo = await this.journal(m, company, {
				voucherType: "Journal Entry",
				date,
				remark: `Scrap Entry for asset ${doc.name}`,
				lines,
			});
			asset.disposalDate = date;
			asset.scrapVoucherNo = voucherNo;
			await m.save(Asset, asset);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "scrap",
				entityType: "Asset",
				entityId: name,
				changes: { date, voucherNo },
			});
		});
	}

	// Brings a scrapped asset back: the scrap voucher is reversed, and so is the depreciation posted for the part of
	// the period up to the scrap date; the schedule runs on as before.
	restore(companyId: string, name: string, actorId: string) {
		return this.dataSource.transaction(async (m) => {
			const { doc, asset } = await this.lockAsset(m, companyId, name);
			if (!asset.scrapVoucherNo) throw invalid(`Asset ${name} cannot be restored, as it is not scrapped`);
			await this.undoDisposalDepreciation(m, asset, doc.name);
			await this.cancelJournal(m, companyId, asset.scrapVoucherNo, doc.name);
			asset.scrapVoucherNo = null;
			asset.disposalDate = null;
			await m.save(Asset, asset);
			await this.documents.reschedule(m, asset);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "restore",
				entityType: "Asset",
				entityId: doc.name,
			});
		});
	}

	// A sales invoice row that sells an asset: checked when the invoice is saved.
	async checkSale(
		m: EntityManager,
		company: Company,
		row: Row,
		label: string,
		isReturn: boolean,
		date: string,
	) {
		if (isReturn) throw invalid(`${label}: Return Against is required for returning asset`);
		const asset = await this.documents.submittedAsset(m, company, row.assetId, "sold");
		const doc = await m.findOneByOrFail(Document, { id: asset.id });
		if (asset.itemId !== row.itemId) throw invalid(`${label}: Asset ${doc.name} is not of this row's item`);
		if (!dec(row.qty).equals(1)) throw invalid(`${label}: an asset is sold with quantity 1`);
		if (date < asset.availableForUseDate) {
			throw invalid(
				`Disposal date ${date} cannot be before available for use date ${asset.availableForUseDate} of the asset.`,
			);
		}
	}

	// Selling an asset on a submitted invoice: depreciation up to the invoice date is posted, and the invoice's own
	// lines take the asset off the books against what it sold for (instead of an income line).
	async sell(
		m: EntityManager,
		company: Company,
		assetId: string,
		date: string,
		amount: Decimal,
		lines: GlLines,
	) {
		const asset = await m.findOneOrFail(Asset, {
			where: { id: assetId },
			lock: { mode: "pessimistic_write" },
		});
		const doc = await m.findOneByOrFail(Document, { id: asset.id });
		const status = await this.documents.status(m, "Asset", doc, asset);
		if (doc.docstatus !== 1 || DISPOSED.includes(status)) {
			throw invalid(`Asset ${doc.name} is ${status} and cannot be sold`);
		}
		await this.checkAfterLastDepreciation(m, asset, date, "sold");
		await this.depreciateTo(m, asset, doc, date);
		await this.disposalLines(m, lines, company, asset, doc.name, amount);
		asset.disposalDate = date;
		await m.save(Asset, asset);
	}

	// A cancelled sale: the asset is back, as when a scrapped one is restored.
	async unsell(m: EntityManager, assetId: string) {
		const asset = await m.findOneOrFail(Asset, {
			where: { id: assetId },
			lock: { mode: "pessimistic_write" },
		});
		const doc = await m.findOneByOrFail(Document, { id: asset.id });
		await this.undoDisposalDepreciation(m, asset, doc.name);
		asset.disposalDate = null;
		await m.save(Asset, asset);
		await this.documents.reschedule(m, asset);
	}

	// A credit note row against a row that sold an asset: one unit of that asset, sold now, returned on or after the
	// sale.
	async checkReturn(m: EntityManager, soldAssetId: string | null, row: Row, label: string, date: string) {
		if (!soldAssetId) throw invalid(`${label}: the returned row did not sell an asset`);
		if (row.assetId && row.assetId !== soldAssetId)
			throw invalid(`${label}: Asset is not the one sold on that row`);
		if (!dec(row.qty).equals(-1)) throw invalid(`${label}: an asset is returned with quantity -1`);
		const asset = await m.findOneByOrFail(Asset, { id: soldAssetId });
		const doc = await m.findOneByOrFail(Document, { id: asset.id });
		if (!asset.disposalDate || asset.scrapVoucherNo || asset.capitalizationId)
			throw invalid(`${label}: Asset ${doc.name} is not sold`);
		if (date < asset.disposalDate) {
			throw invalid(
				`${label}: Asset ${doc.name} cannot be returned before it was sold on ${asset.disposalDate}`,
			);
		}
	}

	// A credit note takes a sold asset back: the disposal comes off (the asset back at its cost, its depreciation back,
	// the gain or loss undone against what is refunded), then the asset is back as when its sale is cancelled.
	async regain(m: EntityManager, company: Company, assetId: string, refund: Decimal, lines: GlLines) {
		const asset = await m.findOneOrFail(Asset, {
			where: { id: assetId },
			lock: { mode: "pessimistic_write" },
		});
		const doc = await m.findOneByOrFail(Document, { id: asset.id });
		if (!asset.disposalDate || asset.scrapVoucherNo || asset.capitalizationId)
			throw invalid(`Asset ${doc.name} is not sold`);
		await this.disposalLines(m, lines, company, asset, doc.name, refund, -1);
		await this.unsell(m, assetId);
	}

	// A cancelled credit note: the asset is sold again on the original invoice's date (the credit note's own GL,
	// reversed by the caller, puts the disposal back).
	// ponytail: refuses when depreciation was posted since the sale date; a capitalized repair or value adjustment
	// made between the return and this cancel is not caught (cancel those first). Store the asset's values on the
	// credit note row, as ERPNext does, if that turns up.
	async resell(m: EntityManager, assetId: string, date: string) {
		const asset = await m.findOneOrFail(Asset, {
			where: { id: assetId },
			lock: { mode: "pessimistic_write" },
		});
		const doc = await m.findOneByOrFail(Document, { id: asset.id });
		const status = await this.documents.status(m, "Asset", doc, asset);
		if (doc.docstatus !== 1 || DISPOSED.includes(status)) {
			throw invalid(`Asset ${doc.name} is ${status}; the credit note that returned it cannot be cancelled`);
		}
		const [last] = await m.query(
			`SELECT MAX("scheduleDate")::text AS date FROM asset_depreciation_schedules
			 WHERE "parentId" = $1 AND "voucherNo" IS NOT NULL`,
			[asset.id],
		);
		if (last?.date && last.date > date) {
			throw invalid(
				`Asset ${doc.name} has depreciation posted after ${date}; the credit note that returned it cannot be cancelled`,
			);
		}
		await this.depreciateTo(m, asset, doc, date);
		asset.disposalDate = date;
		await m.save(Asset, asset);
	}

	private async checkAfterLastDepreciation(m: EntityManager, asset: Asset, date: string, verb: string) {
		const [last] = await m.query(
			`SELECT MAX("scheduleDate")::text AS date FROM asset_depreciation_schedules
			 WHERE "parentId" = $1 AND "voucherNo" IS NOT NULL`,
			[asset.id],
		);
		if (last?.date && date < last.date && date > asset.purchaseDate) {
			throw invalid(`Asset cannot be ${verb} before the last depreciation entry.`);
		}
	}

	private async depreciateTo(m: EntityManager, asset: Asset, doc: Document, date: string) {
		if (!asset.calculateDepreciation) return;
		await this.documents.reschedule(m, asset, date);
		await this.postRows(m, asset, doc, date);
	}

	// The asset leaves the books: its cost out of the fixed asset account, its depreciation out of accumulated
	// depreciation, and the difference between what it sold for and its value to Gain/Loss on Asset Disposal. A
	// return (sign -1) posts the same lines the other way.
	private async disposalLines(
		m: EntityManager,
		lines: GlLines,
		company: Company,
		asset: Asset,
		assetName: string,
		sellingAmount: Decimal,
		sign: 1 | -1 = 1,
	) {
		const category = await m.findOneByOrFail(AssetCategory, { id: asset.assetCategoryId });
		const gross = grossValue(asset);
		const accumulated = gross.minus(asset.valueAfterDepreciation);
		const costCenterId = asset.costCenterId ?? company.depreciationCostCenterId;
		const against = { againstVoucherType: "Asset", againstVoucherNo: assetName };
		lines.add(category.fixedAssetAccountId, gross.neg().mul(sign), costCenterId, against);
		lines.add(
			category.accumulatedDepreciationAccountId ?? company.accumulatedDepreciationAccountId,
			accumulated.mul(sign),
			costCenterId,
			against,
			"accumulated depreciation account",
		);
		lines.add(
			company.disposalAccountId,
			sellingAmount.minus(asset.valueAfterDepreciation).neg().mul(sign),
			costCenterId,
			{},
			"Gain/Loss Account on Asset Disposal",
		);
	}

	// The depreciation posted on the disposal date is reversed, unless that was a regular schedule date in the past.
	private async undoDisposalDepreciation(m: EntityManager, asset: Asset, assetName: string) {
		const rows = await m.find(AssetDepreciationRow, { where: { parentId: asset.id }, order: { idx: "ASC" } });
		const index = rows.findIndex((row) => row.scheduleDate === asset.disposalDate && row.voucherNo);
		if (index < 0) return;
		const row = rows[index];
		const start = asset.depreciationStartDate!;
		let regular = addMonths(start, index * asset.frequencyOfDepreciation!);
		if (isLastDayOfMonth(start)) regular = lastDayOfMonth(regular);
		if (regular === asset.disposalDate && asset.disposalDate <= today()) return;
		await this.cancelJournal(m, asset.companyId, row.voucherNo!, assetName);
		row.voucherNo = null;
		await m.save(AssetDepreciationRow, row);
		asset.valueAfterDepreciation = asset.valueAfterDepreciation.plus(row.depreciationAmount);
	}

	private async lockAsset(m: EntityManager, companyId: string, name: string) {
		const doc = await m.findOne(Document, {
			where: { companyId, doctype: "Asset", name },
			lock: { mode: "pessimistic_write" },
		});
		if (!doc) throw new NotFoundException(`Asset ${name} not found`);
		const asset = await m.findOneOrFail(Asset, {
			where: { id: doc.id },
			lock: { mode: "pessimistic_write" },
		});
		return { doc, asset };
	}

	// Asset Movement

	// Submitting checks the rows again against where the assets are now; both submit and cancel set each asset's
	// location and custodian from its latest submitted movements.
	private async moveAssets(m: EntityManager, doc: Document, submitting: boolean) {
		const { header, children } = await this.documents.rows(m, "Asset Movement", doc.id, true);
		const rows = children.assets as AssetMovementItem[];
		if (submitting) {
			const company = await m.findOneByOrFail(Company, { id: doc.companyId });
			await this.documents.checkMovement(
				m,
				company,
				{ ...header, assets: rows.map((row) => ({ ...row })) },
				doc.id,
			);
		}
		// The lifecycle saves the new docstatus after this handler; until then this movement counts by hand.
		await m.update(Document, { id: doc.id }, { docstatus: submitting ? 1 : 2 });
		for (const row of rows) await this.documents.refreshPlacement(m, row.assetId);
	}

	// Asset Repair

	// A completed repair is submitted. Its spare parts leave stock (dated the completion date) and add to its cost.
	// When the cost is capitalized, the invoices' expense and the parts move onto the fixed asset account, the asset is
	// worth that much more (and lives longer, when months are added), and its schedule is worked out again; otherwise
	// the parts are expensed to Stock Adjustment. Cancelling undoes it.
	private async repair(m: EntityManager, doc: Document, direction: 1 | -1) {
		const { header, children } = await this.documents.rows(m, "Asset Repair", doc.id, true);
		const repair = header as AssetRepair;
		const parts = children.stockItems as AssetRepairStockItem[];
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		if (direction === 1) {
			if (repair.repairStatus !== "Completed") {
				throw invalid("Only an Asset Repair with Repair Status Completed can be submitted.");
			}
			await this.documents.checkRepairInvoices(m, company, children.invoices, doc.id);
		}
		const asset = await m.findOneOrFail(Asset, {
			where: { id: repair.assetId },
			lock: { mode: "pessimistic_write" },
		});
		const assetDoc = await m.findOneByOrFail(Document, { id: asset.id });
		if (direction === 1 && parts.length) {
			const entries = await this.stock.post(
				{
					companyId: doc.companyId,
					voucherNo: doc.name,
					voucherType: "Asset Repair",
					postingDate: repair.completionDate!,
					lines: parts.map((row) => ({
						itemId: row.itemId,
						warehouseId: row.warehouseId,
						qty: row.qty.neg(),
						batchId: row.batchId,
						serialNos: row.serialNos,
					})),
				},
				m,
			);
			parts.forEach((row, k) => {
				row.amount = entries[k].stockValueDifference.neg();
				row.valuationRate = row.amount.div(row.qty).toDecimalPlaces(4);
			});
			await m.save(AssetRepairStockItem, parts);
			repair.consumedItemsCost = parts.reduce((sum, row) => sum.plus(row.amount), ZERO);
			await m.save(AssetRepair, repair);
		}
		const capitalized = repair.capitalizeRepairCost ? repair.repairCost.plus(repair.consumedItemsCost) : ZERO;
		if (capitalized.gt(0) && asset.disposalDate) {
			throw invalid(`Asset ${assetDoc.name} has been disposed of; its repairs can no longer change`);
		}
		if (direction === 1) {
			const lines = new GlLines();
			lines.add(
				company.defaultInventoryAccountId,
				repair.consumedItemsCost.neg(),
				null,
				{},
				"default inventory account",
			);
			if (capitalized.gt(0)) {
				const category = await m.findOneByOrFail(AssetCategory, { id: asset.assetCategoryId });
				for (const row of children.invoices as AssetRepairInvoice[]) {
					lines.add(row.expenseAccountId, row.repairCost.neg(), repair.costCenterId);
				}
				lines.add(category.fixedAssetAccountId, capitalized, repair.costCenterId, {
					againstVoucherType: "Asset",
					againstVoucherNo: assetDoc.name,
				});
			} else {
				lines.add(
					company.stockAdjustmentAccountId,
					repair.consumedItemsCost,
					repair.costCenterId,
					{},
					"stock adjustment account",
				);
			}
			const posted = await lines.toGl(m, company);
			if (posted.length) {
				await this.checks.fiscalYear(m, doc.companyId, repair.completionDate!);
				await this.gl.post(
					{
						companyId: doc.companyId,
						voucherNo: doc.name,
						voucherType: "Asset Repair",
						postingDate: repair.completionDate!,
						currency: company.currency,
						lines: posted,
					},
					m,
				);
			}
		} else {
			await this.gl.reverse(doc.companyId, doc.name, m);
			await this.stock.reverse(doc.companyId, doc.name, m);
		}
		if (capitalized.isZero()) return;
		const cost = capitalized.mul(direction);
		asset.additionalAssetCost = asset.additionalAssetCost.plus(cost);
		asset.valueAfterDepreciation = asset.valueAfterDepreciation.plus(cost);
		asset.increaseInAssetLife += repair.increaseInAssetLife * direction;
		await m.save(Asset, asset);
		await this.documents.reschedule(m, asset);
	}

	// Asset Capitalization

	// Stock, assets and services built into a draft composite asset: the stock leaves at FIFO, each consumed asset is
	// depreciated to the date and leaves the books at its value (Capitalized), services leave their expense accounts,
	// and the target's CWIP (when its category uses it) or fixed asset account takes the total, as does its cost.
	private async capitalize(m: EntityManager, doc: Document) {
		const { header, children } = await this.documents.rows(m, "Asset Capitalization", doc.id, true);
		const capitalization = header as AssetCapitalization;
		const stockItems = children.stockItems as AssetCapitalizationStockItem[];
		const assetItems = children.assetItems as AssetCapitalizationAssetItem[];
		const serviceItems = children.serviceItems as AssetCapitalizationServiceItem[];
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const date = capitalization.postingDate;
		await this.checks.fiscalYear(m, company.id, date);
		const target = await this.documents.compositeTarget(m, company, capitalization.targetAssetId);
		const targetDoc = await m.findOneByOrFail(Document, { id: target.id });
		const lines = new GlLines();
		const costCenterId = capitalization.costCenterId;

		const entries = stockItems.length
			? await this.stock.post(
					{
						companyId: company.id,
						voucherNo: doc.name,
						voucherType: "Asset Capitalization",
						postingDate: date,
						lines: stockItems.map((row) => ({
							itemId: row.itemId,
							warehouseId: row.warehouseId,
							qty: row.qty.neg(),
							batchId: row.batchId,
							serialNos: row.serialNos,
						})),
					},
					m,
				)
			: [];
		stockItems.forEach((row, k) => {
			row.amount = entries[k].stockValueDifference.neg();
			row.valuationRate = row.amount.div(row.qty).toDecimalPlaces(4);
			lines.add(company.defaultInventoryAccountId, row.amount.neg(), null, {}, "default inventory account");
		});
		for (const row of assetItems) {
			const { doc: assetDoc, asset } = await this.lockAssetById(m, row.assetId);
			const status = await this.documents.status(m, "Asset", assetDoc, asset);
			if (assetDoc.docstatus !== 1 || DISPOSED.includes(status)) {
				throw invalid(`Consumed Asset ${assetDoc.name} cannot be ${status}`);
			}
			await this.checkAfterLastDepreciation(m, asset, date, "capitalized");
			await this.depreciateTo(m, asset, assetDoc, date);
			row.assetValue = asset.valueAfterDepreciation;
			await this.disposalLines(m, lines, company, asset, assetDoc.name, asset.valueAfterDepreciation);
			asset.disposalDate = date;
			asset.capitalizationId = doc.id;
			await m.save(Asset, asset);
		}
		for (const row of serviceItems) lines.add(row.expenseAccountId, row.amount.neg(), costCenterId);
		const sum = (rows: { amount?: Decimal; assetValue?: Decimal }[]) =>
			rows.reduce((total, row) => total.plus(row.amount ?? row.assetValue ?? ZERO), ZERO);
		capitalization.stockItemsTotal = sum(stockItems);
		capitalization.assetItemsTotal = sum(assetItems);
		capitalization.serviceItemsTotal = sum(serviceItems);
		capitalization.totalValue = capitalization.stockItemsTotal
			.plus(capitalization.assetItemsTotal)
			.plus(capitalization.serviceItemsTotal);
		await m.save(AssetCapitalizationStockItem, stockItems);
		await m.save(AssetCapitalizationAssetItem, assetItems);
		await m.save(AssetCapitalization, capitalization);

		const category = await m.findOneByOrFail(AssetCategory, { id: target.assetCategoryId });
		const targetAccount = category.enableCwipAccounting
			? (category.capitalWorkInProgressAccountId ?? company.capitalWorkInProgressAccountId)
			: category.fixedAssetAccountId;
		lines.add(targetAccount, capitalization.totalValue, costCenterId, {
			againstVoucherType: "Asset",
			againstVoucherNo: targetDoc.name,
		});
		await this.gl.post(
			{
				companyId: company.id,
				voucherNo: doc.name,
				voucherType: "Asset Capitalization",
				postingDate: date,
				currency: company.currency,
				lines: await lines.toGl(m, company),
			},
			m,
		);
		await this.documents.addToComposite(m, target, capitalization.totalValue);
	}

	// Cancelling: only while the target is still a draft. Stock comes back, the consumed assets are restored as on a
	// cancelled sale, and the target loses the cost.
	private async uncapitalize(m: EntityManager, doc: Document) {
		const { header, children } = await this.documents.rows(m, "Asset Capitalization", doc.id, true);
		const capitalization = header as AssetCapitalization;
		const target = await m.findOneOrFail(Asset, {
			where: { id: capitalization.targetAssetId },
			lock: { mode: "pessimistic_write" },
		});
		const targetDoc = await m.findOneByOrFail(Document, { id: target.id });
		if (targetDoc.docstatus === 1) {
			throw invalid(
				`Cancel the submitted Target Asset ${targetDoc.name} before cancelling this Asset Capitalization`,
			);
		}
		await this.gl.reverse(doc.companyId, doc.name, m);
		await this.stock.reverse(doc.companyId, doc.name, m);
		for (const row of children.assetItems as AssetCapitalizationAssetItem[]) {
			const { asset } = await this.lockAssetById(m, row.assetId);
			asset.capitalizationId = null;
			await m.save(Asset, asset);
			await this.unsell(m, asset.id);
		}
		if (targetDoc.docstatus === 0)
			await this.documents.addToComposite(m, target, capitalization.totalValue.neg());
	}

	private async lockAssetById(m: EntityManager, id: string) {
		const asset = await m.findOneOrFail(Asset, { where: { id }, lock: { mode: "pessimistic_write" } });
		return { asset, doc: await m.findOneByOrFail(Document, { id }) };
	}

	// Asset Value Adjustment

	// Submitting posts the difference by a Journal Entry (fixed asset account against the difference account), sets
	// the asset's value to the new value and works its unposted depreciation out again. Cancelling undoes it.
	private async adjust(m: EntityManager, doc: Document, direction: 1 | -1) {
		const adjustment = (await this.documents.rows(m, "Asset Value Adjustment", doc.id, true))
			.header as AssetValueAdjustment;
		const asset = await m.findOneOrFail(Asset, {
			where: { id: adjustment.assetId },
			lock: { mode: "pessimistic_write" },
		});
		const assetDoc = await m.findOneByOrFail(Document, { id: asset.id });
		if (asset.disposalDate) throw invalid(`Asset ${assetDoc.name} is disposed, its value cannot be adjusted`);
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		if (direction === 1) {
			if (assetDoc.docstatus !== 1) throw invalid(`Asset ${assetDoc.name} must be submitted`);
			await this.documents.checkAdjustment(m, asset, adjustment.date);
			// The value may have moved since the draft was saved (depreciation posted): the difference is from now.
			adjustment.currentAssetValue = asset.valueAfterDepreciation;
			adjustment.differenceAmount = adjustment.newAssetValue.minus(asset.valueAfterDepreciation);
			if (adjustment.differenceAmount.isZero()) {
				throw invalid("New Asset Value is the same as the current asset value");
			}
			const category = await m.findOneByOrFail(AssetCategory, { id: asset.assetCategoryId });
			const costCenterId = adjustment.costCenterId ?? asset.costCenterId ?? company.depreciationCostCenterId;
			const against = { againstVoucherType: "Asset", againstVoucherNo: assetDoc.name };
			const lines = new GlLines();
			lines.add(category.fixedAssetAccountId, adjustment.differenceAmount, costCenterId, against);
			lines.add(adjustment.differenceAccountId, adjustment.differenceAmount.neg(), costCenterId, against);
			adjustment.journalEntry = await this.journal(m, company, {
				voucherType: "Journal Entry",
				date: adjustment.date,
				remark: `Revaluation Entry against ${assetDoc.name} worth ${adjustment.differenceAmount.toFixed(2)}`,
				lines,
			});
			await m.save(AssetValueAdjustment, adjustment);
		} else if (adjustment.journalEntry) {
			await this.cancelJournal(m, doc.companyId, adjustment.journalEntry, doc.name);
		}
		const change = adjustment.differenceAmount.mul(direction);
		asset.valueAdjustmentAmount = asset.valueAdjustmentAmount.plus(change);
		asset.valueAfterDepreciation = asset.valueAfterDepreciation.plus(change);
		await m.save(Asset, asset);
		await this.documents.reschedule(m, asset);
	}

	// Asset Maintenance Log

	// A completed log moves its task's next due date on from the completion date; a cancelled one cancels the task.
	// The plan's next open log follows.
	private async submitLog(m: EntityManager, doc: Document) {
		const log = (await this.documents.rows(m, "Asset Maintenance Log", doc.id, true))
			.header as AssetMaintenanceLog;
		if (!["Completed", "Cancelled"].includes(log.maintenanceStatus)) {
			throw invalid("Maintenance Status has to be Cancelled or Completed to Submit");
		}
		const task = await m.findOneOrFail(AssetMaintenanceTask, {
			where: { id: log.taskId },
			lock: { mode: "pessimistic_write" },
		});
		if (log.maintenanceStatus === "Completed") {
			if (task.lastCompletionDate !== log.completionDate) {
				task.lastCompletionDate = log.completionDate;
				task.nextDueDate = nextDueDate(task.periodicity, null, task.endDate, log.completionDate);
				task.maintenanceStatus = "Planned";
			}
		} else {
			task.maintenanceStatus = "Cancelled";
		}
		await m.save(AssetMaintenanceTask, task);
		await syncMaintenanceLogs(
			m,
			doc.companyId,
			await m.findOneByOrFail(AssetMaintenance, { id: log.assetMaintenanceId }),
		);
	}

	// Cancelling the log that last completed its task puts the task's due date back.
	private async cancelLog(m: EntityManager, doc: Document) {
		const log = (await this.documents.rows(m, "Asset Maintenance Log", doc.id, true))
			.header as AssetMaintenanceLog;
		if (log.maintenanceStatus !== "Completed") return;
		const task = await m.findOneOrFail(AssetMaintenanceTask, {
			where: { id: log.taskId },
			lock: { mode: "pessimistic_write" },
		});
		if (task.lastCompletionDate !== log.completionDate) return;
		const [previous] = await m.query(
			`SELECT MAX(l."completionDate")::text AS date FROM asset_maintenance_logs l JOIN documents d ON d.id = l.id
			 WHERE l."taskId" = $1 AND d.docstatus = 1 AND l."maintenanceStatus" = 'Completed' AND l.id <> $2`,
			[task.id, doc.id],
		);
		task.lastCompletionDate = previous?.date ?? null;
		task.nextDueDate = log.dueDate;
		await m.save(AssetMaintenanceTask, task);
		await syncMaintenanceLogs(
			m,
			doc.companyId,
			await m.findOneByOrFail(AssetMaintenance, { id: log.assetMaintenanceId }),
		);
	}
}

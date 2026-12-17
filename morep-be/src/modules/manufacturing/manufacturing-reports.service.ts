import { Injectable } from "@nestjs/common";
import Decimal from "decimal.js";
import { DataSource } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { Document } from "../platform/entities/document.entity";
import { today } from "../transactions/document-tables";
import { Bom, BomItem } from "./entities/manufacturing.entity";
import { ManufacturingDocumentsService } from "./manufacturing-documents.service";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86400000;
const plain = (value: unknown) => (value == null ? null : new Decimal(value as string).toString());

export interface ManufacturingFilters {
	fromDate?: string;
	toDate?: string;
	bomId?: string;
	warehouseId?: string;
}

// The manufacturing reports (ERPNext's work_order_summary, bom_stock_report, job_card_summary, downtime_analysis,
// production_analytics and bom_explorer), scoped to the company.
@Injectable()
export class ManufacturingReportsService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly documents: ManufacturingDocumentsService,
	) {}

	private date(value: string | undefined, fallback: string, field: string) {
		if (!value) return fallback;
		if (!isoDate.test(value)) throw new BusinessRuleException(`${field} must be a date (YYYY-MM-DD)`);
		return value;
	}

	private async bom(companyId: string, id: string | undefined) {
		if (!id) throw new BusinessRuleException("Choose a BOM");
		const bom = await this.dataSource.manager.findOneBy(Bom, { companyId, id });
		if (!bom) throw new BusinessRuleException("BOM does not exist");
		return bom;
	}

	// Per work order: quantity, produced, status, age (days since the planned start) and lead time (start to the last
	// manufacture).
	async workOrderSummary(companyId: string) {
		const m = this.dataSource.manager;
		const rows: Row[] = await m.query(
			`SELECT w.*, d.name, d.docstatus, i.name AS item, w."plannedStartDate"::text AS "plannedStartDate",
				(SELECT MAX(s."postingDate")::text FROM stock_entries s JOIN documents sd ON sd.id = s.id
					WHERE s."workOrderId" = w.id AND s.purpose = 'Manufacture' AND sd.docstatus = 1) AS "completedOn"
			 FROM work_orders w JOIN documents d ON d.id = w.id JOIN items i ON i.id = w."productionItemId"
			 WHERE w."companyId" = $1 AND d.docstatus < 2 ORDER BY d.name`,
			[companyId],
		);
		return Promise.all(
			rows.map(async (row) => ({
				workOrder: row.name,
				item: row.item,
				qty: plain(row.qty),
				producedQty: plain(row.producedQty),
				status: await this.documents.status(m, "Work Order", row.docstatus, row),
				age: Math.max(0, day(today()) - day(row.plannedStartDate)),
				leadTime: row.completedOn ? day(row.completedOn) - day(row.plannedStartDate) : null,
			})),
		);
	}

	// Each BOM item: what one unit needs, what is in stock (in the warehouse, else everywhere), and how many units
	// that stock can make; the BOM can make the least of them.
	async bomStockReport(companyId: string, filters: ManufacturingFilters) {
		const bom = await this.bom(companyId, filters.bomId);
		const rows: Row[] = await this.dataSource.query(
			`SELECT i.name AS item, b."itemId", b."stockQty"::text AS "stockQty",
				COALESCE((SELECT SUM(s."actualQty") FROM stock_ledger_entries s WHERE s."companyId" = $1 AND s."itemId" = b."itemId"
					AND ($3::uuid IS NULL OR s."warehouseId" = $3)), 0)::text AS "inStock"
			 FROM bom_items b JOIN items i ON i.id = b."itemId" WHERE b."parentId" = $2 ORDER BY b.idx`,
			[companyId, bom.id, filters.warehouseId || null],
		);
		const items = rows.map((row) => {
			const perUnit = new Decimal(row.stockQty).div(bom.quantity);
			const inStock = new Decimal(row.inStock);
			return {
				item: row.item,
				requiredQty: perUnit.toDecimalPlaces(4).toString(),
				inStock: inStock.toString(),
				buildable: perUnit.isZero() ? null : inStock.div(perUnit).floor().toNumber(),
			};
		});
		const buildable = items.reduce(
			(least, row) => (row.buildable === null ? least : Math.min(least, row.buildable)),
			Number.POSITIVE_INFINITY,
		);
		return { items, buildable: Number.isFinite(buildable) ? buildable : 0 };
	}

	async jobCardSummary(companyId: string) {
		const m = this.dataSource.manager;
		const rows: Row[] = await m.query(
			`SELECT c.*, d.name, d.docstatus, wd.name AS "workOrder", o.name AS operation, ws.name AS workstation
			 FROM job_cards c JOIN documents d ON d.id = c.id JOIN documents wd ON wd.id = c."workOrderId"
			 JOIN operations o ON o.id = c."operationId" JOIN workstations ws ON ws.id = c."workstationId"
			 WHERE c."companyId" = $1 AND d.docstatus < 2 ORDER BY d.name`,
			[companyId],
		);
		return Promise.all(
			rows.map(async (row) => ({
				jobCard: row.name,
				workOrder: row.workOrder,
				operation: row.operation,
				workstation: row.workstation,
				forQuantity: plain(row.forQuantity),
				completedQty: plain(row.totalCompletedQty),
				timeInMins: plain(row.totalTimeInMins),
				status: await this.documents.status(m, "Job Card", row.docstatus, row),
			})),
		);
	}

	// Per workstation: downtime entries starting in the period and their minutes (open ones to now).
	async downtimeAnalysis(companyId: string, filters: ManufacturingFilters) {
		const from = this.date(filters.fromDate, "1900-01-01", "fromDate");
		const to = this.date(filters.toDate, today(), "toDate");
		const rows: Row[] = await this.dataSource.query(
			`SELECT w.name AS workstation, COUNT(*)::int AS entries,
				SUM(EXTRACT(EPOCH FROM (COALESCE(e."toTime", now()) - e."fromTime")) / 60)::numeric(18,2)::text AS minutes
			 FROM downtime_entries e JOIN workstations w ON w.id = e."workstationId"
			 WHERE e."companyId" = $1 AND e."fromTime"::date BETWEEN $2 AND $3 GROUP BY w.name ORDER BY w.name`,
			[companyId, from, to],
		);
		return rows.map((row) => ({ ...row, minutes: plain(row.minutes) }));
	}

	// Quantity produced per item per month, from submitted Manufacture entries' finished rows.
	async productionAnalytics(companyId: string, filters: ManufacturingFilters) {
		const from = this.date(filters.fromDate, "1900-01-01", "fromDate");
		const to = this.date(filters.toDate, today(), "toDate");
		const rows: Row[] = await this.dataSource.query(
			`SELECT i.name AS item, to_char(s."postingDate", 'YYYY-MM') AS month, SUM(r."transferQty")::text AS qty
			 FROM stock_entry_items r JOIN stock_entries s ON s.id = r."parentId" JOIN documents d ON d.id = s.id
			 JOIN items i ON i.id = r."itemId"
			 WHERE s."companyId" = $1 AND d.docstatus = 1 AND s.purpose = 'Manufacture' AND r."isFinishedItem"
				AND s."postingDate" BETWEEN $2 AND $3
			 GROUP BY i.name, 2 ORDER BY 2, i.name`,
			[companyId, from, to],
		);
		return rows.map((row) => ({ ...row, qty: plain(row.qty) }));
	}

	// A BOM's tree: each row with its level and the quantity one unit of the top item needs.
	async bomExplorer(companyId: string, filters: ManufacturingFilters) {
		const top = await this.bom(companyId, filters.bomId);
		const m = this.dataSource.manager;
		const out: Row[] = [];
		const walk = async (bom: Bom, factor: Decimal, level: number) => {
			for (const row of await m.find(BomItem, { where: { parentId: bom.id }, order: { idx: "ASC" } })) {
				const qty = row.stockQty.div(bom.quantity).mul(factor);
				const [item] = await m.query(`SELECT name FROM items WHERE id = $1`, [row.itemId]);
				const child = row.bomId ? await m.findOneByOrFail(Bom, { id: row.bomId }) : null;
				const childDoc = child ? await m.findOneByOrFail(Document, { id: child.id }) : null;
				out.push({
					level,
					item: item.name,
					qty: qty.toDecimalPlaces(4).toString(),
					bom: childDoc?.name ?? null,
				});
				if (child) await walk(child, qty, level + 1);
			}
		};
		await walk(top, new Decimal(1), 0);
		return out;
	}
}

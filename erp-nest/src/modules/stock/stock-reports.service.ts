import { Injectable } from "@nestjs/common";
import Decimal from "decimal.js";
import { DataSource } from "typeorm";
import { validationError } from "../../common/errors";
import { StockLedgerEntry } from "../platform/entities/stock-ledger-entry.entity";
import { replayLayers } from "../platform/stock-ledger.service";
import { today } from "../transactions/document-tables";

export interface StockFilters {
	from?: string;
	to?: string;
	date?: string;
	itemId?: string;
	warehouseId?: string;
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const uuid = /^[0-9a-f-]{36}$/i;

// Ledger rows that still count: neither a reversal nor a row a reversal cancelled (as ERPNext leaves out cancelled
// entries).
const LIVE = `NOT s."isReversal" AND NOT EXISTS (
	SELECT 1 FROM stock_ledger_entries r WHERE r."reversesId" = s.id)`;

// Stock Balance, Stock Ledger, Stock Ageing, Stock Projected Qty and batch balances, read from the stock ledger. Every
// query is scoped to the company.
@Injectable()
export class StockReportsService {
	constructor(private readonly dataSource: DataSource) {}

	// Opening, in, out and closing quantity and value per item and warehouse over a period.
	async balance(companyId: string, filters: StockFilters) {
		const from = this.date(filters.from, "from", "1900-01-01");
		const to = this.date(filters.to, "to", today());
		const { where, params } = this.scope(companyId, filters, 3);
		const rows = await this.dataSource.query(
			`SELECT s."itemId", i.name AS item, i."itemName", s."warehouseId", w.name AS warehouse,
				COALESCE(SUM(s."actualQty") FILTER (WHERE s."postingDate" < $1), 0)::text AS "openingQty",
				COALESCE(SUM(s."stockValueDifference") FILTER (WHERE s."postingDate" < $1), 0)::text AS "openingValue",
				COALESCE(SUM(s."actualQty") FILTER (WHERE s."postingDate" >= $1 AND s."actualQty" > 0), 0)::text AS "inQty",
				COALESCE(SUM(s."stockValueDifference") FILTER (WHERE s."postingDate" >= $1 AND (s."actualQty" > 0
					OR (s."actualQty" = 0 AND s."stockValueDifference" > 0))), 0)::text AS "inValue",
				COALESCE(-SUM(s."actualQty") FILTER (WHERE s."postingDate" >= $1 AND s."actualQty" < 0), 0)::text AS "outQty",
				COALESCE(-SUM(s."stockValueDifference") FILTER (WHERE s."postingDate" >= $1 AND (s."actualQty" < 0
					OR (s."actualQty" = 0 AND s."stockValueDifference" < 0))), 0)::text AS "outValue",
				SUM(s."actualQty")::text AS "balanceQty", SUM(s."stockValueDifference")::text AS "balanceValue"
			 FROM stock_ledger_entries s JOIN items i ON i.id = s."itemId" JOIN warehouses w ON w.id = s."warehouseId"
			 WHERE ${where} AND s."postingDate" <= $2 AND ${LIVE}
			 GROUP BY s."itemId", i.name, i."itemName", s."warehouseId", w.name ORDER BY i.name, w.name`,
			[from, to, ...params],
		);
		return rows.map((row: Record<string, string>) => ({
			...row,
			valuationRate: new Decimal(row.balanceQty).isZero()
				? "0"
				: new Decimal(row.balanceValue).div(row.balanceQty).toDecimalPlaces(4).toString(),
		}));
	}

	// Each live ledger row in the period, with the running quantity and value of its item and warehouse.
	async ledger(companyId: string, filters: StockFilters) {
		const from = this.date(filters.from, "from", "1900-01-01");
		const to = this.date(filters.to, "to", today());
		const { where, params } = this.scope(companyId, filters, 3);
		return this.dataSource.query(
			`SELECT * FROM (
				SELECT s.id, s."postingDate"::text AS "postingDate", s."voucherType", s."voucherNo", s."itemId",
					i.name AS item, s."warehouseId", w.name AS warehouse, b.name AS batch, s."serialNos",
					s."actualQty"::text AS "actualQty", s."incomingRate"::text AS "incomingRate",
					s."valuationRate"::text AS "valuationRate", s."stockValueDifference"::text AS "stockValueDifference",
					SUM(s."actualQty") OVER running::text AS "balanceQty",
					SUM(s."stockValueDifference") OVER running::text AS "balanceValue"
				FROM stock_ledger_entries s JOIN items i ON i.id = s."itemId" JOIN warehouses w ON w.id = s."warehouseId"
				LEFT JOIN batches b ON b.id = s."batchId"
				WHERE ${where} AND s."postingDate" <= $2 AND ${LIVE}
				WINDOW running AS (PARTITION BY s."itemId", s."warehouseId" ORDER BY s."postingDate", s.id)
			) rows WHERE "postingDate" >= $1 ORDER BY "postingDate", id`,
			[from, to, ...params],
		);
	}

	// What is in stock on a date by how long it has been there (FIFO layers by the date they arrived).
	async ageing(companyId: string, filters: StockFilters) {
		const date = this.date(filters.date, "date", today());
		const { where, params } = this.scope(companyId, filters, 2);
		const rows: (Omit<StockLedgerEntry, "item" | "warehouse"> & { item: string; warehouse: string })[] =
			await this.dataSource.query(
				`SELECT s.*, s."postingDate"::text AS "postingDate", i.name AS item, w.name AS warehouse
			 FROM stock_ledger_entries s JOIN items i ON i.id = s."itemId" JOIN warehouses w ON w.id = s."warehouseId"
			 WHERE ${where} AND s."postingDate" <= $1 ORDER BY s.id`,
				[date, ...params],
			);
		const groups = new Map<string, typeof rows>();
		for (const row of rows) {
			const key = `${row.itemId}|${row.warehouseId}`;
			groups.set(key, [...(groups.get(key) ?? []), row]);
		}
		const day = (value: string) => Date.parse(`${value}T00:00:00Z`) / 86400000;
		const out: Record<string, string>[] = [];
		for (const group of groups.values()) {
			const typed = group.map((row) => ({
				...row,
				actualQty: new Decimal(row.actualQty),
				stockValueDifference: new Decimal(row.stockValueDifference),
			}));
			const arrived = new Map(typed.map((row) => [row.id, row.postingDate]));
			const layers = replayLayers(typed as unknown as StockLedgerEntry[]);
			if (!layers.length) continue;
			const buckets = [new Decimal(0), new Decimal(0), new Decimal(0), new Decimal(0)];
			let qty = new Decimal(0);
			let value = new Decimal(0);
			let ageTimesQty = new Decimal(0);
			for (const layer of layers) {
				const age = day(date) - day(arrived.get(layer.sourceId)!);
				const bucket = age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3;
				buckets[bucket] = buckets[bucket].plus(layer.qty);
				qty = qty.plus(layer.qty);
				value = value.plus(layer.value);
				ageTimesQty = ageTimesQty.plus(layer.qty.mul(age));
			}
			out.push({
				itemId: group[0].itemId,
				item: group[0].item,
				warehouseId: group[0].warehouseId,
				warehouse: group[0].warehouse,
				qty: qty.toString(),
				value: value.toString(),
				averageAge: ageTimesQty.div(qty).toDecimalPlaces(2).toString(),
				"0-30": buckets[0].toString(),
				"31-60": buckets[1].toString(),
				"61-90": buckets[2].toString(),
				"90+": buckets[3].toString(),
			});
		}
		return out.sort((a, b) => a.item.localeCompare(b.item) || a.warehouse.localeCompare(b.warehouse));
	}

	// Actual, ordered (submitted purchase orders not yet received), reserved (sales orders not yet delivered) and
	// projected quantity per item and warehouse.
	async projected(companyId: string, filters: StockFilters) {
		const params: unknown[] = [companyId];
		const extra = (column: string) => {
			let sql = "";
			if (filters.itemId) {
				params.push(this.id(filters.itemId, "itemId"));
				sql += ` AND ${column}."itemId" = $${params.length}`;
			}
			if (filters.warehouseId) {
				params.push(this.id(filters.warehouseId, "warehouseId"));
				sql += ` AND ${column}."warehouseId" = $${params.length}`;
			}
			return sql;
		};
		const actual = extra("s");
		const ordered = extra("r");
		const reserved = extra("r");
		const rows = await this.dataSource.query(
			`SELECT q."itemId", i.name AS item, q."warehouseId", w.name AS warehouse,
				SUM(q.actual)::text AS "actualQty", SUM(q.ordered)::text AS "orderedQty", SUM(q.reserved)::text AS "reservedQty",
				(SUM(q.actual) + SUM(q.ordered) - SUM(q.reserved))::text AS "projectedQty"
			 FROM (
				SELECT s."itemId", s."warehouseId", s."actualQty" AS actual, 0 AS ordered, 0 AS reserved
				FROM stock_ledger_entries s WHERE s."companyId" = $1${actual}
				UNION ALL
				SELECT r."itemId", r."warehouseId", 0, GREATEST(r."stockQty" - r."receivedQty", 0), 0
				FROM purchase_order_items r JOIN purchase_orders o ON o.id = r."parentId" JOIN documents d ON d.id = o.id
				JOIN items it ON it.id = r."itemId"
				WHERE o."companyId" = $1 AND d.docstatus = 1 AND NOT o.closed AND it."isStockItem"
				AND r."warehouseId" IS NOT NULL${ordered}
				UNION ALL
				SELECT r."itemId", r."warehouseId", 0, 0, GREATEST(r."stockQty" - r."deliveredQty", 0)
				FROM sales_order_items r JOIN sales_orders o ON o.id = r."parentId" JOIN documents d ON d.id = o.id
				JOIN items it ON it.id = r."itemId"
				WHERE o."companyId" = $1 AND d.docstatus = 1 AND NOT o.closed AND it."isStockItem"
				AND r."warehouseId" IS NOT NULL${reserved}
			 ) q JOIN items i ON i.id = q."itemId" JOIN warehouses w ON w.id = q."warehouseId"
			 GROUP BY q."itemId", i.name, q."warehouseId", w.name ORDER BY i.name, w.name`,
			params,
		);
		return rows;
	}

	// Each batch's quantity per warehouse (batches with stock only), with its expiry.
	async batches(companyId: string, filters: StockFilters) {
		const { where, params } = this.scope(companyId, filters, 1);
		return this.dataSource.query(
			`SELECT s."batchId", b.name AS batch, b."expiryDate"::text AS "expiryDate", s."itemId", i.name AS item,
				s."warehouseId", w.name AS warehouse, SUM(s."actualQty")::text AS qty
			 FROM stock_ledger_entries s JOIN batches b ON b.id = s."batchId" JOIN items i ON i.id = s."itemId"
			 JOIN warehouses w ON w.id = s."warehouseId"
			 WHERE ${where} AND s."batchId" IS NOT NULL
			 GROUP BY s."batchId", b.name, b."expiryDate", s."itemId", i.name, s."warehouseId", w.name
			 HAVING SUM(s."actualQty") <> 0 ORDER BY b.name, w.name`,
			params,
		);
	}

	// Serial numbers in stock, for pickers.
	async serialNos(companyId: string, filters: StockFilters) {
		const params: unknown[] = [companyId];
		let sql = "";
		if (filters.itemId) {
			params.push(this.id(filters.itemId, "itemId"));
			sql += ` AND n."itemId" = $${params.length}`;
		}
		if (filters.warehouseId) {
			params.push(this.id(filters.warehouseId, "warehouseId"));
			sql += ` AND n."warehouseId" = $${params.length}`;
		}
		return this.dataSource.query(
			`SELECT n.id, n.name, n."itemId", n."warehouseId", n."batchId", n.status FROM serial_nos n
			 WHERE n."companyId" = $1 AND n."warehouseId" IS NOT NULL${sql} ORDER BY n.name`,
			params,
		);
	}

	// The company and the optional item and warehouse filters, numbered after the query's own parameters.
	private scope(companyId: string, filters: StockFilters, next: number) {
		const params: unknown[] = [companyId];
		let where = `s."companyId" = $${next}`;
		if (filters.itemId) {
			params.push(this.id(filters.itemId, "itemId"));
			where += ` AND s."itemId" = $${next + params.length - 1}`;
		}
		if (filters.warehouseId) {
			params.push(this.id(filters.warehouseId, "warehouseId"));
			where += ` AND s."warehouseId" = $${next + params.length - 1}`;
		}
		return { where, params };
	}

	private date(value: string | undefined, field: string, fallback: string) {
		if (value === undefined || value === "") return fallback;
		if (!isoDate.test(value))
			throw validationError([{ path: [field], message: "Enter a date", code: "custom" }]);
		return value;
	}

	private id(value: string, field: string) {
		if (!uuid.test(value)) throw validationError([{ path: [field], message: "Enter an id", code: "custom" }]);
		return value;
	}
}

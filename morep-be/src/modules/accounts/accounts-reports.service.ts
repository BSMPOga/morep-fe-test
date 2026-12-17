import { settleSchedule } from "../../shared";
import { settledSchedule } from "../transactions/payment-schedule";
import { Injectable } from "@nestjs/common";
import { PERIODICITIES, type Periodicity, ROOT_TYPES } from "../../shared";
import Decimal from "decimal.js";
import { DataSource } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { PARTY_LEDGER } from "../platform/party-ledger.service";
import { Row, today, ZERO } from "../transactions/document-tables";

export interface AccountsFilters {
	fromDate?: string;
	toDate?: string;
	asOf?: string;
	accountId?: string;
	partyType?: string;
	partyId?: string;
	voucherNo?: string;
	costCenterId?: string;
	// The project dimension (General Ledger, Trial Balance, Profit and Loss).
	projectId?: string;
	fiscalYearId?: string;
	periodicity?: string;
	groupBy?: string;
	showCancelled?: string;
	// Receivable and payable: one row per payment term of an invoice (its schedule's due dates).
	basedOnPaymentTerms?: string;
}

interface AccountRow {
	id: string;
	name: string;
	parentAccountId: string | null;
	isGroup: boolean;
	rootType: string;
	reportType: string;
}

// One account in a report tree, with its values (by key) after its children's have been added in.
export interface TreeRow {
	accountId: string;
	account: string;
	parentAccountId: string | null;
	indent: number;
	isGroup: boolean;
	values: Record<string, string>;
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const uuid = /^[0-9a-f-]{36}$/i;
const money = (value: Decimal) => value.toFixed(2);
const invalid = (message: string) => new BusinessRuleException(message);
const AGEING = [30, 60, 90, 120];
const MONTHS = { Monthly: 1, Quarterly: 3, "Half-Yearly": 6, Yearly: 12 } as const;

// General Ledger, Trial Balance, Profit and Loss, Balance Sheet and the receivable and payable ageing, read from the
// GL and the party ledger. Every query is scoped to the company; amounts are in the company currency.
@Injectable()
export class AccountsReportsService {
	constructor(private readonly dataSource: DataSource) {}

	// Opening balance, the entries in order with a running balance, totals and the closing balance. A group account
	// takes in its descendants; cancelled vouchers (original and reversal) are left out unless asked for.
	async generalLedger(companyId: string, filters: AccountsFilters) {
		const from = this.date(filters.fromDate, "fromDate", "1900-01-01");
		const to = this.date(filters.toDate, "toDate", today());
		const params: unknown[] = [companyId];
		const where = [`g."companyId" = $1`];
		const add = (sql: string, value: unknown) => {
			params.push(value);
			where.push(sql.replace("?", `$${params.length}`));
		};
		if (filters.accountId) {
			const accounts = await this.accounts(companyId);
			add(
				`g."accountId" = ANY(?::uuid[])`,
				this.descendants(accounts, this.id(filters.accountId, "accountId")),
			);
		}
		if (filters.partyId) {
			const column = filters.partyType === "Supplier" ? "supplierId" : "customerId";
			add(`g."${column}" = ?`, this.id(filters.partyId, "partyId"));
		}
		if (filters.voucherNo) add(`g."voucherNo" = ?`, filters.voucherNo);
		if (filters.costCenterId) add(`g."costCenterId" = ?`, this.id(filters.costCenterId, "costCenterId"));
		if (filters.projectId) add(`g."projectId" = ?`, this.id(filters.projectId, "projectId"));
		const scope = where.join(" AND ");
		const [opening] = await this.dataSource.query(
			`SELECT COALESCE(SUM(g.debit), 0)::text AS debit, COALESCE(SUM(g.credit), 0)::text AS credit
			 FROM gl_entries g WHERE ${scope} AND g."postingDate" < $${params.length + 1}`,
			[...params, from],
		);
		const live =
			filters.showCancelled === "true"
				? ""
				: `AND NOT EXISTS (SELECT 1 FROM gl_entries r WHERE r."companyId" = g."companyId"
					AND r."voucherNo" = g."voucherNo" AND r."isReversal")`;
		const entries: Record<string, string | boolean>[] = await this.dataSource.query(
			`SELECT g."postingDate"::text AS "postingDate", g."voucherType", g."voucherNo", g."accountId", a.name AS account,
				COALESCE(c.name, s.name) AS party, cc.name AS "costCenter", g."againstVoucherType", g."againstVoucherNo",
				g.debit::text AS debit, g.credit::text AS credit, g."isReversal"
			 FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
			 LEFT JOIN customers c ON c.id = g."customerId" LEFT JOIN suppliers s ON s.id = g."supplierId"
			 LEFT JOIN cost_centers cc ON cc.id = g."costCenterId"
			 WHERE ${scope} AND g."postingDate" BETWEEN $${params.length + 1} AND $${params.length + 2} ${live}
			 ORDER BY g."postingDate", g."createdAt", g."voucherNo", g.id`,
			[...params, from, to],
		);
		let balance = new Decimal(opening.debit).minus(opening.credit);
		let debit = ZERO;
		let credit = ZERO;
		const rows = entries.map((row) => {
			debit = debit.plus(row.debit as string);
			credit = credit.plus(row.credit as string);
			balance = balance.plus(row.debit as string).minus(row.credit as string);
			return {
				...row,
				debit: money(new Decimal(row.debit as string)),
				credit: money(new Decimal(row.credit as string)),
				balance: money(balance),
			};
		});
		const openingBalance = new Decimal(opening.debit).minus(opening.credit);
		return {
			opening: {
				debit: money(new Decimal(opening.debit)),
				credit: money(new Decimal(opening.credit)),
				balance: money(openingBalance),
			},
			rows,
			totals: { debit: money(debit), credit: money(credit) },
			closing: {
				debit: money(debit.plus(opening.debit)),
				credit: money(credit.plus(opening.credit)),
				balance: money(balance),
			},
		};
	}

	// Per account within a fiscal year: opening, debit, credit and closing, groups rolled up. Profit and Loss openings
	// start at the fiscal year start (earlier years are closed into equity by their Period Closing Vouchers).
	async trialBalance(companyId: string, filters: AccountsFilters) {
		// Without a fiscal year, the one the to date (else today) falls in.
		const on = this.date(filters.toDate, "toDate", today());
		const [year] = filters.fiscalYearId
			? await this.dataSource.query(
					`SELECT "startDate"::text AS start, "endDate"::text AS end FROM fiscal_years WHERE "companyId" = $1 AND id = $2`,
					[companyId, this.id(filters.fiscalYearId, "fiscalYearId")],
				)
			: await this.dataSource.query(
					`SELECT "startDate"::text AS start, "endDate"::text AS end FROM fiscal_years
					 WHERE "companyId" = $1 AND "startDate" <= $2 AND "endDate" >= $2 AND NOT disabled LIMIT 1`,
					[companyId, on],
				);
		if (!year) throw invalid("Fiscal Year does not exist");
		const from = this.date(filters.fromDate, "fromDate", year.start);
		const to = this.date(filters.toDate, "toDate", year.end);
		if (from < year.start || to > year.end || from > to) {
			throw invalid(`From Date and To Date must be within the Fiscal Year ${year.start} to ${year.end}`);
		}
		const sums: { accountId: string; opening: string; debit: string; credit: string }[] =
			await this.dataSource.query(
				`SELECT g."accountId",
				COALESCE(SUM(g.debit - g.credit) FILTER (WHERE g."postingDate" < $2
					AND (a."reportType" = 'Balance Sheet' OR g."postingDate" >= $4)), 0)::text AS opening,
				COALESCE(SUM(g.debit) FILTER (WHERE g."postingDate" >= $2), 0)::text AS debit,
				COALESCE(SUM(g.credit) FILTER (WHERE g."postingDate" >= $2), 0)::text AS credit
			 FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
			 WHERE g."companyId" = $1 AND g."postingDate" <= $3 AND ($5::uuid IS NULL OR g."projectId" = $5)
			 GROUP BY g."accountId"`,
				[companyId, from, to, year.start, this.project(filters)],
			);
		const leaf = new Map(
			sums.map((row) => {
				const opening = new Decimal(row.opening);
				const closing = opening.plus(row.debit).minus(row.credit);
				const split = (net: Decimal) => (net.gt(0) ? [net, ZERO] : [ZERO, net.neg()]);
				const [openingDebit, openingCredit] = split(opening);
				const [closingDebit, closingCredit] = split(closing);
				return [
					row.accountId,
					{
						openingDebit,
						openingCredit,
						debit: new Decimal(row.debit),
						credit: new Decimal(row.credit),
						closingDebit,
						closingCredit,
					},
				];
			}),
		);
		const accounts = await this.accounts(companyId);
		const rows = this.tree(accounts, leaf, [
			"openingDebit",
			"openingCredit",
			"debit",
			"credit",
			"closingDebit",
			"closingCredit",
		]);
		const totals = Object.fromEntries(
			["openingDebit", "openingCredit", "debit", "credit", "closingDebit", "closingCredit"].map((key) => [
				key,
				money([...leaf.values()].reduce((sum, row) => sum.plus(row[key as keyof typeof row]), ZERO)),
			]),
		);
		return { fromDate: from, toDate: to, rows, totals };
	}

	// Income and Expense per period, and the net profit. Period Closing Voucher entries are left out.
	async profitAndLoss(companyId: string, filters: AccountsFilters) {
		const periods = this.periods(filters);
		const accounts = await this.accounts(companyId);
		const rows: { accountId: string; postingDate: string; amount: string }[] = await this.dataSource.query(
			`SELECT g."accountId", g."postingDate"::text AS "postingDate", SUM(g.credit - g.debit)::text AS amount
			 FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
			 WHERE g."companyId" = $1 AND a."reportType" = 'Profit and Loss' AND g."voucherType" <> 'Period Closing Voucher'
				AND g."postingDate" BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR g."projectId" = $4)
			 GROUP BY g."accountId", g."postingDate"`,
			[companyId, periods[0].from, periods[periods.length - 1].to, this.project(filters)],
		);
		const keys = periods.map((period) => period.key);
		const byAccount = new Map<string, Record<string, Decimal>>();
		for (const row of rows) {
			const period = periods.find((p) => row.postingDate >= p.from && row.postingDate <= p.to)!;
			const values =
				byAccount.get(row.accountId) ?? Object.fromEntries([...keys, "total"].map((key) => [key, ZERO]));
			values[period.key] = values[period.key].plus(row.amount);
			values.total = values.total.plus(row.amount);
			byAccount.set(row.accountId, values);
		}
		const section = (rootType: string, sign: 1 | -1) => {
			const leaf = new Map(
				[...byAccount].map(([id, values]) => [
					id,
					Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.mul(sign)])),
				]),
			);
			return this.tree(
				accounts.filter((account) => account.rootType === rootType),
				leaf,
				[...keys, "total"],
			);
		};
		const income = section("Income", 1);
		const expense = section("Expense", -1);
		const rootTotal = (tree: TreeRow[], key: string) =>
			tree.filter((row) => row.indent === 0).reduce((sum, row) => sum.plus(row.values[key]), ZERO);
		const totals = (tree: TreeRow[]) =>
			Object.fromEntries([...keys, "total"].map((key) => [key, money(rootTotal(tree, key))]));
		return {
			periods,
			income,
			expense,
			totalIncome: totals(income),
			totalExpense: totals(expense),
			netProfit: Object.fromEntries(
				[...keys, "total"].map((key) => [key, money(rootTotal(income, key).minus(rootTotal(expense, key)))]),
			),
		};
	}

	// Balances at the end of each period. Profit not yet closed into equity shows as "Provisional Profit / Loss
	// (Credit)", so assets = liabilities + equity + provisional profit.
	async balanceSheet(companyId: string, filters: AccountsFilters) {
		const periods = this.periods(filters);
		const keys = periods.map((period) => period.key);
		const accounts = await this.accounts(companyId);
		const rootOf = new Map(accounts.map((account) => [account.id, account]));
		const rows: { accountId: string; postingDate: string; amount: string }[] = await this.dataSource.query(
			`SELECT g."accountId", g."postingDate"::text AS "postingDate", SUM(g.debit - g.credit)::text AS amount
			 FROM gl_entries g WHERE g."companyId" = $1 AND g."postingDate" <= $2
			 GROUP BY g."accountId", g."postingDate"`,
			[companyId, periods[periods.length - 1].to],
		);
		const byAccount = new Map<string, Record<string, Decimal>>();
		const provisional = Object.fromEntries(keys.map((key) => [key, ZERO]));
		for (const row of rows) {
			const account = rootOf.get(row.accountId)!;
			for (const period of periods) {
				if (row.postingDate > period.to) continue;
				if (account.reportType === "Profit and Loss") {
					provisional[period.key] = provisional[period.key].minus(row.amount);
					continue;
				}
				const values = byAccount.get(row.accountId) ?? Object.fromEntries(keys.map((key) => [key, ZERO]));
				values[period.key] = values[period.key].plus(row.amount);
				byAccount.set(row.accountId, values);
			}
		}
		const section = (rootType: string, sign: 1 | -1) => {
			const leaf = new Map(
				[...byAccount].map(([id, values]) => [
					id,
					Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.mul(sign)])),
				]),
			);
			return this.tree(
				accounts.filter((account) => account.rootType === rootType),
				leaf,
				keys,
			);
		};
		const assets = section("Asset", 1);
		const liabilities = section("Liability", -1);
		const equity = section("Equity", -1);
		const total = (tree: TreeRow[], key: string) =>
			tree.filter((row) => row.indent === 0).reduce((sum, row) => sum.plus(row.values[key]), ZERO);
		const perKey = (value: (key: string) => Decimal) =>
			Object.fromEntries(keys.map((key) => [key, money(value(key))]));
		return {
			periods,
			assets,
			liabilities,
			equity,
			provisionalProfit: perKey((key) => provisional[key]),
			totalAssets: perKey((key) => total(assets, key)),
			totalLiabilities: perKey((key) => total(liabilities, key)),
			totalEquity: perKey((key) => total(equity, key)),
			totalLiabilitiesAndEquity: perKey((key) =>
				total(liabilities, key).plus(total(equity, key)).plus(provisional[key]),
			),
		};
	}

	// Accounts Receivable (customers) or Payable (suppliers) as at a date: each voucher with something outstanding,
	// aged by due date (0–30, 31–60, 61–90, 91–120, 121 and above), or one row per party.
	async ageing(companyId: string, partyType: "Customer" | "Supplier", filters: AccountsFilters) {
		const asOf = this.date(filters.asOf, "asOf", today());
		const partyId = filters.partyId ? this.id(filters.partyId, "partyId") : null;
		const vouchers: Record<string, string>[] = await this.dataSource.query(
			`SELECT l."againstType" AS "voucherType", l."againstNo" AS "voucherNo", d.id AS "voucherId", l."partyId",
				COALESCE(c.name, s.name) AS party,
				COALESCE(MIN(l."postingDate") FILTER (WHERE l."voucherNo" = l."againstNo"), MIN(l."postingDate")) AS "postingDate",
				COALESCE(si."dueDate", pi."dueDate")::text AS "dueDate",
				COALESCE(SUM(l.amount) FILTER (WHERE l."voucherNo" = l."againstNo"), 0)::text AS invoiced,
				COALESCE(-SUM(l.amount) FILTER (WHERE l."voucherNo" <> l."againstNo"
					AND l."voucherType" IN ('Sales Invoice', 'Purchase Invoice')), 0)::text AS "creditNote",
				COALESCE(-SUM(l.amount) FILTER (WHERE l."voucherNo" <> l."againstNo"
					AND l."voucherType" NOT IN ('Sales Invoice', 'Purchase Invoice')), 0)::text AS paid,
				SUM(l.amount)::text AS outstanding
			 FROM (${PARTY_LEDGER}) l
			 LEFT JOIN documents d ON d."companyId" = $1 AND d.doctype = l."againstType" AND d.name = l."againstNo"
			 LEFT JOIN sales_invoices si ON si.id = d.id
			 LEFT JOIN purchase_invoices pi ON pi.id = d.id
			 LEFT JOIN customers c ON c.id = l."partyId"
			 LEFT JOIN suppliers s ON s.id = l."partyId"
			 WHERE l."partyType" = $2 AND l."postingDate" <= $3 AND ($4::uuid IS NULL OR l."partyId" = $4)
			 GROUP BY l."againstType", l."againstNo", d.id, l."partyId", c.name, s.name, si."dueDate", pi."dueDate"
			 HAVING SUM(l.amount) <> 0
			 ORDER BY 6, l."againstNo"`,
			[companyId, partyType, asOf, partyId],
		);
		const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86400000;
		const bucketKeys = ["range1", "range2", "range3", "range4", "range5"];
		// By payment terms: an invoice with a schedule shows each term still owed, with its own due date; what was
		// paid by the date settles the terms (named terms first, then oldest due first).
		const split: Record<string, string>[] = [];
		for (const row of vouchers) {
			const schedule =
				filters.basedOnPaymentTerms === "true" && row.voucherId
					? await settledSchedule(this.dataSource.manager, row.voucherType, row.voucherId)
					: [];
			if (!schedule.length) {
				split.push(row);
				continue;
			}
			const named: Row[] = await this.dataSource.query(
				`SELECT r."paymentTermId", SUM(r."allocatedAmount")::text AS amount
				 FROM payment_entry_references r JOIN documents d ON d.id = r."parentId"
				 JOIN payment_entries p ON p.id = d.id
				 WHERE r."referenceId" = $1 AND d.docstatus = 1 AND r."paymentTermId" IS NOT NULL AND p."postingDate" <= $2
				 GROUP BY r."paymentTermId"`,
				[row.voucherId, asOf],
			);
			const termNames: Row[] = await this.dataSource.query(
				`SELECT id, name FROM payment_terms WHERE id = ANY($1::uuid[])`,
				[schedule.map((entry) => entry.paymentTermId).filter(Boolean)],
			);
			const termName = new Map(termNames.map((term) => [term.id as string, term.name as string]));
			const sign = new Decimal(row.outstanding).isNegative() ? -1 : 1;
			const settled = settleSchedule(
				schedule.map((entry) => ({
					paymentTermId: entry.paymentTermId,
					dueDate: entry.dueDate,
					basePaymentAmount: entry.basePaymentAmount,
				})),
				new Map(named.map((entry) => [entry.paymentTermId as string, new Decimal(entry.amount)])),
				new Decimal(row.invoiced).minus(row.outstanding).mul(sign),
			);
			settled.forEach((entry, n) => {
				if (!entry.outstanding.gt(0)) return;
				split.push({
					...row,
					dueDate: entry.dueDate,
					paymentTerm: termName.get(schedule[n].paymentTermId) ?? schedule[n].description ?? "",
					invoiced: entry.basePaymentAmount.mul(sign).toString(),
					paid: entry.paidAmount.mul(sign).toString(),
					creditNote: "0",
					outstanding: entry.outstanding.mul(sign).toString(),
				});
			});
		}
		const rows: Row[] = split.map((row) => {
			const dueDate = row.dueDate ?? row.postingDate;
			const age = Math.max(0, day(asOf) - day(dueDate));
			const bucket = AGEING.findIndex((limit) => age <= limit);
			const outstanding = new Decimal(row.outstanding);
			return {
				...row,
				dueDate,
				age,
				invoiced: money(new Decimal(row.invoiced)),
				paid: money(new Decimal(row.paid)),
				creditNote: money(new Decimal(row.creditNote)),
				outstanding: money(outstanding),
				...Object.fromEntries(
					bucketKeys.map((key, k) => [key, money(k === (bucket === -1 ? 4 : bucket) ? outstanding : ZERO)]),
				),
			};
		});
		const amountKeys = ["invoiced", "paid", "creditNote", "outstanding", ...bucketKeys];
		const sum = (list: Record<string, unknown>[]) =>
			Object.fromEntries(
				amountKeys.map((key) => [
					key,
					money(list.reduce((total, row) => total.plus(row[key] as string), ZERO)),
				]),
			);
		if (filters.groupBy === "party") {
			const byParty = new Map<string, Row[]>();
			for (const row of rows) byParty.set(row.partyId, [...(byParty.get(row.partyId) ?? []), row]);
			const parties = [...byParty.values()].map((list) => ({
				partyId: list[0].partyId,
				party: list[0].party,
				...sum(list),
			}));
			return { asOf, rows: parties, totals: sum(rows) };
		}
		return { asOf, rows, totals: sum(rows) };
	}

	private async accounts(companyId: string): Promise<AccountRow[]> {
		return this.dataSource.query(
			`SELECT id, name, "parentAccountId", "isGroup", "rootType", "reportType" FROM accounts
			 WHERE "companyId" = $1 ORDER BY "accountNumber" NULLS LAST, name`,
			[companyId],
		);
	}

	private descendants(accounts: AccountRow[], id: string): string[] {
		const out = [id];
		for (let i = 0; i < out.length; i++) {
			for (const account of accounts) if (account.parentAccountId === out[i]) out.push(account.id);
		}
		return out;
	}

	// The accounts as a tree, roots in ERPNext's root type order: each group's values are its children's added up;
	// accounts with nothing in any column are left out.
	private tree(
		accounts: AccountRow[],
		leaf: Map<string, Record<string, Decimal>>,
		keys: string[],
	): TreeRow[] {
		const children = new Map<string | null, AccountRow[]>();
		const ids = new Set(accounts.map((account) => account.id));
		for (const account of accounts) {
			const parent =
				account.parentAccountId && ids.has(account.parentAccountId) ? account.parentAccountId : null;
			children.set(parent, [...(children.get(parent) ?? []), account]);
		}
		const rootOrder = (account: AccountRow) =>
			ROOT_TYPES.indexOf(account.rootType as (typeof ROOT_TYPES)[number]);
		const out: TreeRow[] = [];
		const visit = (account: AccountRow, indent: number): Record<string, Decimal> => {
			const at = out.length;
			out.push({
				accountId: account.id,
				account: account.name,
				parentAccountId: account.parentAccountId,
				indent,
				isGroup: account.isGroup,
				values: {},
			});
			const values = Object.fromEntries(keys.map((key) => [key, leaf.get(account.id)?.[key] ?? ZERO]));
			for (const child of children.get(account.id) ?? []) {
				const sub = visit(child, indent + 1);
				for (const key of keys) values[key] = values[key].plus(sub[key]);
			}
			if (keys.every((key) => values[key].isZero())) out.splice(at, out.length - at);
			else out[at].values = Object.fromEntries(keys.map((key) => [key, money(values[key])]));
			return values;
		};
		for (const root of (children.get(null) ?? []).sort((a, b) => rootOrder(a) - rootOrder(b))) visit(root, 0);
		return out;
	}

	// The report's periods from the from date: a month, quarter, half year or year each, the last one ending on the
	// to date.
	private periods(filters: AccountsFilters) {
		const from = this.date(filters.fromDate, "fromDate", `${today().slice(0, 4)}-01-01`);
		const to = this.date(filters.toDate, "toDate", today());
		if (from > to) throw invalid("From Date cannot be after To Date");
		const periodicity = (filters.periodicity ?? "Yearly") as Periodicity;
		if (!PERIODICITIES.includes(periodicity)) {
			throw validationError([
				{ path: ["periodicity"], message: `Choose one of ${PERIODICITIES.join(", ")}`, code: "custom" },
			]);
		}
		const out: { key: string; label: string; from: string; to: string }[] = [];
		let start = from;
		while (start <= to && out.length < 120) {
			const next = new Date(`${start}T00:00:00Z`);
			next.setUTCMonth(next.getUTCMonth() + MONTHS[periodicity], 1);
			const end = new Date(next.getTime() - 86400000).toISOString().slice(0, 10);
			const last = end < to ? end : to;
			out.push({ key: `p${out.length}`, label: `${start} – ${last}`, from: start, to: last });
			start = next.toISOString().slice(0, 10);
		}
		return out;
	}

	private date(value: string | undefined, field: string, fallback: string) {
		if (!value) return fallback;
		if (!isoDate.test(value))
			throw validationError([{ path: [field], message: "Enter a date as YYYY-MM-DD", code: "custom" }]);
		return value;
	}

	private id(value: string | undefined, field: string) {
		if (!value || !uuid.test(value))
			throw validationError([{ path: [field], message: "Choose a valid record", code: "custom" }]);
		return value;
	}

	private project(filters: AccountsFilters) {
		return filters.projectId ? this.id(filters.projectId, "projectId") : null;
	}
}

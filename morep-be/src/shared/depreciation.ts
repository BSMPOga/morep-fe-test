import Decimal from "decimal.js";
import type { DepreciationMethod } from "./assets";

// Depreciation schedules, restated from ERPNext's schedule rules: Straight Line spreads what is left to depreciate
// over the months left; Written Down Value and Double Declining Balance take a yearly rate of the value left, set at
// the start of each fiscal year. A first period shorter than the frequency is pro-rated by days, and the rest of it
// becomes one more, final row. The last row always lands the value on the expected value after useful life. Rows that
// were already posted are kept as they are; only the rest is worked out again.

// Dates are ISO strings (YYYY-MM-DD), read as calendar dates in UTC.
const parse = (date: string) => new Date(`${date}T00:00:00Z`);
const format = (date: Date) => date.toISOString().slice(0, 10);
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

export const addDays = (date: string, days: number) => {
	const d = parse(date);
	d.setUTCDate(d.getUTCDate() + days);
	return format(d);
};

// The same day so many months on, or that month's last day when it is shorter.
export const addMonths = (date: string, months: number) => {
	const d = parse(date);
	const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + months;
	const year = Math.floor(total / 12);
	const month = total - year * 12;
	const day = Math.min(d.getUTCDate(), daysInMonth(year, month));
	return format(new Date(Date.UTC(year, month, day)));
};

export const lastDayOfMonth = (date: string) => {
	const d = parse(date);
	return format(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
};

export const isLastDayOfMonth = (date: string) => lastDayOfMonth(date) === date;

// Days from b to a.
export const daysBetween = (a: string, b: string) =>
	Math.round((parse(a).getTime() - parse(b).getTime()) / 86400000);

// Calendar months from b to a, counting both ends' months.
const monthsSpanned = (a: string, b: string) => {
	const x = parse(a);
	const y = parse(b);
	return (x.getUTCFullYear() - y.getUTCFullYear()) * 12 + x.getUTCMonth() - y.getUTCMonth() + 1;
};

// Money in a schedule has two places, rounded half to even (ERPNext's default rounding).
const round2 = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN);

export interface FiscalYearSpan {
	start: string;
	end: string;
}

export interface ScheduleRow {
	scheduleDate: string;
	depreciationAmount: Decimal;
	accumulatedDepreciationAmount: Decimal;
	// The ledger voucher that posted this row; null until it is posted.
	voucherNo: string | null;
}

export interface ScheduleInput {
	method: DepreciationMethod;
	// What the asset is worth now: cost plus capitalized repairs, less opening and posted depreciation.
	valueAfterDepreciation: Decimal.Value;
	netPurchaseAmount: Decimal.Value;
	expectedValueAfterUsefulLife: Decimal.Value;
	totalNumberOfDepreciations: number;
	// Months between two rows.
	frequencyOfDepreciation: number;
	depreciationStartDate: string;
	availableForUseDate: string;
	openingAccumulatedDepreciation: Decimal.Value;
	openingNumberOfBookedDepreciations: number;
	// Percent a year, for Written Down Value and Double Declining Balance.
	rateOfDepreciation: Decimal.Value;
	// Months added by capitalized repairs.
	increaseInAssetLife: number;
	// The rows already posted, oldest first. They are kept.
	posted: Pick<ScheduleRow, "scheduleDate" | "depreciationAmount" | "voucherNo">[];
	// When the asset is sold or scrapped: the schedule ends with a pro-rated row on that date.
	disposalDate?: string | null;
	fiscalYear(date: string): FiscalYearSpan;
}

export class DepreciationError extends Error {}

// The yearly rate for the declining methods: Double Declining Balance doubles straight line; Written Down Value takes
// the rate that brings the value to the expected value over the years left, unless a rate was entered.
export function depreciationRate(input: {
	method: DepreciationMethod;
	rateOfDepreciation?: Decimal.Value | null;
	expectedValueAfterUsefulLife: Decimal.Value;
	valueAfterDepreciation: Decimal.Value;
	totalNumberOfDepreciations: number;
	frequencyOfDepreciation: number;
	openingNumberOfBookedDepreciations: number;
	increaseInAssetLife?: number;
}): Decimal {
	const years = (n: number) => new Decimal(n).mul(input.frequencyOfDepreciation).div(12);
	if (input.method === "Double Declining Balance") {
		return round2(new Decimal(200).div(years(input.totalNumberOfDepreciations)));
	}
	if (input.method !== "Written Down Value") return new Decimal(0);
	if (input.rateOfDepreciation && !new Decimal(input.rateOfDepreciation).isZero()) {
		return new Decimal(input.rateOfDepreciation);
	}
	const expected = new Decimal(input.expectedValueAfterUsefulLife);
	if (expected.isZero()) {
		throw new DepreciationError(
			"Set a Rate of Depreciation or an Expected Value After Useful Life for the Written Down Value method",
		);
	}
	const pendingYears = years(
		input.totalNumberOfDepreciations - input.openingNumberOfBookedDepreciations,
	).plus(new Decimal(input.increaseInAssetLife ?? 0).div(12));
	const ratio = expected.div(input.valueAfterDepreciation);
	return round2(new Decimal(100).mul(new Decimal(1).minus(ratio.pow(new Decimal(1).div(pendingYears)))));
}

export function depreciationSchedule(input: ScheduleInput): ScheduleRow[] {
	const F = input.frequencyOfDepreciation;
	const N = input.totalNumberOfDepreciations;
	const opening = input.openingNumberOfBookedDepreciations;
	const start = input.depreciationStartDate;
	const available = input.availableForUseDate;
	const straightLine = input.method === "Straight Line";
	const openingAccumulated = new Decimal(input.openingAccumulatedDepreciation);
	const expected = new Decimal(input.expectedValueAfterUsefulLife);
	const value = new Decimal(input.valueAfterDepreciation);
	const rate = new Decimal(input.rateOfDepreciation);
	const monthEnds = isLastDayOfMonth(start);

	const rows: { scheduleDate: string; depreciationAmount: Decimal; voucherNo: string | null }[] =
		input.posted.map((row) => ({ ...row, depreciationAmount: new Decimal(row.depreciationAmount) }));
	const firstOpen = rows.length;

	const scheduleDate = (idx: number) => {
		const date = addMonths(start, idx * F);
		return monthEnds ? lastDayOfMonth(date) : date;
	};
	// The length in days of the period that ends on date.
	const periodDays = (date: string) => {
		const from = addMonths(date, -F);
		return daysBetween(date, isLastDayOfMonth(date) ? lastDayOfMonth(from) : from);
	};
	// Where depreciation starts for an asset that came in with periods already booked.
	const openingStart = () => (opening > 0 ? addDays(addMonths(start, -F), 1) : available);
	const proRata = (amount: Decimal, from: string, to: string, periodEnd?: string) =>
		amount.mul(daysBetween(to, from) + 1).div(periodDays(periodEnd ?? to));

	// A first period shorter than the frequency adds one row.
	let firstDays: number;
	let firstPeriod: number;
	if (straightLine) {
		const previousStart = lastDayOfMonth(addMonths(start, -F * opening));
		firstDays = daysBetween(previousStart, available) + 1;
		firstPeriod = periodDays(previousStart);
	} else {
		firstDays = daysBetween(start, openingStart()) + 1;
		firstPeriod = periodDays(start);
	}
	if (firstDays <= 0) {
		throw new DepreciationError(
			`This asset already has ${opening} depreciation periods booked. The depreciation start date must be at least ${opening} periods after the available-for-use date.`,
		);
	}
	const proRated = firstDays < firstPeriod;

	let finalCount = N - opening + (proRated ? 1 : 0);
	let finalDate = addMonths(available, N * F + input.increaseInAssetLife);
	const regularEnd = addMonths(start, (N - opening) * F);
	if (finalDate > regularEnd) finalCount += Math.floor(monthsSpanned(finalDate, regularEnd) / F) + 1;

	// Months already depreciated: opening periods and posted rows.
	const completeOpening = straightLine && opening > 0 && addDays(scheduleDate(-opening - 1), 1) === available;
	let lastPosted: string | null = null;
	if (firstOpen > 0) lastPosted = rows[firstOpen - 1].scheduleDate;
	else if (opening > 0) {
		lastPosted = addMonths(start, -F);
		if (completeOpening && monthEnds) lastPosted = lastDayOfMonth(lastPosted);
	}
	let monthsDone = new Decimal(0);
	if (lastPosted && completeOpening) {
		monthsDone = new Decimal(monthsSpanned(lastPosted, scheduleDate(-opening)) - 1 + F);
	} else if (lastPosted) {
		let from = addDays(addMonths(start, -F * (1 + opening)), 1);
		if (from < available) from = available;
		monthsDone = elapsedMonths(from, lastPosted, F);
	}
	const pendingMonths = new Decimal(N * F + input.increaseInAssetLife).minus(monthsDone);

	let pending = value;
	let skip = false;
	let previousAmount = new Decimal(0);
	let fiscalYearStart: string | null = null;

	for (let idx = firstOpen; idx < finalCount; idx++) {
		if (skip) continue;
		if (idx > 1) previousAmount = rows[idx - 1]?.depreciationAmount ?? new Decimal(0);
		let date = scheduleDate(idx);

		let amount: Decimal;
		if (straightLine) {
			amount = value.minus(expected).div(pendingMonths.div(F));
		} else {
			const year = input.fiscalYear(date).start;
			if (year !== fiscalYearStart) {
				fiscalYearStart = year;
				amount = pending.mul(rate).div(100).mul(F).div(12);
				previousAmount = amount;
			} else amount = previousAmount;
		}

		if (input.disposalDate && date >= input.disposalDate) {
			let from: string;
			if (rows.length) from = addDays(rows[rows.length - 1].scheduleDate, 1);
			else {
				from = openingStart();
				if (isLastDayOfMonth(available)) from = lastDayOfMonth(from);
			}
			const last = round2(proRata(amount, from, input.disposalDate, date));
			if (last.gt(0))
				rows.push({ scheduleDate: input.disposalDate, depreciationAmount: last, voucherNo: null });
			break;
		}

		if (idx === 0) {
			if (proRated) {
				const from = openingAccumulated.isZero() ? available : openingStart();
				amount = proRata(amount, from, start);
				if (round2(amount).lte(0)) {
					throw new DepreciationError(
						`Net Purchase Amount ${new Decimal(input.netPurchaseAmount).toFixed(2)} cannot be depreciated over ${N} cycles.`,
					);
				}
			}
		} else if (proRated && idx === finalCount - 1) {
			if (!input.increaseInAssetLife) {
				finalDate = addMonths(available, (idx + opening) * F);
				if (isLastDayOfMonth(available)) finalDate = lastDayOfMonth(finalDate);
			}
			if (!openingAccumulated.isZero()) amount = proRata(amount, date, finalDate);
			else if (!input.increaseInAssetLife) amount = amount.minus(rows[0].depreciationAmount);
			date = finalDate;
		}

		amount = round2(amount);
		if (amount.isZero()) break;
		pending = round2(pending.minus(amount));
		if ((idx === finalCount - 1 && !pending.equals(expected)) || pending.lt(expected)) {
			amount = round2(amount.plus(pending).minus(expected));
			skip = true;
		}
		if (amount.gt(0)) rows.push({ scheduleDate: date, depreciationAmount: amount, voucherNo: null });
	}

	let accumulated = openingAccumulated;
	return rows.map((row) => {
		accumulated = round2(accumulated.plus(row.depreciationAmount));
		return { ...row, accumulatedDepreciationAmount: accumulated };
	});
}

// Months from `from` to `to`: whole periods counted back from `to`, plus the first, partial period as a share of its
// days.
function elapsedMonths(from: string, to: string, F: number): Decimal {
	const end = addDays(to, 1);
	let periods = 0;
	while (addMonths(end, -F * (periods + 1)) >= from) periods += 1;
	const partialEnd = addMonths(end, -F * periods);
	const partialDays = daysBetween(partialEnd, addMonths(partialEnd, -F));
	return new Decimal(daysBetween(partialEnd, from)).div(partialDays).plus(periods).mul(F);
}

// The fiscal year a date falls in, from the company's years; outside them, the nearest year moved by whole years
// (ERPNext extends the current year the same way). Without any year, the calendar year.
export function fiscalYearOf(years: FiscalYearSpan[], date: string): FiscalYearSpan {
	const found = years.find((year) => year.start <= date && date <= year.end);
	if (found) return found;
	if (!years.length) return { start: `${date.slice(0, 4)}-01-01`, end: `${date.slice(0, 4)}-12-31` };
	const sorted = [...years].sort((a, b) => a.start.localeCompare(b.start));
	let start = (date < sorted[0].start ? sorted[0] : sorted[sorted.length - 1]).start;
	while (date < start) start = addMonths(start, -12);
	while (addMonths(start, 12) <= date) start = addMonths(start, 12);
	return { start, end: addDays(addMonths(start, 12), -1) };
}

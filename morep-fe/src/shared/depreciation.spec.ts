import { describe, expect, it } from "vitest";
import {
	addMonths,
	depreciationRate,
	depreciationSchedule,
	fiscalYearOf,
	type ScheduleInput,
} from "./depreciation";

// Schedules from ERPNext's asset tests, restated: dates, amounts and accumulated depreciation to the cent.
const calendar = (date: string) => fiscalYearOf([], date);

const schedule = (input: Partial<ScheduleInput> & Pick<ScheduleInput, "availableForUseDate">) => {
	const full: ScheduleInput = {
		method: "Straight Line",
		valueAfterDepreciation: "100000",
		netPurchaseAmount: "100000",
		expectedValueAfterUsefulLife: "0",
		totalNumberOfDepreciations: 3,
		frequencyOfDepreciation: 12,
		depreciationStartDate: "2030-12-31",
		openingAccumulatedDepreciation: "0",
		openingNumberOfBookedDepreciations: 0,
		rateOfDepreciation: "0",
		increaseInAssetLife: 0,
		posted: [],
		fiscalYear: calendar,
		...input,
	};
	return depreciationSchedule(full).map((row) => [
		row.scheduleDate,
		row.depreciationAmount.toFixed(2),
		row.accumulatedDepreciationAmount.toFixed(2),
	]);
};

describe("depreciationSchedule", () => {
	it("straight line, whole years", () => {
		expect(schedule({ availableForUseDate: "2030-01-01", expectedValueAfterUsefulLife: "10000" })).toEqual([
			["2030-12-31", "30000.00", "30000.00"],
			["2031-12-31", "30000.00", "60000.00"],
			["2032-12-31", "30000.00", "90000.00"],
		]);
	});

	it("straight line, pro-rated first year and a final row for the rest of it", () => {
		expect(schedule({ availableForUseDate: "2030-01-30", expectedValueAfterUsefulLife: "10000" })).toEqual([
			["2030-12-31", "27616.44", "27616.44"],
			["2031-12-31", "30000.00", "57616.44"],
			["2032-12-31", "30000.00", "87616.44"],
			["2033-01-30", "2383.56", "90000.00"],
		]);
	});

	it("straight line, half a year first", () => {
		expect(
			schedule({
				availableForUseDate: "2020-01-01",
				depreciationStartDate: "2020-07-01",
				expectedValueAfterUsefulLife: "10000",
			}),
		).toEqual([
			["2020-07-01", "15000.00", "15000.00"],
			["2021-07-01", "30000.00", "45000.00"],
			["2022-07-01", "30000.00", "75000.00"],
			["2023-01-01", "15000.00", "90000.00"],
		]);
	});

	it("straight line, an existing asset with two years booked", () => {
		expect(
			schedule({
				availableForUseDate: "2030-06-06",
				depreciationStartDate: "2032-12-31",
				valueAfterDepreciation: "52821.92",
				openingAccumulatedDepreciation: "47178.08",
				openingNumberOfBookedDepreciations: 2,
				expectedValueAfterUsefulLife: "10000",
			}),
		).toEqual([
			["2032-12-31", "30000.00", "77178.08"],
			["2033-06-06", "12821.92", "90000.00"],
		]);
	});

	it("double declining balance, new and existing", () => {
		const rate = depreciationRate({
			method: "Double Declining Balance",
			expectedValueAfterUsefulLife: "10000",
			valueAfterDepreciation: "100000",
			totalNumberOfDepreciations: 3,
			frequencyOfDepreciation: 12,
			openingNumberOfBookedDepreciations: 0,
		});
		expect(rate.toFixed(2)).toBe("66.67");
		const base = {
			method: "Double Declining Balance" as const,
			availableForUseDate: "2030-01-01",
			expectedValueAfterUsefulLife: "10000",
			rateOfDepreciation: rate,
		};
		expect(schedule(base)).toEqual([
			["2030-12-31", "66670.00", "66670.00"],
			["2031-12-31", "22221.11", "88891.11"],
			["2032-12-31", "1108.89", "90000.00"],
		]);
		expect(
			schedule({
				...base,
				depreciationStartDate: "2031-12-31",
				valueAfterDepreciation: "50000",
				openingAccumulatedDepreciation: "50000",
				openingNumberOfBookedDepreciations: 1,
			}),
		).toEqual([
			["2031-12-31", "33335.00", "83335.00"],
			["2032-12-31", "6665.00", "90000.00"],
		]);
	});

	it("written down value: the rate from the expected value, yearly and pro-rated", () => {
		const rate = depreciationRate({
			method: "Written Down Value",
			expectedValueAfterUsefulLife: "12500",
			valueAfterDepreciation: "100000",
			totalNumberOfDepreciations: 3,
			frequencyOfDepreciation: 12,
			openingNumberOfBookedDepreciations: 0,
		});
		expect(rate.toFixed(2)).toBe("50.00");
		const base = {
			method: "Written Down Value" as const,
			expectedValueAfterUsefulLife: "12500",
			rateOfDepreciation: rate,
		};
		expect(schedule({ ...base, availableForUseDate: "2030-01-01" })).toEqual([
			["2030-12-31", "50000.00", "50000.00"],
			["2031-12-31", "25000.00", "75000.00"],
			["2032-12-31", "12500.00", "87500.00"],
		]);
		expect(schedule({ ...base, availableForUseDate: "2030-06-06" })).toEqual([
			["2030-12-31", "28630.14", "28630.14"],
			["2031-12-31", "35684.93", "64315.07"],
			["2032-12-31", "17842.46", "82157.53"],
			["2033-06-06", "5342.47", "87500.00"],
		]);
	});

	it("written down value, monthly within one fiscal year", () => {
		const rate = depreciationRate({
			method: "Written Down Value",
			expectedValueAfterUsefulLife: "5000",
			valueAfterDepreciation: "10000",
			totalNumberOfDepreciations: 5,
			frequencyOfDepreciation: 1,
			openingNumberOfBookedDepreciations: 0,
		});
		expect(
			schedule({
				method: "Written Down Value",
				availableForUseDate: "2022-02-15",
				depreciationStartDate: "2022-02-28",
				valueAfterDepreciation: "10000",
				netPurchaseAmount: "10000",
				expectedValueAfterUsefulLife: "5000",
				totalNumberOfDepreciations: 5,
				frequencyOfDepreciation: 1,
				rateOfDepreciation: rate,
			}),
		).toEqual([
			["2022-02-28", "337.71", "337.71"],
			["2022-03-31", "675.42", "1013.13"],
			["2022-04-30", "675.42", "1688.55"],
			["2022-05-31", "675.42", "2363.97"],
			["2022-06-30", "675.42", "3039.39"],
			["2022-07-15", "1960.61", "5000.00"],
		]);
	});

	it("scrapping mid-month ends with a pro-rated row on the disposal date", () => {
		const base = {
			availableForUseDate: "2025-03-01",
			depreciationStartDate: "2025-03-31",
			expectedValueAfterUsefulLife: "10000",
			totalNumberOfDepreciations: 10,
			frequencyOfDepreciation: 1,
		};
		const full = schedule(base);
		expect(full.slice(0, 2)).toEqual([
			["2025-03-31", "9000.00", "9000.00"],
			["2025-04-30", "9000.00", "18000.00"],
		]);
		const posted = full.slice(0, 2).map(([scheduleDate, amount]) => ({
			scheduleDate,
			depreciationAmount: amount as never,
			voucherNo: "V",
		}));
		// 9000 × 5 days of May's 31.
		expect(
			schedule({ ...base, valueAfterDepreciation: "82000", posted, disposalDate: "2025-05-05" }).slice(2),
		).toEqual([["2025-05-05", "1451.61", "19451.61"]]);
	});

	it("selling an existing asset pro-rates from the last posted row", () => {
		const base = {
			availableForUseDate: "2020-04-01",
			depreciationStartDate: "2023-03-31",
			netPurchaseAmount: "60000",
			valueAfterDepreciation: "36000",
			openingAccumulatedDepreciation: "24000",
			openingNumberOfBookedDepreciations: 2,
			totalNumberOfDepreciations: 5,
		};
		expect(schedule(base)).toEqual([
			["2023-03-31", "12000.00", "36000.00"],
			["2024-03-31", "12000.00", "48000.00"],
			["2025-03-31", "12000.00", "60000.00"],
		]);
		const posted = [{ scheduleDate: "2023-03-31", depreciationAmount: "12000" as never, voucherNo: "V" }];
		expect(
			schedule({ ...base, valueAfterDepreciation: "24000", posted, disposalDate: "2023-05-23" }),
		).toEqual([
			["2023-03-31", "12000.00", "36000.00"],
			["2023-05-23", "1737.70", "37737.70"],
		]);
	});

	it("refuses a start date that leaves no room for the booked periods", () => {
		expect(() =>
			schedule({
				availableForUseDate: "2030-06-06",
				depreciationStartDate: "2030-12-31",
				openingNumberOfBookedDepreciations: 2,
				openingAccumulatedDepreciation: "1000",
			}),
		).toThrow(/already has 2 depreciation periods booked/);
	});
});

describe("dates", () => {
	it("adds months, clamping to the month's last day", () => {
		expect(addMonths("2024-01-31", 1)).toBe("2024-02-29");
		expect(addMonths("2030-12-31", -12)).toBe("2029-12-31");
	});

	it("finds fiscal years outside the company's, by whole years", () => {
		const years = [{ start: "2026-04-01", end: "2027-03-31" }];
		expect(fiscalYearOf(years, "2030-02-01")).toEqual({ start: "2029-04-01", end: "2030-03-31" });
		expect(fiscalYearOf(years, "2025-04-01")).toEqual({ start: "2025-04-01", end: "2026-03-31" });
	});
});

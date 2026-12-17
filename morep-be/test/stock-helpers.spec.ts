import Decimal from "decimal.js";
import { Item } from "../src/modules/setup/entities/masters.entity";
import { batchExpiry } from "../src/modules/platform/stock-ledger.service";
import { distribute } from "../src/modules/stock/stock-documents.service";

const d = (value: number | string) => new Decimal(value);

describe("stock helpers", () => {
	it("distribute shares an amount by weight, the last row taking what rounding leaves", () => {
		const shares = distribute(d(100), [d(1), d(1), d(1)]);
		expect(shares.map((share) => share.toFixed(4))).toEqual(["33.3333", "33.3333", "33.3334"]);
		expect(distribute(d(30), [d(200), d(100)]).map((share) => share.toFixed(2))).toEqual(["20.00", "10.00"]);
		expect(distribute(d(5), [d(0), d(0)]).map((share) => share.toFixed(2))).toEqual(["0.00", "5.00"]);
	});

	it("batchExpiry adds the shelf life, and refuses an item with expiry dates but no shelf life", () => {
		const item = (extra: Partial<Item>) =>
			({ name: "LOT", shelfLifeInDays: null, hasExpiryDate: false, ...extra }) as Item;
		expect(batchExpiry(item({ shelfLifeInDays: 30 }), "2026-01-15")).toBe("2026-02-14");
		expect(batchExpiry(item({}), "2026-01-15")).toBeNull();
		expect(() => batchExpiry(item({ hasExpiryDate: true }), "2026-01-15")).toThrow(/Shelf Life in Days/);
	});
});

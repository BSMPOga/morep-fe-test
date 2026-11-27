import Decimal from "decimal.js";
import { StockLedgerEntry } from "../src/modules/platform/entities/stock-ledger-entry.entity";
import { consumeFifo, Layer, replayLayers } from "../src/modules/platform/stock-ledger.service";

const d = (value: number | string) => new Decimal(value);

describe("FIFO helpers", () => {
	it("consumeFifo takes the oldest layer first and values the last piece exactly", () => {
		const layers: Layer[] = [
			{ sourceId: "1", qty: d(10), value: d(50) },
			{ sourceId: "2", qty: d(10), value: d(70) },
		];
		const consumed = consumeFifo(layers, d(15));
		expect(consumed.toFixed(4)).toBe("85.0000");
		expect(layers).toHaveLength(1);
		expect(layers[0].qty.toString()).toBe("5");
		expect(layers[0].value.toFixed(4)).toBe("35.0000");
	});

	it("consumeFifo leaves no value behind when a layer is split into thirds", () => {
		const layers: Layer[] = [{ sourceId: "1", qty: d(3), value: d(10) }];
		const first = consumeFifo(layers, d(1));
		const second = consumeFifo(layers, d(1));
		const third = consumeFifo(layers, d(1));
		expect(first.plus(second).plus(third).toFixed(4)).toBe("10.0000");
		expect(layers).toHaveLength(0);
	});

	it("replayLayers removes a cancelled receipt's own layer", () => {
		const rows = [
			{ id: "1", actualQty: d(10), stockValueDifference: d(50), reversesId: null },
			{ id: "2", actualQty: d(10), stockValueDifference: d(70), reversesId: null },
			{ id: "3", actualQty: d(-10), stockValueDifference: d(-70), reversesId: "2" },
		] as unknown as StockLedgerEntry[];
		const layers = replayLayers(rows);
		expect(layers).toHaveLength(1);
		expect(layers[0].sourceId).toBe("1");
	});

	it("replayLayers adds a value-only row to the layer it names, and its reversal takes it off", () => {
		const rows = [
			{ id: "1", actualQty: d(10), stockValueDifference: d(500), reversesId: null, adjustsId: null },
			{ id: "2", actualQty: d(-4), stockValueDifference: d(-200), reversesId: null, adjustsId: null },
			{ id: "3", actualQty: d(0), stockValueDifference: d(60), reversesId: null, adjustsId: "1" },
		] as unknown as StockLedgerEntry[];
		expect(replayLayers(rows)[0].value.toFixed(2)).toBe("360.00");
		const reversed = [
			...rows,
			{ id: "4", actualQty: d(0), stockValueDifference: d(-60), reversesId: "3", adjustsId: "1" },
		] as unknown as StockLedgerEntry[];
		expect(replayLayers(reversed)[0].value.toFixed(2)).toBe("300.00");
	});
});

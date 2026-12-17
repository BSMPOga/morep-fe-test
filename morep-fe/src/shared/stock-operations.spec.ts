import { describe, expect, it } from "vitest";
import { inspectionType, readingStatus } from "./stock-operations";

describe("quality inspection readings", () => {
	it("a numeric reading is accepted when every value is within range, a text one when it matches", () => {
		const range = { numeric: true, minValue: "5", maxValue: "10" };
		expect(readingStatus({ ...range, reading: "5\n7, 10" })).toBe("Accepted");
		expect(readingStatus({ ...range, reading: "6\n11" })).toBe("Rejected");
		expect(readingStatus({ ...range, reading: "" })).toBe("Rejected");
		expect(readingStatus({ ...range, reading: "abc" })).toBe("Rejected");
		expect(readingStatus({ numeric: false, value: "Smooth", reading: "Smooth" })).toBe("Accepted");
		expect(readingStatus({ numeric: false, value: "Smooth", reading: "Rough" })).toBe("Rejected");
	});

	it("the inspection type follows the document", () => {
		expect(inspectionType("Purchase Receipt")).toBe("Incoming");
		expect(inspectionType("Delivery Note")).toBe("Outgoing");
		expect(inspectionType("Stock Entry")).toBe("In Process");
	});
});

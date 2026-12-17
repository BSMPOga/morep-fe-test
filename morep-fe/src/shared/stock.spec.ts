import { describe, expect, it } from "vitest";
import { serialNosSchema, serialNosText } from "./stock";

describe("serial numbers", () => {
	it("read a list, or a form's text with one per line (commas also split)", () => {
		expect(serialNosSchema.parse(["A1", "A2"])).toEqual(["A1", "A2"]);
		expect(serialNosSchema.parse("A1\n A2 \n\nA3,A4")).toEqual(["A1", "A2", "A3", "A4"]);
		expect(serialNosSchema.parse(undefined)).toEqual([]);
		expect(serialNosText(["A1", "A2"])).toBe("A1\nA2");
	});
});

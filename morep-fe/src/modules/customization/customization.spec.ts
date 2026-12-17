import { describe, expect, it } from "vitest";
import type { CustomFieldDef } from "../../shared";
import { isHidden, toFields, withProperties } from "./customization";

const def = (extra: Partial<CustomFieldDef>): CustomFieldDef => ({
	fieldname: "f",
	label: "F",
	fieldtype: "Data",
	options: null,
	reqd: false,
	default: null,
	hidden: false,
	readOnly: false,
	inListView: false,
	description: null,
	...extra,
});

describe("custom fields on forms", () => {
	it("maps definitions to form fields", () => {
		const fields = toFields(
			[
				def({ fieldname: "tier", fieldtype: "Select", options: "Gold\n Silver \n", reqd: true }),
				def({ fieldname: "wrap", fieldtype: "Check", default: "1" }),
				def({ fieldname: "shelf", fieldtype: "Link", options: "Warehouse" }),
				def({ fieldname: "lines", fieldtype: "Table", options: "Line" }),
				def({ fieldname: "secret", hidden: true }),
			],
			{ Line: [def({ fieldname: "qty", fieldtype: "Int" })] },
		);
		expect(fields.map((field) => [field.key, field.type])).toEqual([
			["tier", "select"],
			["wrap", "check"],
			["shelf", "link"],
			["lines", "table"],
		]);
		expect(fields[0]).toMatchObject({ options: ["Gold", "Silver"], required: true });
		expect(fields[1].default).toBe(true);
		expect(fields[2].link).toBe("Warehouse");
		expect(fields[3].columns?.[0]).toMatchObject({ key: "qty", type: "int" });
	});

	it("applies Customize Form's properties", () => {
		const properties = [
			{ fieldname: "customerGroupId", property: "label" as const, value: "Segment" },
			{ fieldname: "customerGroupId", property: "reqd" as const, value: "1" },
			{ fieldname: "website", property: "hidden" as const, value: "1" },
		];
		const field = { key: "customerGroupId", label: "Customer Group", type: "link" as const };
		expect(withProperties(field, properties)).toMatchObject({ label: "Segment", required: true });
		expect(isHidden({ key: "website", label: "Website", type: "data" }, properties)).toBe(true);
		expect(isHidden(field, properties)).toBe(false);
	});
});

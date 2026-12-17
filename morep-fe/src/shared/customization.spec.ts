import { describe, expect, it } from "vitest";
import { customDocTypeSchema, customFieldSchema, customSlug, fieldnameOf } from "./customization";

describe("customization", () => {
	it("derives fieldnames and slugs", () => {
		expect(fieldnameOf(" Shelf Number ")).toBe("shelf_number");
		expect(fieldnameOf("Cost (NGN)")).toBe("cost_ngn");
		expect(customSlug("Library  Book")).toBe("library-book");
	});

	it("parses a custom field with defaults and a custom DocType's name", () => {
		const field = customFieldSchema.parse({
			doctype: "Customer",
			label: "Tier",
			fieldtype: "Data",
			options: " ",
		});
		expect(field).toMatchObject({ fieldname: "", options: null, reqd: false, idx: 0 });
		const docType = customDocTypeSchema.safeParse({
			docTypeName: "Library   Book",
			module: "setup",
			fields: [{ label: "Title", fieldtype: "Data" }],
		});
		expect(docType.success && docType.data.docTypeName).toBe("Library Book");
		expect(
			customDocTypeSchema.safeParse({ docTypeName: "1 Book", module: "setup", fields: [] }).success,
		).toBe(false);
	});
});

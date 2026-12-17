import { describe, expect, it } from "vitest";
import { renderTemplate } from "./notifications";

describe("renderTemplate", () => {
	const context = {
		doctype: "Sales Order",
		doc: { name: "SO-1", total: 12.5, paid: false, custom: { ref: "<a>" } },
	};

	it("fills doc fields, custom fields and the doctype", () => {
		expect(
			renderTemplate(
				"{{ doctype }} {{doc.name}}: {{ doc.total }} {{ doc.paid }} {{ doc.custom.ref }}",
				context,
			),
		).toBe("Sales Order SO-1: 12.5 false <a>");
	});

	it("leaves missing and non-text values empty", () => {
		expect(renderTemplate("[{{ doc.nothing }}][{{ doc.custom }}][{{ doc.name.deep }}]", context)).toBe(
			"[][][]",
		);
	});

	it("escapes each value, not the template", () => {
		expect(renderTemplate("<b>{{ doc.custom.ref }}</b>", context, (v) => v.replace(/</g, "&lt;"))).toBe(
			"<b>&lt;a></b>",
		);
	});
});

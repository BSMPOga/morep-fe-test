import { STOCK_OPERATIONS_DOCTYPES } from "../../shared";
import { describe, expect, it } from "vitest";
import { moduleForPath } from "../../desk/registry";
import { doctypeFor } from "../documents/doctypes";
import { masterFor, withLink, type Field } from "../masters/definitions";
import { TRANSACTION_FORMS } from "../transactions/forms";

describe("stock operations", () => {
	it("every stock operations document has a form and a page under Stock", () => {
		for (const doctype of STOCK_OPERATIONS_DOCTYPES) {
			expect(TRANSACTION_FORMS[doctype]).toBeDefined();
			const definition = doctypeFor(doctype)!;
			expect(definition.module).toBe("stock");
			expect(moduleForPath(definition.path)?.key).toBe("stock");
		}
	});

	it("the new masters have pages under Stock", () => {
		for (const doctype of ["Quality Inspection Parameter", "Quality Inspection Template", "Putaway Rule"]) {
			expect(moduleForPath(masterFor(doctype)!.path)?.key).toBe("stock");
		}
	});

	it("a shipment's party links to a customer or supplier, never to the company itself", () => {
		const party: Field = { key: "pickupPartyId", label: "Party", type: "link", linkBy: "pickupFromType" };
		expect(withLink(party, { pickupFromType: "Customer" }).link).toBe("Customer");
		expect(withLink(party, { pickupFromType: "Company" }).link).toBeUndefined();
	});

	it("an inspection links to the document its reference type names, drafts included", () => {
		const reference = TRANSACTION_FORMS["Quality Inspection"].header.find(
			(field) => field.key === "referenceId",
		)!;
		expect(withLink(reference, { referenceType: "Delivery Note" }).link).toBe("Delivery Note");
		expect(reference.pick?.({ id: "1", name: "DN-1", docstatus: 0 })).toBe(true);
		expect(reference.pick?.({ id: "2", name: "DN-2", docstatus: 2 })).toBe(false);
	});
});

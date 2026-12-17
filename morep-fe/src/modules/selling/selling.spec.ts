import { describe, expect, it } from "vitest";
import { liveTotals, statusTheme } from "../buying/buying";
import { TRANSACTION_FORMS } from "../transactions/forms";
import { SALES_TAX_COLUMNS, SELLING_FORMS } from "./selling";

describe("selling forms", () => {
	it("cover every buying, selling, asset, stock, stock operations, manufacturing, projects and accounts doctype; buying and selling each with its own price list", () => {
		expect(Object.keys(TRANSACTION_FORMS).sort()).toEqual(
			[
				"Asset",
				"Asset Capitalization",
				"Asset Maintenance Log",
				"Asset Movement",
				"Asset Repair",
				"Asset Value Adjustment",
				"BOM",
				"Job Card",
				"Material Request",
				"Production Plan",
				"Work Order",
				"Delivery Note",
				"Purchase Invoice",
				"Purchase Order",
				"Purchase Receipt",
				"Quotation",
				"Request for Quotation",
				"Sales Invoice",
				"Sales Order",
				"Stock Entry",
				"Stock Reconciliation",
				"Supplier Quotation",
				"Timesheet",
				"Journal Entry",
				"Payment Entry",
				"Payment Reconciliation",
				"Period Closing Voucher",
				"Quality Inspection",
				"Landed Cost Voucher",
				"Pick List",
				"Packing Slip",
				"Shipment",
				"Bank Transaction",
				"Expense Claim",
				"Salary Slip",
				"Subcontracting Order",
				"Subcontracting Receipt",
				"Blanket Order",
				"Sales Forecast",
				"Master Production Schedule",
			].sort(),
		);
		expect(SELLING_FORMS["Sales Order"].priceListField).toBe("sellingPriceListId");
		expect(TRANSACTION_FORMS["Purchase Order"].priceListField).toBe("buyingPriceListId");
	});

	it("start a new sales order dated today, with pricing rules on", () => {
		const today = new Date().toISOString().slice(0, 10);
		expect(SELLING_FORMS["Sales Order"].defaults()).toMatchObject({
			transactionDate: today,
			deliveryDate: today,
			ignorePricingRule: false,
			items: [],
		});
	});

	it("have no tax category or add/deduct, since selling taxes always add to the total", () => {
		expect(SALES_TAX_COLUMNS.map((column) => column.key)).not.toContain("category");
		expect(SALES_TAX_COLUMNS.map((column) => column.key)).not.toContain("addDeductTax");
	});

	it("total a pricing rule's discount off the list rate", () => {
		const totals = liveTotals({
			items: [{ qty: "10", priceListRate: "50", discountPercentage: "10", rate: "" }],
			taxes: [],
		});
		expect(totals.items[0].rate.toFixed(2)).toBe("45.00");
		expect(totals.grandTotal.toFixed(2)).toBe("450.00");
	});

	it("colour selling statuses as ERPNext's list indicators", () => {
		expect(statusTheme("To Deliver and Bill")).toBe("amber");
		expect(statusTheme("Ordered")).toBe("green");
		expect(statusTheme("Open")).toBe("blue");
		expect(statusTheme("Credit Note Issued")).toBe("blue");
	});
});

import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

// Frappe UI selects are listboxes: open the combobox, then choose the option.
async function choose(page: Page, label: string, option: string, scope = page.locator("body")) {
	await scope.getByRole("combobox", { name: label }).first().click();
	await page.getByRole("option", { name: option, exact: true }).click();
}

async function createMaster(page: Page, path: string, field: string, value: string) {
	await page.goto(path);
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/new$`));
	await page.getByLabel(field, { exact: true }).fill(value);
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`));
}

test("a quotation becomes an approved sales order, then an invoice that is submitted and cancelled", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	await createMaster(page, "/desk/customer", "Customer Name", "Ada Retail");
	await createMaster(page, "/desk/item", "Item Code", "WIDGET-1");

	// The admin turns on the Sales Order Approval workflow, so every sales order needs approval.
	await page.goto("/desk/workflow");
	await page.getByRole("cell", { name: "Sales Order Approval" }).click();
	await page.getByRole("checkbox", { name: "Is Active" }).check();
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");

	await page.getByRole("link", { name: "Selling", exact: true }).click();
	await page.getByRole("link", { name: "Quotation", exact: true }).click();
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(/\/desk\/quotation\/SAL-QTN-\d{4}-00001$/);
	await choose(page, "Customer", "Ada Retail");
	await page.getByRole("button", { name: "Add Row" }).first().click();
	const items = page.getByRole("table", { name: "Items" });
	await choose(page, "Item", "WIDGET-1", items);
	await choose(page, "Warehouse", "Stores", items);
	await items.getByLabel("Quantity").fill("4");
	await items.getByLabel("Rate").fill("25");
	await expect(page.getByTestId("grand-total")).toHaveText("100.00");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Open", { exact: true })).toBeVisible();

	await page.getByRole("button", { name: "Create Sales Order" }).click();
	await expect(page).toHaveURL(/\/desk\/sales-order\/SAL-ORD-\d{4}-00001$/);
	await page.getByRole("button", { name: "Request Approval" }).click();
	await expect(page.getByText("Pending Approval", { exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: "Submit" })).toHaveCount(0);
	await page.getByRole("button", { name: "Approve" }).click();
	await expect(page.getByText("To Deliver and Bill", { exact: true })).toBeVisible();

	await page.getByRole("button", { name: "Create Sales Invoice" }).click();
	await expect(page).toHaveURL(/\/desk\/sales-invoice\/ACC-SINV-\d{4}-00001$/);
	await expect(page.getByTestId("grand-total")).toHaveText("100.00");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Unpaid", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Cancel" }).click();
	await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();

	await page.goto("/desk/quotation");
	await expect(page.getByText("Ordered", { exact: true })).toBeVisible();
});

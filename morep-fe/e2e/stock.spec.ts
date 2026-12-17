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

// One item row: the item, Stores, a quantity and a rate.
async function itemRow(page: Page, qty: string, rate: string) {
	await page.getByRole("button", { name: "Add Row" }).first().click();
	const items = page.getByRole("table", { name: "Items" });
	await choose(page, "Item", "WIDGET-1", items);
	await choose(page, "Warehouse", "Stores", items);
	await items.getByLabel("Quantity").fill(qty);
	await items.getByLabel("Rate").fill(rate);
}

test("goods are received, delivered and billed, and the stock balance shows what is left", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	await createMaster(page, "/desk/supplier", "Supplier Name", "Acme Supplies");
	await createMaster(page, "/desk/customer", "Customer Name", "Ada Retail");
	await createMaster(page, "/desk/item", "Item Code", "WIDGET-1");

	await page.getByRole("link", { name: "Stock", exact: true }).click();
	await page.getByRole("link", { name: "Purchase Receipt", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/purchase-receipt$/);
	await page.getByRole("button", { name: "Create", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/purchase-receipt\/MAT-PRE-\d{4}-00001$/);
	await choose(page, "Supplier", "Acme Supplies");
	await itemRow(page, "10", "50");
	await expect(page.getByTestId("grand-total")).toHaveText("500.00");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("To Bill", { exact: true }).first()).toBeVisible();
	await expect(page.getByRole("button", { name: "Create Purchase Invoice" })).toBeVisible();

	await page.getByRole("link", { name: "Delivery Note", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/delivery-note$/);
	await page.getByRole("button", { name: "Create", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/delivery-note\/MAT-DN-\d{4}-00001$/);
	await choose(page, "Customer", "Ada Retail");
	await itemRow(page, "4", "80");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("To Bill", { exact: true }).first()).toBeVisible();
	await page.getByRole("button", { name: "Create Sales Invoice" }).click();
	await expect(page).toHaveURL(/\/desk\/sales-invoice\/ACC-SINV-\d{4}-00001$/);
	await expect(page.getByTestId("grand-total")).toHaveText("320.00");

	await page.goto("/desk/stock-balance");
	const report = page.getByRole("table", { name: "Stock Balance" });
	const row = report.getByRole("row").filter({ hasText: "WIDGET-1" });
	await expect(row).toContainText("Stores");
	await expect(row.getByRole("cell").nth(8)).toHaveText("6");
	await expect(row.getByRole("cell").nth(9)).toHaveText("300");
});

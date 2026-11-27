import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

// Frappe UI selects are listboxes: open the combobox, then choose the option.
async function choose(page: Page, label: string, option: string | RegExp, scope = page.locator("body")) {
	await scope.getByRole("combobox", { name: label }).first().click();
	await page.getByRole("option", { name: option, exact: typeof option === "string" }).click();
}

async function createMaster(page: Page, path: string, field: string, value: string) {
	await page.goto(path);
	// An empty list offers Create; one with rows, Add <doctype>.
	await page
		.getByRole("button", { name: /^(Create|Add Item)$/ })
		.first()
		.click();
	await expect(page).toHaveURL(new RegExp(`${path}/new$`));
	await page.getByLabel(field, { exact: true }).fill(value);
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`));
}

async function newDocument(page: Page, path: string) {
	await page.goto(path);
	await page.getByRole("button", { name: "Create", exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/[A-Z-]+-\\d{4}-\\d{5}$`));
}

async function saveAndSubmit(page: Page, status: string) {
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText(status, { exact: true }).first()).toBeVisible();
}

test("a BOM's work order moves materials to work in progress and makes the finished item", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	await createMaster(page, "/desk/item", "Item Code", "LEG-1");
	await createMaster(page, "/desk/item", "Item Code", "TABLE-1");

	// Four legs in stock.
	await newDocument(page, "/desk/stock-entry");
	await page.getByRole("button", { name: "Add Row" }).first().click();
	const stockRows = page.getByRole("table", { name: "Items" });
	await choose(page, "Item", "LEG-1", stockRows);
	await choose(page, "Target Warehouse", "Stores", stockRows);
	await stockRows.getByLabel("Quantity").fill("4");
	await stockRows.getByLabel("Basic Rate").fill("25");
	await saveAndSubmit(page, "Submitted");

	// A table is four legs.
	await page.getByRole("link", { name: "Manufacturing", exact: true }).click();
	await newDocument(page, "/desk/bom");
	await choose(page, "Item", "TABLE-1");
	await page.getByRole("button", { name: "Add Row" }).first().click();
	const bomRows = page.getByRole("table", { name: "Items" });
	await choose(page, "Item", "LEG-1", bomRows);
	await bomRows.getByLabel("Quantity").fill("4");
	await saveAndSubmit(page, "Default");
	await expect(page.getByLabel("Total Cost", { exact: true })).toHaveValue("100");

	await newDocument(page, "/desk/work-order");
	const workOrder = page.url();
	await choose(page, "Item To Manufacture", "TABLE-1");
	await choose(page, "BOM No", /^BOM-\d{4}-00001$/);
	await page.getByLabel("Qty To Manufacture", { exact: true }).fill("1");
	await choose(page, "Source Warehouse", "Stores");
	await choose(page, "Work-in-Progress Warehouse", "Work In Progress");
	await choose(page, "Target Warehouse", "Finished Goods");
	await saveAndSubmit(page, "Not Started");

	await page.getByRole("button", { name: "Start" }).click();
	await expect(page).toHaveURL(/\/desk\/stock-entry\/MAT-STE-\d{4}-00002$/);
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();

	await page.goto(workOrder);
	await expect(page.getByText("In Process", { exact: true }).first()).toBeVisible();
	await page.getByRole("button", { name: "Finish" }).click();
	await expect(page).toHaveURL(/\/desk\/stock-entry\/MAT-STE-\d{4}-00003$/);
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();

	await page.goto(workOrder);
	await expect(page.getByText("Completed", { exact: true }).first()).toBeVisible();
	await expect(page.getByLabel("Manufactured Qty", { exact: true })).toHaveValue("1");
});

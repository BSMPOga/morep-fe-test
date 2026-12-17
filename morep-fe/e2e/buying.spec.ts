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

test("an order is approved, invoiced, and the invoice submitted and cancelled", async ({ page, request }) => {
	await newAdmin(page, request);
	await createMaster(page, "/desk/supplier", "Supplier Name", "Acme Supplies");
	await createMaster(page, "/desk/item", "Item Code", "BOLT-1");

	await page.getByRole("link", { name: "Buying", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/purchase-order$/);
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(/\/desk\/purchase-order\/PUR-ORD-\d{4}-00001$/);

	await choose(page, "Supplier", "Acme Supplies");
	await page.getByRole("button", { name: "Add Row" }).first().click();
	const items = page.getByRole("table", { name: "Items" });
	await choose(page, "Item", "BOLT-1", items);
	await choose(page, "Warehouse", "Stores", items);
	await items.getByLabel("Quantity").fill("10");
	await items.getByLabel("Rate").fill("50");
	await expect(items.getByLabel("Amount")).toHaveText("500.00");
	await expect(page.getByTestId("grand-total")).toHaveText("500.00");

	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	// Orders are submitted by approval, not by Submit.
	await expect(page.getByRole("button", { name: "Submit" })).toHaveCount(0);
	await page.getByRole("button", { name: "Request Approval" }).click();
	await expect(page.getByText("Pending Approval", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Approve" }).click();
	await expect(page.getByText("To Receive and Bill", { exact: true })).toBeVisible();
	// History says who acted, by name.
	await expect(page.getByRole("cell", { name: "Ada Lovelace" }).first()).toBeVisible();

	await page.getByRole("button", { name: "Create Purchase Invoice" }).click();
	await expect(page).toHaveURL(/\/desk\/purchase-invoice\/ACC-PINV-\d{4}-00001$/);
	await expect(page.getByTestId("grand-total")).toHaveText("500.00");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Unpaid", { exact: true })).toBeVisible();

	await page.getByRole("button", { name: "Cancel" }).click();
	await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();

	// The order's list shows it billed and back again.
	await page.goto("/desk/purchase-order");
	await expect(page.getByRole("cell", { name: "Acme Supplies" })).toBeVisible();
	await expect(page.getByText("To Receive and Bill", { exact: true })).toBeVisible();
});

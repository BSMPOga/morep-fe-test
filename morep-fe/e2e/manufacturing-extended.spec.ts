import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

async function choose(page: Page, label: string, option: string | RegExp, scope = page.locator("body")) {
	await scope.getByRole("combobox", { name: label }).first().click();
	await page.getByRole("option", { name: option, exact: typeof option === "string" }).click();
}

async function createMaster(page: Page, path: string, field: string, value: string) {
	await page.goto(`${path}/new`);
	await page.getByLabel(field, { exact: true }).fill(value);
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`));
}

test("a blanket order makes a sales order at its rate; the BOM Update Tool and the reports open", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	await createMaster(page, "/desk/item", "Item Code", "THING-1");
	await createMaster(page, "/desk/customer", "Customer Name", "Acme Buyer");

	await page.goto("/desk/blanket-order");
	await page.getByRole("button", { name: "Create", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/blanket-order\/MFG-BLR-\d{4}-\d{5}$/);
	await choose(page, "Customer", "Acme Buyer");
	await page.getByRole("button", { name: "Add Row" }).first().click();
	const rows = page.getByRole("table", { name: "Items" });
	await choose(page, "Item", "THING-1", rows);
	await rows.getByLabel("Quantity").fill("100");
	await rows.getByLabel("Rate").fill("9");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();

	await page.getByRole("button", { name: "Create Sales Order" }).click();
	await page.getByRole("menuitem", { name: "Stores" }).click();
	await expect(page).toHaveURL(/\/desk\/sales-order\/SAL-ORD-\d{4}-\d{5}$/);
	const ordered = page.getByRole("table", { name: "Items" });
	await expect(ordered.getByLabel("Quantity")).toHaveValue("100");
	await expect(ordered.getByLabel("Rate")).toHaveValue("9");

	await page.goto("/desk/bom-update-tool");
	await page.getByRole("button", { name: "Update latest price in all BOMs" }).click();
	await expect(page.getByText("Updated the cost of 0 BOMs.")).toBeVisible();

	await page.goto("/desk/work-order-summary");
	await expect(page.getByRole("table", { name: "Work Order Summary" })).toBeVisible();
	await expect(page.getByText("Nothing to show.")).toBeVisible();
});

import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

// Frappe UI selects are listboxes: open the combobox, then choose the option.
async function choose(page: Page, label: string, option: string | RegExp, index = 0) {
	await page.getByRole("combobox", { name: label }).nth(index).click();
	await page.getByRole("option", { name: option, exact: typeof option === "string" }).click();
}

test("an admin browses the chart of accounts, adds an account, and completes the company profile", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);

	await page.getByRole("link", { name: "Accounts", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/account$/);
	const tree = page.getByRole("tree", { name: "Chart of Accounts" });
	await expect(tree.getByRole("button", { name: /^Application of Funds \(Assets\)/ })).toBeVisible();
	await expect(tree.getByRole("button", { name: /^Current Assets/ })).toBeVisible();
	await tree.getByRole("button", { name: /^Expand Current Assets/ }).click();
	await expect(tree.getByRole("button", { name: "Cash In Hand", exact: true })).toBeVisible();

	await page.getByRole("button", { name: "Add Account" }).click();
	await expect(page).toHaveURL(/\/desk\/account\/new$/);
	await page.getByLabel("Account Name").fill("Petty Cash");
	await choose(page, "Parent Account", "Cash In Hand");
	await page.getByRole("button", { name: "Save" }).click();
	// Rows open by id, so a rename keeps the page and every link.
	await expect(page).toHaveURL(/\/desk\/account\/[0-9a-f-]{36}$/);
	const accountUrl = page.url();
	await expect(page.getByText("Saved.")).toBeVisible();
	await expect(page.getByLabel("Root Type")).toHaveValue("Asset");
	await page.getByLabel("Account Name").fill("Float");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByText("Saved.")).toBeVisible();
	await expect(page.locator('span[aria-current="page"]')).toHaveText("Float");
	expect(page.url()).toBe(accountUrl);

	await page.getByRole("link", { name: "Setup", exact: true }).click();
	await page.getByRole("link", { name: "Company", exact: true }).click();
	await expect(page.getByLabel("Default Cash Account", { exact: true })).toHaveText("Cash");
	await page.getByLabel("Tax ID").fill("TIN-0001");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByText("Saved.")).toBeVisible();
	await page.reload();
	await expect(page.getByLabel("Tax ID")).toHaveValue("TIN-0001");
});

test("an admin creates an item with a second unit and a selling rate, then a customer", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);

	await page.getByRole("link", { name: "Stock", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/item$/);
	await expect(page.getByText("No Item created")).toBeVisible();
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(/\/desk\/item\/new$/);

	await page.getByLabel("Item Code").fill("PEN-1");
	await page.getByLabel("Item Name").fill("Blue Pen");
	await page.getByLabel("Standard Selling Rate").fill("2.50");
	await page.getByRole("button", { name: "Add Row" }).click();
	// Scoped to the table: the item also has a Weight UOM.
	await page.getByRole("table", { name: "UOMs" }).getByRole("combobox", { name: "UOM", exact: true }).click();
	await page.getByRole("option", { name: "Box", exact: true }).click();
	await page.getByLabel("Conversion Factor").fill("12");
	await page.getByRole("button", { name: "Save" }).click();

	await expect(page).toHaveURL(/\/desk\/item\/[0-9a-f-]{36}$/);
	await expect(page.getByText("Saved.")).toBeVisible();
	// The stock UOM row is added first, at 1.
	const units = page.getByRole("table", { name: "UOMs" });
	await expect(units.getByRole("combobox", { name: "UOM" }).first()).toContainText("Nos");
	await expect(units.getByLabel("Conversion Factor").first()).toHaveValue("1");
	await expect(units.getByLabel("Conversion Factor").nth(1)).toHaveValue("12");

	await page.getByRole("button", { name: "Pricing" }).click();
	await page.getByRole("link", { name: "Item Price", exact: true }).click();
	await expect(page.getByRole("cell", { name: "PEN-1" })).toBeVisible();
	await expect(page.getByRole("cell", { name: "2.5" })).toBeVisible();

	await page.getByRole("link", { name: "Selling", exact: true }).click();
	await page.getByRole("link", { name: "Customer", exact: true }).click();
	await expect(page.getByText("No Customer created")).toBeVisible();
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(/\/desk\/customer\/new$/);
	await page.getByLabel("Customer Name").fill("Ada Stores");
	await choose(page, "Customer Type", "Individual");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(/\/desk\/customer\/[0-9a-f-]{36}$/);
	await page.getByRole("link", { name: "Customer", exact: true }).first().click();
	await expect(page.getByRole("cell", { name: "Ada Stores" })).toBeVisible();
});

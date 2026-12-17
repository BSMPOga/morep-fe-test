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

test("an invoice is paid from its Create Payment, and the profit shows in the Profit and Loss Statement", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	await createMaster(page, "/desk/customer", "Customer Name", "Ada Retail");
	await createMaster(page, "/desk/item", "Item Code", "WIDGET-1");

	await page.goto("/desk/sales-invoice");
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(/\/desk\/sales-invoice\/ACC-SINV-\d{4}-00001$/);
	await choose(page, "Customer", "Ada Retail");
	await page.getByRole("button", { name: "Add Row" }).first().click();
	const items = page.getByRole("table", { name: "Items" });
	await choose(page, "Item", "WIDGET-1", items);
	await items.getByLabel("Quantity").fill("4");
	await items.getByLabel("Rate").fill("25");
	await expect(page.getByTestId("grand-total")).toHaveText("100.00");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Unpaid", { exact: true })).toBeVisible();
	const invoice = page.url();

	await page.getByRole("button", { name: "Create Payment" }).click();
	await expect(page).toHaveURL(/\/desk\/payment-entry\/ACC-PAY-\d{4}-00001$/);
	await expect(page.getByLabel("Paid Amount", { exact: true })).toHaveValue("100");
	await expect(page.getByRole("table", { name: "Payment References" }).getByText("ACC-SINV")).toBeVisible();
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();

	await page.goto(invoice);
	await expect(page.locator("header").getByText("Paid", { exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: "Create Payment" })).toHaveCount(0);

	await page.getByRole("link", { name: "Accounts", exact: true }).click();
	await page.getByRole("button", { name: "Reports" }).click();
	await page.getByRole("link", { name: "Profit and Loss Statement", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/profit-and-loss-statement$/);
	const statement = page.getByRole("table", { name: "Profit and Loss Statement" });
	await expect(statement.getByRole("row", { name: /Profit for the year/ })).toContainText("100.00");
});

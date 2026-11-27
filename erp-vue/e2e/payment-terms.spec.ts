import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

async function choose(page: Page, label: string, option: string, scope = page.locator("body")) {
	await scope.getByRole("combobox", { name: label, exact: true }).first().click();
	await page.getByRole("option", { name: option, exact: true }).click();
}

async function createMaster(page: Page, path: string, fill: (page: Page) => Promise<void>) {
	await page.goto(`${path}/new`);
	await fill(page);
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`));
}

test("an invoice on a 40/60 template is due in two terms", async ({ page, request }) => {
	await newAdmin(page, request);
	await createMaster(page, "/desk/payment-term", async (p) => {
		await p.getByLabel("Payment Term Name", { exact: true }).fill("Advance");
		await p.getByLabel("Invoice Portion (%)", { exact: true }).fill("40");
	});
	await createMaster(page, "/desk/payment-term", async (p) => {
		await p.getByLabel("Payment Term Name", { exact: true }).fill("Net 30");
		await p.getByLabel("Invoice Portion (%)", { exact: true }).fill("60");
		await p.getByLabel("Credit Days", { exact: true }).fill("30");
	});
	await createMaster(page, "/desk/payment-terms-template", async (p) => {
		await p.getByLabel("Template Name", { exact: true }).fill("40/60");
		const terms = p.getByRole("table", { name: "Payment Terms" });
		await p.getByRole("button", { name: "Add Row" }).click();
		await choose(p, "Payment Term", "Advance", terms.getByRole("row").nth(1));
		await p.getByRole("button", { name: "Add Row" }).click();
		await choose(p, "Payment Term", "Net 30", terms.getByRole("row").nth(2));
	});
	await createMaster(page, "/desk/customer", async (p) => {
		await p.getByLabel("Customer Name", { exact: true }).fill("Ada Retail");
	});
	await createMaster(page, "/desk/item", async (p) => {
		await p.getByLabel("Item Code", { exact: true }).fill("SERVICE-1");
	});

	await page.goto("/desk/sales-invoice");
	await page.getByRole("button", { name: "Create", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/sales-invoice\/ACC-SINV-\d{4}-00001$/);
	await choose(page, "Customer", "Ada Retail");
	await page.getByRole("button", { name: "Add Row" }).first().click();
	const items = page.getByRole("table", { name: "Items" });
	await choose(page, "Item", "SERVICE-1", items);
	await items.getByLabel("Quantity").fill("1");
	await items.getByLabel("Rate").fill("1000");
	await choose(page, "Payment Terms Template", "40/60");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");

	const schedule = page.getByRole("table", { name: "Payment Schedule" });
	await expect(schedule.getByLabel("Payment Amount").nth(0)).toHaveValue("400");
	await expect(schedule.getByLabel("Payment Amount").nth(1)).toHaveValue("600");
	const due = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
	await expect(page.getByRole("combobox", { name: "Due Date" }).first()).toHaveValue(due);
});

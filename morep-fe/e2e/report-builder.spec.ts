import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

// Frappe UI selects are listboxes: open the combobox, then choose the option.
async function choose(page: Page, label: string, option: string) {
	await page.getByRole("combobox", { name: label }).first().click();
	await page.getByRole("option", { name: option, exact: true }).click();
}

test("an admin builds, filters and saves a report, and saves a variant of Stock Balance", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	const tag = Date.now().toString(36);
	for (const name of [`Acme ${tag}`, `Beta ${tag}`]) {
		await page.goto("/desk/customer/new");
		await page.getByLabel("Customer Name").fill(name);
		await page.getByRole("button", { name: "Save" }).click();
		await expect(page).toHaveURL(/\/desk\/customer\/[0-9a-f-]{36}$/);
	}

	await page.goto("/desk/setup");
	await page.getByRole("button", { name: "Reports" }).click();
	await page.getByRole("link", { name: "Report Builder" }).click();
	await choose(page, "Document Type", "Customer");
	const report = page.getByRole("table", { name: "Report" });
	await expect(report).toContainText(`Beta ${tag}`);

	await page.getByRole("button", { name: "Add Filter" }).click();
	await choose(page, "Filter 1", "Customer Name");
	await choose(page, "Operator", "like");
	await page.getByLabel("Value").fill("Acme");
	await page.getByRole("button", { name: "Run" }).click();
	await expect(report).toContainText(`Acme ${tag}`);
	await expect(report).not.toContainText(`Beta ${tag}`);

	await page.getByLabel("Report Name").fill(`Acme only ${tag}`);
	await page.getByRole("button", { name: "Save As" }).click();
	// Saving opens the saved report (its own URL).
	await expect(page).toHaveURL(/report=[0-9a-f-]{36}/);
	await expect(page.getByRole("heading", { name: `Acme only ${tag}` })).toBeVisible();

	// A saved variant of a built-in report keeps its hidden columns.
	await page.goto("/desk/stock-balance");
	await expect(page.getByRole("columnheader", { name: "Opening Qty" })).toBeVisible();
	await page.getByRole("button", { name: "Columns" }).click();
	await page.getByRole("menuitem", { name: /Opening Qty/ }).click();
	await expect(page.getByRole("columnheader", { name: "Opening Qty" })).toHaveCount(0);
	await page.getByRole("button", { name: "Save As" }).click();
	await page.getByLabel("Report name").fill(`Lean balance ${tag}`);
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/stock-balance\?report=/);

	await page.goto("/desk/reports");
	const saved = page.getByRole("table", { name: "Saved Reports" });
	await expect(saved).toContainText(`Acme only ${tag}`);
	await saved.getByRole("button", { name: `Lean balance ${tag}`, exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/stock-balance\?report=/);
	await expect(page.getByRole("columnheader", { name: "Balance Qty" })).toBeVisible();
	await expect(page.getByRole("columnheader", { name: "Opening Qty" })).toHaveCount(0);

	await page.goto("/desk/reports");
	await saved.getByRole("button", { name: `Acme only ${tag}`, exact: true }).click();
	await expect(page.getByRole("heading", { name: `Acme only ${tag}` })).toBeVisible();
	await expect(report).toContainText(`Acme ${tag}`);
	await expect(report).not.toContainText(`Beta ${tag}`);
});

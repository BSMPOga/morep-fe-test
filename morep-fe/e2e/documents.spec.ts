import { expect, test } from "@playwright/test";
import { newAdmin } from "./support/ui";

test("an admin creates a journal entry, saves it, and submits it", async ({ page, request }) => {
	await newAdmin(page, request);

	await page.getByRole("link", { name: "Accounts", exact: true }).click();
	await page.getByRole("link", { name: "Journal Entry", exact: true }).click();
	await expect(page.getByText("No Journal Entry created")).toBeVisible();
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(/\/desk\/journal-entry\/Journal%20Entry-\d{4}-00001$/);
	// The form starts dated today, as a plain Journal Entry.
	await expect(page.getByText("Not Saved")).toBeVisible();
	const lines = page.getByRole("table", { name: "Accounting Entries" });
	await page.getByRole("button", { name: "Add Row" }).click();
	await page.getByRole("button", { name: "Add Row" }).click();
	// Accounts come from the company's seeded chart.
	await lines.getByRole("combobox", { name: "Account" }).first().click();
	await page.getByRole("option", { name: "Cash", exact: true }).click();
	await lines.getByLabel("Debit").first().fill("100.00");
	await lines.getByRole("combobox", { name: "Account" }).nth(1).click();
	await page.getByRole("option", { name: "Sales", exact: true }).click();
	await lines.getByLabel("Credit").nth(1).fill("100.00");
	await expect(page.getByText("Not Saved")).toBeVisible();

	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	await expect(page.getByText("Draft", { exact: true })).toBeVisible();

	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();
	await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
	await expect(page.getByText("submit", { exact: true })).toBeVisible();

	// The list shows it as submitted.
	await page.getByRole("link", { name: "Journal Entry", exact: true }).first().click();
	await expect(page.getByText("1 of 1")).toBeVisible();
	await expect(page.getByText("Submitted", { exact: true })).toBeVisible();
});

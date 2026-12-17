import { expect, test } from "@playwright/test";
import { newAdmin } from "./support/ui";

test("an admin imports customers from a CSV file and reads the log", async ({ page, request }) => {
	await newAdmin(page, request);

	await page.getByRole("link", { name: "Data Import" }).click();
	await expect(page).toHaveURL(/\/desk\/data-import$/);
	await page.getByRole("combobox", { name: "Document Type" }).click();
	await page.getByRole("option", { name: "Customer", exact: true }).click();
	const tag = Date.now().toString(36);
	await page.getByLabel("Import File").setInputFiles({
		name: "customers.csv",
		mimeType: "text/csv",
		buffer: Buffer.from(
			`customerName,customerGroup,shoeSize\r\nAcme ${tag},Commercial,9\r\nBeta ${tag},Nowhere,10\r\n`,
		),
	});

	const columns = page.getByRole("table", { name: "Columns" });
	await expect(columns).toContainText("customerGroupId (by name)");
	await expect(columns).toContainText("Column shoeSize is not a field; it is skipped");
	await page.getByRole("button", { name: "Start Import" }).click();

	const log = page.getByRole("table", { name: "Import Log" });
	await expect(page.getByText("1 of 2 records imported")).toBeVisible();
	await expect(log).toContainText(`Acme ${tag}`);
	await expect(log).toContainText("Customer Group Nowhere not found");
	await expect(page.getByRole("button", { name: /Customer: customers\.csv/ })).toBeVisible();
});

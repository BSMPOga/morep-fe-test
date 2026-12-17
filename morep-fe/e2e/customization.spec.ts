import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

// Frappe UI selects are listboxes: open the combobox, then choose the option.
async function choose(page: Page, label: string, option: string) {
	await page.getByRole("combobox", { name: label }).first().click();
	await page.getByRole("option", { name: option, exact: true }).click();
}

test("an admin adds a mandatory custom field to Customer and a custom DocType with records", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);

	// Setup > Customization > Custom Field: a mandatory Loyalty Number on Customer.
	await page.getByRole("button", { name: "Customization" }).click();
	await page.getByRole("link", { name: "Custom Field", exact: true }).click();
	await page.getByRole("button", { name: "Create" }).click();
	await choose(page, "Document Type", "Customer");
	await page.getByLabel("Label", { exact: true }).fill("Loyalty Number");
	await page.getByRole("checkbox", { name: "Mandatory" }).check();
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(/\/desk\/custom-field\/[0-9a-f-]{36}$/);

	// The customer form asks for it.
	await page.goto("/desk/customer/new");
	await page.getByLabel("Customer Name").fill("Acme Stores");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("alert")).toContainText("Value missing for Customer: Loyalty Number");
	await page.getByLabel("Loyalty Number").fill("L-100");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(/\/desk\/customer\/[0-9a-f-]{36}$/);
	await expect(page.getByLabel("Loyalty Number")).toHaveValue("L-100");

	// A custom DocType with one field, and a record of it.
	await page.goto("/desk/custom-doctype/new");
	await page.getByLabel("Name", { exact: true }).fill("Library Book");
	await page.getByLabel(/Naming Series/).fill("BOOK");
	await page.getByRole("button", { name: "Add Row" }).click();
	await page.getByRole("table", { name: "Fields" }).getByLabel("Label").fill("Title");
	await page.getByRole("table", { name: "Fields" }).getByRole("checkbox", { name: "In List View" }).check();
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(/\/desk\/custom-doctype\/[0-9a-f-]{36}$/);

	await page.goto("/desk/custom");
	await page.getByText("Library Book").click();
	await expect(page).toHaveURL(/\/desk\/custom\/library-book$/);
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(/\/desk\/custom\/library-book\/BOOK-\d{4}-\d+$/);
	await page.getByLabel("Title").fill("Dune");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();

	await page.goto("/desk/custom/library-book");
	await expect(page.getByRole("cell", { name: "Dune" })).toBeVisible();
});

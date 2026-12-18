import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

async function choose(page: Page, label: string, option: string) {
	await page.getByRole("combobox", { name: label }).first().click();
	await page.getByRole("option", { name: option, exact: true }).click();
}

test("an admin adds a child company, switches off a module, and switches into it", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	const name = `Branch ${Date.now().toString(36)}`;

	await page.goto("/desk/setup");
	await page.getByRole("link", { name: "Companies" }).click();
	await page.getByLabel("Company Name").fill(name);
	await choose(page, "Country", "Nigeria");
	await page.getByRole("button", { name: "Add Company" }).click();
	await expect(page.getByText(`${name} created.`)).toBeVisible();

	const section = page.locator("section", { hasText: name }).last();
	await section.getByRole("checkbox", { name: "Manufacturing" }).uncheck();
	await section.getByRole("button", { name: "Save Modules" }).click();
	await expect(page.getByText(`Modules saved for ${name}.`)).toBeVisible();

	// The account menu switches to the child; its desk has no Manufacturing module.
	await page.getByRole("button", { name: "Account" }).click();
	await page.getByRole("menuitem", { name: `Switch to ${name}` }).click();
	await expect(page).toHaveURL(/\/desk\/setup$/);
	await page.getByRole("button", { name: "Account" }).click();
	await expect(page.getByRole("menuitem", { name, exact: true })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("link", { name: "Manufacturing", exact: true })).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Stock", exact: true })).toBeVisible();
});

import { expect, test, type Locator, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

// Frappe UI selects and links are listboxes: open the combobox, then choose the option.
async function choose(page: Page, label: string, option: string, scope: Page | Locator = page) {
	await scope.getByRole("combobox", { name: label }).first().click();
	await page.getByRole("option", { name: option, exact: true }).click();
}

test("an admin sets a bell notification on new customers and opens it from the bell", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);

	await page.getByRole("button", { name: "Workflow" }).click();
	await page.getByRole("link", { name: "Notification", exact: true }).click();
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(/\/desk\/notification\/new$/);
	await page.getByLabel("Name", { exact: true }).fill("New customers");
	await choose(page, "Document Type", "Customer");
	await choose(page, "Send Alert On", "New");
	await choose(page, "Channel", "System Notification");
	await page.getByLabel("Subject").fill("New customer {{ doc.customerName }}");
	await page.getByRole("button", { name: "Add Row" }).click();
	await choose(page, "Role", "System Manager", page.getByRole("table", { name: "Recipients" }));
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(/\/desk\/notification\/[0-9a-f-]{36}$/);

	const name = `Acme ${Date.now().toString(36)}`;
	await page.goto("/desk/customer/new");
	await page.getByLabel("Customer Name").fill(name);
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(/\/desk\/customer\/[0-9a-f-]{36}$/);
	const customer = page.url();

	await page.goto("/desk/setup");
	await page.reload();
	await page.getByRole("button", { name: "Notifications, 1 unread" }).click();
	await page.getByText(`● New customer ${name}`).click();
	await expect(page).toHaveURL(customer);
	await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
});

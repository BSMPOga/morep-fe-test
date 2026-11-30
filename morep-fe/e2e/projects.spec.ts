import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

// Frappe UI selects are listboxes: open the combobox, then choose the option.
async function choose(page: Page, label: string, option: string, scope = page.locator("body")) {
	await scope.getByRole("combobox", { name: label }).first().click();
	await page.getByRole("option", { name: option, exact: true }).click();
}

// A new master: its fields filled in, saved.
async function createMaster(page: Page, path: string, fill: (page: Page) => Promise<void>) {
	await page.goto(path);
	await page
		.getByRole("button", { name: /^(Create|Add .+)$/ })
		.first()
		.click();
	await expect(page).toHaveURL(new RegExp(`${path}/new$`));
	await fill(page);
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`));
}

test("time logged on a project's timesheet shows in the project's costing", async ({ page, request }) => {
	await newAdmin(page, request);
	const today = new Date().toISOString().slice(0, 10);
	await createMaster(page, "/desk/employee", async (form) => {
		await form.getByLabel("First Name", { exact: true }).fill("Grace");
	});
	await createMaster(page, "/desk/activity-type", async (form) => {
		await form.getByLabel("Activity Type", { exact: true }).fill("Consulting");
		await form.getByLabel("Default Costing Rate", { exact: true }).fill("20");
		await form.getByLabel("Default Billing Rate", { exact: true }).fill("40");
	});
	await createMaster(page, "/desk/project", async (form) => {
		await form.getByLabel("Project Name", { exact: true }).fill("Website Build");
	});
	const project = page.url();
	await createMaster(page, "/desk/task", async (form) => {
		await form.getByLabel("Subject", { exact: true }).fill("Design the pages");
		await choose(form, "Project", "Website Build");
	});

	await page.getByRole("link", { name: "Projects", exact: true }).click();
	await page.getByRole("link", { name: "Timesheet", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/timesheet$/);
	await page.getByRole("button", { name: "Create", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/timesheet\/TS-\d{4}-00001$/);
	await choose(page, "Employee", "Grace");
	await page.getByRole("button", { name: "Add Row" }).first().click();
	const logs = page.getByRole("table", { name: "Time Sheets" });
	await choose(page, "Activity Type", "Consulting", logs);
	await logs.getByLabel("From Time").fill(`${today}T09:00`);
	await logs.getByLabel("To Time").fill(`${today}T11:00`);
	await choose(page, "Project", "Website Build", logs);
	await logs.getByLabel("Is Billable").check();
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	await expect(page.getByLabel("Total Billable Amount", { exact: true })).toHaveValue("80");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();
	await expect(page.getByRole("button", { name: "Create Sales Invoice" })).toBeVisible();

	await page.goto(project);
	await expect(page.getByLabel("Total Costing Amount (via Timesheet)", { exact: true })).toHaveValue("40");
	await expect(page.getByLabel("Total Billable Amount (via Timesheet)", { exact: true })).toHaveValue("80");
	await expect(page.getByLabel("Actual Time in Hours", { exact: true })).toHaveValue("2");
});

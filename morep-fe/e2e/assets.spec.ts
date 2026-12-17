import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

// Frappe UI selects are listboxes: open the combobox, then choose the option.
async function choose(page: Page, label: string, option: string | RegExp, scope = page.locator("body")) {
	await scope.getByRole("combobox", { name: label }).first().click();
	await page.getByRole("option", { name: option, exact: typeof option === "string" }).click();
}

async function saveMaster(page: Page, path: string) {
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`));
}

// Tree masters (locations) open as a tree, with an Add button instead of Create.
async function newMaster(page: Page, path: string, button = "Create") {
	await page.goto(path);
	await page.getByRole("button", { name: button }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/new$`));
}

test("an asset is registered, scrapped and restored, transferred to another location, then impaired", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	for (const name of ["Head Office", "Branch"]) {
		await newMaster(page, "/desk/location", "Add Location");
		await page.getByLabel("Location Name", { exact: true }).fill(name);
		await saveMaster(page, "/desk/location");
	}

	await newMaster(page, "/desk/asset-category");
	await page.getByLabel("Asset Category Name", { exact: true }).fill("Computers");
	await choose(page, "Fixed Asset Account", "Office Equipment");
	await choose(page, "Depreciation Method", "Straight Line");
	await page.getByLabel("Total Number of Depreciations", { exact: true }).fill("12");
	await page.getByLabel("Frequency of Depreciation (Months)", { exact: true }).fill("1");
	await saveMaster(page, "/desk/asset-category");

	await newMaster(page, "/desk/item");
	await page.getByLabel("Item Code", { exact: true }).fill("LAPTOP-1");
	await page.getByLabel("Maintain Stock", { exact: true }).uncheck();
	await page.getByLabel("Is Fixed Asset", { exact: true }).check();
	await choose(page, "Asset Category", "Computers");
	await saveMaster(page, "/desk/item");

	// The asset: depreciation comes from its category, twelve months. Available from today (mid-month), the first
	// month is pro-rated and the rest of it becomes a thirteenth row (unless today is the 1st).
	await page.getByRole("link", { name: "Assets", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/asset$/);
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(/\/desk\/asset\/ACC-ASS-\d{4}-00001$/);
	await choose(page, "Item", "LAPTOP-1");
	await choose(page, "Location", "Head Office");
	await page.getByLabel("Net Purchase Amount", { exact: true }).fill("12000");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	const schedule = page.getByRole("table", { name: "Depreciation Schedule" });
	await expect(schedule.locator("tbody tr")).toHaveCount(new Date().getUTCDate() === 1 ? 12 : 13);
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();

	await page.getByRole("button", { name: "Scrap Asset" }).click();
	await expect(page.getByLabel("Scrap Date")).toBeVisible();
	await page.getByRole("button", { name: "Scrap Asset" }).click();
	await expect(page.getByText("Scrapped", { exact: true }).first()).toBeVisible();
	await page.getByRole("button", { name: "Restore Asset" }).click();
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();
	await expect(page.getByRole("button", { name: "Scrap Asset" })).toBeVisible();

	// A transfer moves it to the branch.
	// The list already holds the asset's own receipt, so it offers Add rather than an empty-state Create.
	await page.getByRole("link", { name: "Asset Movement", exact: true }).click();
	await expect(page.getByRole("cell", { name: "Receipt" })).toBeVisible();
	await page.getByRole("button", { name: "Add Asset Movement" }).click();
	await expect(page).toHaveURL(/\/desk\/asset-movement\/ACC-ASM-\d{4}-00002$/);
	await page.getByRole("button", { name: "Add Row" }).click();
	const rows = page.getByRole("table", { name: "Assets" });
	await choose(page, "Asset", /^LAPTOP-1 \(ACC-ASS-\d{4}-00001\)$/, rows);
	await choose(page, "Target Location", "Branch", rows);
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();

	await page.getByRole("link", { name: "Asset", exact: true }).click();
	await expect(page.getByRole("cell", { name: "Branch" })).toBeVisible();

	// An impairment to 10,000 posts its Journal Entry on submit.
	await page.getByRole("link", { name: "Asset Value Adjustment", exact: true }).click();
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(/\/desk\/asset-value-adjustment\/ACC-AVA-\d{4}-00001$/);
	await choose(page, "Asset", /^LAPTOP-1 \(ACC-ASS-\d{4}-00001\)$/);
	await page.getByLabel("New Asset Value", { exact: true }).fill("10000");
	await choose(page, "Difference Account", "Depreciation");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();
	await expect(page.getByLabel("Journal Entry", { exact: true })).toHaveValue(/^Journal Entry-\d{4}-\d{5}$/);
});

import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

async function choose(page: Page, label: string, option: string) {
	await page.getByRole("combobox", { name: label, exact: true }).first().click();
	await page.getByRole("option", { name: option, exact: true }).click();
}

async function createMaster(page: Page, path: string, fill: (page: Page) => Promise<void>) {
	await page.goto(`${path}/new`);
	await fill(page);
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`));
}

test("a statement line is imported, a journal is made from it, and matching reconciles it", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	await createMaster(page, "/desk/account", async (p) => {
		await p.getByLabel("Account Name").fill("Main Bank");
		await choose(p, "Parent Account", "Bank Accounts");
		await choose(p, "Account Type", "Bank");
	});
	await createMaster(page, "/desk/bank", async (p) => {
		await p.getByLabel("Bank Name", { exact: true }).fill("First Bank");
	});
	await createMaster(page, "/desk/bank-account", async (p) => {
		await p.getByLabel("Account Name", { exact: true }).fill("Operating");
		await choose(p, "Bank", "First Bank");
		await choose(p, "Company Account", "Main Bank");
	});

	await page.goto("/desk/bank-statement-import");
	await expect(page.getByLabel("Bank Account")).toHaveValue(/[0-9a-f-]{36}/);
	const today = new Date().toISOString().slice(0, 10);
	const line = `/desk/bank-transaction/ACC-BTN-${today.slice(0, 4)}-00001`;
	await page
		.getByLabel("Statement", { exact: true })
		.fill(`Date,Description,Deposit\n${today},Cash sale,100`);
	await page.getByRole("button", { name: "Import" }).click();
	await expect(page.getByRole("status")).toContainText("Imported 1 transaction(s)");

	await page.goto(line);
	await expect(page.getByText("Unreconciled", { exact: true }).first()).toBeVisible();
	await page.getByRole("button", { name: "Create Journal Entry" }).click();
	await page.getByLabel("Contra Account").selectOption({ label: "Sales" });
	await page.getByRole("button", { name: "Create Journal Entry" }).click();
	await expect(page).toHaveURL(/\/desk\/journal-entry\/ACC-JV-\d{4}-00001$|\/desk\/journal-entry\/[^/]+$/);
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();
	const journal = decodeURIComponent(page.url().split("/").pop()!);

	await page.goto(line);
	await page.getByRole("button", { name: "Find Matches" }).click();
	await page.getByRole("button", { name: `Match ${journal} (100.00)` }).click();
	await expect(page.getByText("Reconciled", { exact: true }).first()).toBeVisible();
	await expect(page.getByRole("button", { name: `Unmatch ${journal}` })).toBeVisible();
});

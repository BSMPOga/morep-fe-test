import { expect, test, type Page } from "@playwright/test";
import { newAdmin, PASSWORD, signIn } from "./support/ui";
import { uniqueEmail, verifyEmail } from "./support/verify";

// Frappe UI selects and links are listboxes: open the combobox, then choose the option.
async function choose(page: Page, label: string, option: string) {
	await page.getByRole("combobox", { name: label }).first().click();
	await page.getByRole("option", { name: option, exact: true }).click();
}

test("an admin allows a user one warehouse, and the user sees only that warehouse", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);

	// A Stock User, invited by the admin.
	await page.goto("/desk/user");
	await page.getByRole("button", { name: "Add User" }).click();
	const invitee = uniqueEmail();
	await page.getByLabel("First Name").fill("Grace");
	await page.getByLabel("Last Name").fill("Hopper");
	await page.getByLabel("Email").fill(invitee);
	await page.getByLabel(/Temporary password/).fill(PASSWORD);
	await page.getByRole("checkbox", { name: "Stock User" }).check();
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Invitation sent");
	await verifyEmail(request, invitee);

	// Setup > Access > User Permission.
	await page.getByRole("button", { name: "Access" }).click();
	await page.getByRole("link", { name: "User Permission", exact: true }).click();
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(/\/desk\/user-permission\/new$/);
	await choose(page, "User", "Grace Hopper");
	await choose(page, "Allow", "Warehouse");
	await choose(page, "For Value", "Stores");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(/\/desk\/user-permission\/[0-9a-f-]{36}$/);

	// The user signs in and sees only Stores.
	await page.evaluate(() => localStorage.clear());
	await signIn(page, invitee);
	await expect(page).toHaveURL(/\/desk\/setup$/);
	await page.goto("/desk/warehouse");
	// The tree starts from Stores, the top-most warehouse the user may see.
	const tree = page.getByRole("tree", { name: "Warehouse" });
	await expect(tree.getByRole("treeitem", { name: "Stores" })).toBeVisible();
	await expect(tree.getByRole("treeitem")).toHaveCount(1);
});

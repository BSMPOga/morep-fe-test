import { expect, test } from "@playwright/test";
import { newAdmin, PASSWORD, signIn } from "./support/ui";
import { uniqueEmail, verifyEmail } from "./support/verify";

test("an admin invites a user from the User list", async ({ page, request }) => {
	await newAdmin(page, request);
	await page.getByRole("link", { name: "Users" }).click();
	await expect(page.getByRole("heading", { name: "User", exact: true })).toBeVisible();

	await page.getByRole("button", { name: "Add User" }).click();
	await expect(page.getByText("Not Saved")).toBeVisible();
	const invitee = uniqueEmail();
	await page.getByLabel("First Name").fill("Grace");
	await page.getByLabel("Last Name").fill("Hopper");
	await page.getByLabel("Email").fill(invitee);
	await page.getByLabel(/Temporary password/).fill(PASSWORD);
	await page.getByRole("checkbox", { name: "Sales User" }).check();
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Invitation sent");
	await expect(page.getByText("Awaiting verification")).toBeVisible();

	// Editing the name saves without an error, and the list shows it.
	await page.getByLabel("First Name").fill("Amazing");
	await page.getByLabel("Last Name").fill("Grace");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");

	await page.getByRole("link", { name: "User", exact: true }).click();
	await expect(page.getByRole("cell", { name: invitee })).toBeVisible();
	await expect(page.getByRole("cell", { name: "Amazing Grace" })).toBeVisible();
});

test("an admin creates a role with its permissions", async ({ page, request }) => {
	await newAdmin(page, request);
	await page.getByRole("button", { name: "Access" }).click();
	await page.getByRole("link", { name: "Role", exact: true }).click();
	await page.getByRole("button", { name: "Add Role" }).click();

	await page.getByLabel("Role name").fill("Cashier");
	await page.getByRole("checkbox", { name: "Accounts read" }).check();
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Role created");
	await expect(page.getByRole("checkbox", { name: "Accounts read" })).toBeChecked();

	await page.getByRole("link", { name: "Role", exact: true }).first().click();
	await expect(page.getByRole("cell", { name: "Cashier", exact: true })).toBeVisible();
});

test("an invited user must verify, and without core read sees no setup links", async ({
	page,
	request,
	browser,
}) => {
	await newAdmin(page, request);
	await page.goto("/desk/user/new");
	const invitee = uniqueEmail();
	await page.getByLabel("First Name").fill("Grace");
	await page.getByLabel("Last Name").fill("Hopper");
	await page.getByLabel("Email").fill(invitee);
	await page.getByLabel(/Temporary password/).fill(PASSWORD);
	await page.getByRole("checkbox", { name: "Sales User" }).check();
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Invitation sent");

	await verifyEmail(request, invitee);
	const inviteePage = await (await browser.newContext()).newPage();
	await signIn(inviteePage, invitee);
	await expect(inviteePage).toHaveURL(/\/desk\/setup$/);
	await expect(inviteePage.getByRole("link", { name: "Users" })).toHaveCount(0);
	await expect(inviteePage.getByRole("button", { name: "Access" })).toHaveCount(0);
});

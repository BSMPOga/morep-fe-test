import { expect, test } from "@playwright/test";
import { newAdmin, PASSWORD, registerCompany, signIn } from "./support/ui";
import { uniqueEmail } from "./support/verify";

test("register a company, then sign-in is refused until the email is verified", async ({ page }) => {
	const email = uniqueEmail();
	await registerCompany(page, email);
	await signIn(page, email);
	await expect(page.getByRole("alert")).toContainText("Verify your email");
});

test("a verified admin lands on the setup home, stays signed in on reload, and signs out", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
	await expect(page.getByText(/steps done/)).toBeVisible();

	// The session lives in localStorage, so a reload keeps the user signed in.
	await page.reload();
	await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
	const stored = await page.evaluate(() => localStorage.getItem("morep.session"));
	expect(JSON.parse(stored as string)).toEqual({
		accessToken: expect.any(String),
		refreshToken: expect.any(String),
	});

	await page.getByRole("button", { name: "Account" }).click();
	await page.getByRole("menuitem", { name: "Sign out" }).click();
	await expect(page).toHaveURL(/\/login$/);
	expect(await page.evaluate(() => localStorage.getItem("morep.session"))).toBeNull();
});

test("a wrong password is refused with a clear message", async ({ page }) => {
	await page.goto("/login");
	await page.getByLabel("Email").fill("nobody@acme.test");
	await page.getByLabel("Password").fill(PASSWORD + "x");
	await page.locator("form").getByRole("button", { name: "Sign in" }).click();
	await expect(page.getByRole("alert")).toContainText("incorrect");
});

test("the desk sends a signed-out visitor to sign in", async ({ page }) => {
	await page.goto("/desk/user");
	await expect(page).toHaveURL(/\/login\?next=/);
});

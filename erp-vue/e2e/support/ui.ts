import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { uniqueEmail, verifyEmail } from "./verify";

export const PASSWORD = "secret-pass-1";

// The country is a listbox (Frappe UI select): open it, then choose the option.
export async function pickCountry(page: Page, name: string): Promise<void> {
	await page.getByRole("combobox", { name: "Country" }).click();
	await page.getByRole("option", { name, exact: true }).click();
}

export async function registerCompany(page: Page, email: string): Promise<void> {
	await page.goto("/register");
	await page.getByLabel("First name").fill("Ada");
	await page.getByLabel("Last name").fill("Lovelace");
	await page.getByLabel("Company name").fill(`E2E Co ${email.slice(4, 12)}`);
	await pickCountry(page, "Nigeria");
	await expect(page.getByLabel("Currency (ISO code)")).toHaveValue("NGN");
	await page.getByLabel("Admin email").fill(email);
	await page.getByLabel(/Password/).fill(PASSWORD);
	await page.locator("form").getByRole("button", { name: "Register" }).click();
	await expect(page.getByRole("status")).toContainText("Check your email");
}

export async function signIn(page: Page, email: string): Promise<void> {
	await page.goto("/login");
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.locator("form").getByRole("button", { name: "Sign in" }).click();
}

// A new company with its admin verified and signed in, on the setup home.
export async function newAdmin(page: Page, request: APIRequestContext): Promise<string> {
	const email = uniqueEmail();
	await registerCompany(page, email);
	await verifyEmail(request, email);
	await signIn(page, email);
	await expect(page).toHaveURL(/\/desk\/setup$/);
	return email;
}

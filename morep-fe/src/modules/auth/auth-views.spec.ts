import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/vue";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import LoginView from "./LoginView.vue";
import RegisterView from "./RegisterView.vue";

const fetchMock = vi.fn();

function respond(status: number, body: unknown = {}) {
	return Promise.resolve(
		new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
	);
}

// The country is a listbox in the Frappe UI select: open it, then choose the option.
async function pickCountry(name: string) {
	await fireEvent.keyDown(screen.getByRole("combobox", { name: "Country" }), { key: "ArrowDown" });
	const option = await screen.findByRole("option", { name });
	await fireEvent.keyDown(option, { key: "Enter" });
	await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
}

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it("register: picking a country prefills its currency code", async () => {
	render(RegisterView);
	await pickCountry("Nigeria");
	expect((screen.getByLabelText("Currency (ISO code)") as HTMLInputElement).value).toBe("NGN");
	await pickCountry("United Kingdom of Great Britain and Northern Ireland");
	expect((screen.getByLabelText("Currency (ISO code)") as HTMLInputElement).value).toBe("GBP");
});

it("register: the country list has one entry per code and includes Nigeria", async () => {
	render(RegisterView);
	await fireEvent.keyDown(screen.getByRole("combobox", { name: "Country" }), { key: "ArrowDown" });
	const labels = (await screen.findAllByRole("option")).map((o) => o.textContent?.trim());
	expect(new Set(labels).size).toBe(labels.length);
	expect(labels).toContain("Nigeria");
});

it("register: refuses a short password without calling the API", async () => {
	render(RegisterView);
	await fireEvent.update(screen.getByLabelText("First name"), "Ada");
	await fireEvent.update(screen.getByLabelText("Last name"), "Lovelace");
	await fireEvent.update(screen.getByLabelText("Company name"), "Acme");
	await pickCountry("Nigeria");
	await fireEvent.update(screen.getByLabelText("Admin email"), "admin@acme.test");
	await fireEvent.update(screen.getByLabelText(/Password/), "short");
	await fireEvent.click(screen.getByRole("button", { name: "Register" }));

	expect(await screen.findByRole("alert")).toBeTruthy();
	expect(fetchMock).not.toHaveBeenCalled();
});

it("register: sends normalised codes and shows the verify-email message", async () => {
	fetchMock.mockReturnValue(respond(201, { companyId: "c1" }));
	render(RegisterView);
	await fireEvent.update(screen.getByLabelText("First name"), "Ada");
	await fireEvent.update(screen.getByLabelText("Last name"), "Lovelace");
	await fireEvent.update(screen.getByLabelText("Company name"), "Acme");
	await pickCountry("Nigeria");
	await fireEvent.update(screen.getByLabelText("Admin email"), "Admin@Acme.test");
	await fireEvent.update(screen.getByLabelText(/Password/), "secret-pass-1");
	await fireEvent.click(screen.getByRole("button", { name: "Register" }));

	expect(await screen.findByRole("status")).toBeTruthy();
	const [url, init] = fetchMock.mock.calls[0];
	expect(url).toBe(`${import.meta.env.VITE_API_BASE_URL}/auth/register`);
	expect(JSON.parse(init.body)).toEqual({
		firstName: "Ada",
		lastName: "Lovelace",
		companyName: "Acme",
		country: "NG",
		currency: "NGN",
		email: "admin@acme.test",
		password: "secret-pass-1",
	});
});

it("login: a 403 tells the user to verify their email", async () => {
	fetchMock.mockReturnValue(respond(403, { message: "Email is not verified" }));
	render(LoginView);
	await fireEvent.update(screen.getByLabelText("Email"), "admin@acme.test");
	await fireEvent.update(screen.getByLabelText("Password"), "secret-pass-1");
	await fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

	await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Verify your email"));
});

it("login: a 401 says the email or password is wrong", async () => {
	fetchMock.mockReturnValue(respond(401, { message: "Invalid email or password" }));
	render(LoginView);
	await fireEvent.update(screen.getByLabelText("Email"), "admin@acme.test");
	await fireEvent.update(screen.getByLabelText("Password"), "wrong-password");
	await fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

	await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("incorrect"));
});

import { cleanup, render, screen, waitFor } from "@testing-library/vue";
import { afterEach, expect, it, vi } from "vitest";
import VerifyEmailView from "./VerifyEmailView.vue";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it("verifies the token from the email link and says so", async () => {
	const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
	vi.stubGlobal("fetch", fetchMock);
	render(VerifyEmailView, { props: { token: "abc" } });

	await waitFor(() => expect(screen.getByRole("status").textContent).toContain("verified"));
	const [url, init] = fetchMock.mock.calls[0];
	expect(url).toBe(`${import.meta.env.VITE_API_BASE_URL}/auth/verify-email`);
	expect(JSON.parse(init.body)).toEqual({ token: "abc" });
});

it("says the link is invalid when the API rejects the token", async () => {
	vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
	render(VerifyEmailView, { props: { token: "bad" } });

	await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("invalid or has expired"));
});

it("passes the token from the email link's query string to the page", async () => {
	const { router } = await import("../../router");
	const route = router.resolve("/verify-email?token=abc");
	const props = route.matched.at(-1)!.props.default as (r: typeof route) => Record<string, unknown>;
	expect(props(route)).toEqual({ token: "abc" });
});

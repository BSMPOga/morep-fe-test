import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/vue";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearSession, setSession } from "../../session";
import AppLinkField from "./AppLinkField.vue";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const json = (body: unknown) =>
	new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

// 120 accounts; every third is a group. The server matches by name and pages by offset and limit.
const accounts = Array.from({ length: 120 }, (_, i) => ({
	id: ID(i + 1),
	name: `Account ${String(i + 1).padStart(3, "0")}`,
	isGroup: i % 3 !== 0,
}));
function server(url: string) {
	const params = new URL(url).searchParams;
	const ids = params.get("ids")?.split(",");
	const q = (params.get("q") ?? "").toLowerCase();
	const offset = Number(params.get("offset"));
	const limit = Number(params.get("limit"));
	if (ids) return json(accounts.filter((row) => ids.includes(row.id)));
	if (q === "cash") return json([{ id: ID(999), name: "Cash" }]);
	const rows = accounts.filter((row) => row.name.toLowerCase().includes(q));
	return json(rows.slice(offset, offset + limit));
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
	// jsdom has no layout; the popup scrolls the active option into view.
	Element.prototype.scrollIntoView = () => {};
	setSession({ accessToken: "tok", refreshToken: "ref" });
	fetchMock = vi.fn(async (url: string) => server(String(url)));
	vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	clearSession();
});

const urls = () => fetchMock.mock.calls.map(([url]) => new URL(String(url)).search);

it("shows the saved row's name, read by id", async () => {
	render(AppLinkField, { props: { doctype: "Account", label: "Account", modelValue: ID(4) } });
	await waitFor(() => expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe("Account 004"));
	expect(urls()).toEqual([`?ids=${ID(4)}&offset=0&limit=1`]);
});

it("searches on the server, applies the field's rule, and reads more pages when the rule hides most rows", async () => {
	const leaf = (option: { isGroup?: boolean }) => !option.isGroup;
	const { emitted } = render(AppLinkField, { props: { doctype: "Account", label: "Account", pick: leaf } });
	await fireEvent.click(screen.getByRole("combobox"));
	// 40 of 120 rows are leaves: 20 need two pages of 50, which hold 34, plus the Load more row.
	await waitFor(() => expect(screen.getAllByRole("option").length).toBe(35));
	expect(urls()).toEqual(["?offset=0&limit=50", "?offset=50&limit=50"]);
	expect(screen.queryByRole("option", { name: "Account 002" })).toBeNull();
	expect(screen.getByRole("option", { name: "Load more" })).toBeTruthy();

	await fireEvent.click(screen.getByRole("option", { name: "Account 004" }));
	expect(emitted("update:modelValue")?.at(-1)).toEqual([ID(4)]);
});

it("types to search, after a pause", async () => {
	render(AppLinkField, { props: { doctype: "Account", label: "Account" } });
	const box = screen.getByRole("combobox");
	await fireEvent.click(box);
	await fireEvent.update(box, "Account 11");
	await waitFor(() =>
		expect(screen.getAllByRole("option").map((option) => option.textContent?.trim())).toEqual(
			Array.from({ length: 10 }, (_, i) => `Account 11${i}`),
		),
	);
	expect(urls().at(-1)).toBe("?q=Account+11&offset=0&limit=50");
});

it("turns a name default into that row's id", async () => {
	const { emitted } = render(AppLinkField, {
		props: { doctype: "Account", label: "Account", modelValue: "Cash" },
	});
	await waitFor(() => expect(emitted("update:modelValue")?.at(-1)).toEqual([ID(999)]));
});

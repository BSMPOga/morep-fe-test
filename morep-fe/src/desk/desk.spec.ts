import { cleanup, fireEvent, render, screen } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import ListView from "./ListView.vue";
import TreeView from "./TreeView.vue";
import { moduleForPath } from "./registry";
import { timeAgo } from "./timeAgo";

afterEach(cleanup);

const rows = Array.from({ length: 25 }, (_, i) => ({
	id: `r${i}`,
	email: `user${i}@acme.test`,
	status: i % 2 ? "Active" : "Awaiting verification",
	createdAt: new Date(2026, 0, 1 + i).toISOString(),
}));

const props = (overrides: Record<string, unknown> = {}) => ({
	title: "User",
	doctypeLabel: "User",
	columns: [
		{ key: "email", label: "Email" },
		{ key: "status", label: "Status" },
	],
	rows,
	rowKey: "id",
	filters: [{ key: "email", label: "Email" }],
	canCreate: true,
	emptyIcon: "lucide-users",
	emptyDescription: "People who can sign in.",
	...overrides,
});

describe("ListView", () => {
	it("shows the first page, newest first, with a count and Load More", async () => {
		render(ListView, { props: props() });
		const cells = screen.getAllByRole("cell").filter((cell) => cell.textContent?.includes("@"));
		expect(cells[0].textContent).toContain("user24@acme.test");
		expect(screen.getByText("20 of 25")).toBeTruthy();

		await fireEvent.click(screen.getByRole("button", { name: "Load More" }));
		expect(screen.getByText("25 of 25")).toBeTruthy();
	});

	it("filters by text and says so when nothing matches", async () => {
		render(ListView, { props: props() });
		await fireEvent.update(screen.getByLabelText("Email"), "user3@");
		expect(screen.getByText("1 of 1")).toBeTruthy();

		await fireEvent.update(screen.getByLabelText("Email"), "nobody");
		expect(screen.getByText("No User matches the filters")).toBeTruthy();
	});

	it("shows the empty state with Create when there are no rows", async () => {
		const { emitted } = render(ListView, { props: props({ rows: [] }) });
		expect(screen.getByText("No User created")).toBeTruthy();
		await fireEvent.click(screen.getByRole("button", { name: "Create" }));
		expect(emitted("create")).toHaveLength(1);
	});

	it("hides Add and Create without permission", () => {
		render(ListView, { props: props({ rows: [], canCreate: false }) });
		expect(screen.queryByRole("button", { name: "Add User" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Create" })).toBeNull();
	});

	it("page size changes how many rows show", async () => {
		render(ListView, { props: props() });
		await fireEvent.click(screen.getByRole("button", { name: "100" }));
		expect(screen.getByText("25 of 25")).toBeTruthy();
	});

	it("with a total, leaves filtering, order and paging to the server", async () => {
		vi.useFakeTimers();
		try {
			const page = rows.slice(0, 20);
			const { emitted } = render(ListView, { props: props({ rows: page, total: 3000 }) });
			await vi.runAllTimersAsync();
			expect(emitted("query")).toEqual([[{ filters: {}, newestFirst: true, pageSize: 20 }]]);
			// The rows show as given: no local sort, and the count is the server's.
			const cells = screen.getAllByRole("cell").filter((cell) => cell.textContent?.includes("@"));
			expect(cells[0].textContent).toContain("user0@acme.test");
			expect(screen.getByText("20 of 3000")).toBeTruthy();

			await fireEvent.click(screen.getByRole("button", { name: "Load More" }));
			expect(emitted("more")).toHaveLength(1);

			// Typing waits, then sends one query; the rows given are not filtered here.
			await fireEvent.update(screen.getByLabelText("Email"), "u");
			await fireEvent.update(screen.getByLabelText("Email"), "user3@");
			expect(emitted("query")).toHaveLength(1);
			await vi.advanceTimersByTimeAsync(300);
			expect(emitted("query")).toHaveLength(2);
			expect(emitted("query")[1]).toEqual([
				{ filters: { email: "user3@" }, newestFirst: true, pageSize: 20 },
			]);
			expect(screen.getByText("20 of 3000")).toBeTruthy();

			await fireEvent.click(screen.getByRole("button", { name: "Newest first" }));
			await vi.runAllTimersAsync();
			expect(emitted("query")[2]).toEqual([
				{ filters: { email: "user3@" }, newestFirst: false, pageSize: 20 },
			]);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("TreeView", () => {
	it("reads the roots, opens them, and reads a group's children when it opens", async () => {
		const levels: Record<string, { id: string; name: string; isGroup?: boolean }[]> = {
			root: [{ id: "a", name: "Assets", isGroup: true }],
			a: [
				{ id: "c", name: "Current Assets", isGroup: true },
				{ id: "f", name: "Fixed Assets" },
			],
			c: [{ id: "h", name: "Cash In Hand" }],
		};
		const load = vi.fn(async (parent: string) => ({
			rows: levels[parent] ?? [],
			total: levels[parent]?.length ?? 0,
		}));
		render(TreeView, { props: { load, label: "Chart of Accounts" } });
		expect(await screen.findByRole("button", { name: "Current Assets" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Cash In Hand" })).toBeNull();
		expect(load.mock.calls.map(([parent]) => parent)).toEqual(["root", "a"]);

		await fireEvent.click(screen.getByRole("button", { name: "Expand Current Assets" }));
		expect(await screen.findByRole("button", { name: "Cash In Hand" })).toBeTruthy();
		await fireEvent.click(screen.getByRole("button", { name: "Collapse Current Assets" }));
		await fireEvent.click(screen.getByRole("button", { name: "Expand Current Assets" }));
		// A level is read once.
		expect(load.mock.calls.map(([parent]) => parent)).toEqual(["root", "a", "c"]);
	});
});

describe("desk helpers", () => {
	it("finds the module that owns a path", () => {
		expect(moduleForPath("/desk/role/abc").key).toBe("setup");
		expect(moduleForPath("/desk/journal-entry/JE-1").key).toBe("accounts");
		expect(moduleForPath("/desk/stock-entry").key).toBe("stock");
		expect(moduleForPath("/desk/unknown").key).toBe("setup");
	});

	it("formats relative time like the desk list", () => {
		const now = new Date("2026-11-09T12:00:00Z");
		expect(timeAgo("2026-11-09T11:59:30Z", now)).toBe("now");
		expect(timeAgo("2026-11-09T11:55:00Z", now)).toBe("5 m");
		expect(timeAgo("2026-11-05T12:00:00Z", now)).toBe("4 d");
		expect(timeAgo("2025-11-01T12:00:00Z", now)).toBe("1 y");
	});
});

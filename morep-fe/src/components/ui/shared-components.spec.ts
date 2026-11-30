import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/vue";
import { afterEach, expect, it, vi } from "vitest";
import AppDataTable from "./AppDataTable.vue";
import PermissionMatrix from "./PermissionMatrix.vue";
import PrintPreview from "./PrintPreview.vue";
import { session, setSession, clearSession } from "../../session";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	clearSession();
	localStorage.clear();
});

it("the matrix ticks a box and emits the grant set", async () => {
	const { emitted } = render(PermissionMatrix, { props: { modelValue: [] } });
	await fireEvent.click(screen.getByRole("checkbox", { name: "Accounts read" }));

	const updates = emitted("update:modelValue") as unknown as { resource: string; actions: string[] }[][][];
	expect(updates[0][0]).toEqual([{ resource: "accounts", actions: ["read"] }]);
});

it("the matrix shows what is already granted", () => {
	render(PermissionMatrix, {
		props: { modelValue: [{ resource: "stock", actions: ["read", "write"] }] },
	});
	expect((screen.getByRole("checkbox", { name: "Stock write" }) as HTMLInputElement).checked).toBe(true);
	expect((screen.getByRole("checkbox", { name: "Stock delete" }) as HTMLInputElement).checked).toBe(false);
});

it("the table filters rows by the search text", async () => {
	render(AppDataTable, {
		props: {
			columns: [{ key: "email", label: "Email" }],
			rows: [{ email: "ann@acme.test" }, { email: "bob@acme.test" }],
			searchable: true,
		},
	});
	await fireEvent.update(screen.getByLabelText("Search"), "bob");
	expect(screen.queryByText("ann@acme.test")).toBeNull();
	expect(screen.getByText("bob@acme.test")).toBeTruthy();
});

it("the table says so when nothing matches", async () => {
	render(AppDataTable, {
		props: { columns: [{ key: "name", label: "Name" }], rows: [], emptyText: "No roles yet." },
	});
	expect(screen.getByText("No roles yet.")).toBeTruthy();
});

it("print preview loads the PDF with the user's token and shows it", async () => {
	setSession({ accessToken: "tok", refreshToken: "ref" });
	const fetchMock = vi
		.fn()
		.mockResolvedValue(new Response(new Blob(["%PDF-1.4"], { type: "application/pdf" }), { status: 200 }));
	vi.stubGlobal("fetch", fetchMock);
	vi.stubGlobal(
		"URL",
		Object.assign(URL, { createObjectURL: vi.fn(() => "blob:pdf"), revokeObjectURL: vi.fn() }),
	);

	render(PrintPreview, { props: { doctype: "Journal Entry", name: "JE-2026-00001" } });
	await fireEvent.click(screen.getByRole("button", { name: "Print preview" }));

	await waitFor(() => expect(document.querySelector("iframe")?.getAttribute("src")).toBe("blob:pdf"));
	const [url, init] = fetchMock.mock.calls[0];
	expect(url).toBe(`${import.meta.env.VITE_API_BASE_URL}/documents/Journal%20Entry/JE-2026-00001/pdf`);
	expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
	expect(session.value?.accessToken).toBe("tok");
});

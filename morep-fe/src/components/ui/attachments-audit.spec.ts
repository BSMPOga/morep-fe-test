import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/vue";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { grants } from "../../modules/access/access";
import { setSession, clearSession } from "../../session";
import AppAttachments from "./AppAttachments.vue";
import AppAuditLog from "./AppAuditLog.vue";

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
	setSession({ accessToken: "tok", refreshToken: "ref" });
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	clearSession();
	grants.value = [];
});

it("attachments: lists the document's files and hides remove without core delete", async () => {
	grants.value = [{ resource: "core", actions: ["read"] }];
	const fetchMock = vi.fn().mockResolvedValue(
		json([
			{
				id: "f1",
				filename: "invoice.pdf",
				mimeType: "application/pdf",
				size: 2048,
				doctype: "Journal Entry",
				docName: "JE-1",
				createdAt: "2026-11-06T10:00:00Z",
			},
		]),
	);
	vi.stubGlobal("fetch", fetchMock);

	render(AppAttachments, { props: { doctype: "Journal Entry", docName: "JE-1" } });

	await waitFor(() => expect(screen.getByText("invoice.pdf")).toBeTruthy());
	expect(screen.getByText("2.0 KB")).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Remove invoice.pdf" })).toBeNull();
	expect(String(fetchMock.mock.calls[0][0])).toContain("/files?doctype=Journal%20Entry&docName=JE-1");
});

it("attachments: uploading posts the file with the document it belongs to", async () => {
	const fetchMock = vi
		.fn()
		.mockResolvedValueOnce(json({ id: "f2" }, 201))
		.mockResolvedValueOnce(json([]));
	vi.stubGlobal("fetch", fetchMock);

	render(AppAttachments, { props: { doctype: "Stock Entry", docName: "SE-1" } });
	await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

	const file = new File(["%PDF"], "delivery.pdf", { type: "application/pdf" });
	const input = screen.getByLabelText("Attach file") as HTMLInputElement;
	Object.defineProperty(input, "files", { value: [file] });
	await fireEvent.change(input);

	await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
	const [url, init] = fetchMock.mock.calls[1];
	expect(String(url)).toBe(`${import.meta.env.VITE_API_BASE_URL}/files`);
	const form = init.body as FormData;
	expect(form.get("doctype")).toBe("Stock Entry");
	expect(form.get("docName")).toBe("SE-1");
	expect((form.get("file") as File).name).toBe("delivery.pdf");
});

it("audit: shows each change with its action, time and who made it", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn().mockResolvedValue(
			json([
				{
					id: "a1",
					action: "create",
					actorId: "11111111-2222-3333-4444-555555555555",
					actorName: "Ada Lovelace",
					changes: null,
					createdAt: "2026-11-06T10:00:00Z",
				},
				{
					id: "a2",
					action: "submit",
					actorId: null,
					actorName: null,
					changes: null,
					createdAt: "2026-11-06T10:05:00Z",
				},
			]),
		),
	);

	render(AppAuditLog, { props: { doctype: "Journal Entry", docName: "JE-1" } });

	await waitFor(() => expect(screen.getByText("create")).toBeTruthy());
	expect(screen.getByText("submit")).toBeTruthy();
	// Who acted, by name; no actor means the system.
	expect(screen.getByText("Ada Lovelace")).toBeTruthy();
	expect(screen.getByText("System")).toBeTruthy();
});

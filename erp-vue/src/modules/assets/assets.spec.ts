import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moduleForPath } from "../../desk/registry";
import { clearSession, setSession } from "../../session";
import { grants } from "../access/access";
import { statusTheme } from "../buying/buying";
import type { DocumentRow } from "../documents/documents.api";
import { masterFor, toBody } from "../masters/definitions";
import { clearMasterOptions, masterOptions } from "../masters/masters.api";
import { TRANSACTION_FORMS } from "../transactions/forms";
import AssetActions from "./AssetActions.vue";

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
	setSession({ accessToken: "tok", refreshToken: "ref" });
	clearMasterOptions();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	clearSession();
	grants.value = [];
});

describe("asset forms", () => {
	it("give each asset doctype a form; the depreciation schedule is read-only", () => {
		for (const doctype of [
			"Asset",
			"Asset Movement",
			"Asset Repair",
			"Asset Maintenance Log",
			"Asset Value Adjustment",
		]) {
			expect(TRANSACTION_FORMS[doctype]).toBeDefined();
		}
		const schedule = TRANSACTION_FORMS.Asset.tables.find((table) => table.key === "schedules");
		expect(schedule?.readOnly).toBe(true);
		expect(TRANSACTION_FORMS["Asset Movement"].tables[0].readOnly).toBeUndefined();
		expect(TRANSACTION_FORMS.Asset.defaults()).toMatchObject({ calculateDepreciation: true, schedules: [] });
		const adjustment = TRANSACTION_FORMS["Asset Value Adjustment"].header;
		const readOnly = adjustment.filter((field) => field.readOnly).map((field) => field.key);
		expect(readOnly).toEqual(["currentAssetValue", "differenceAmount", "journalEntry"]);
	});

	it("keep a maintenance task's id when the plan is saved, so its logs stay linked", () => {
		const plan = masterFor("Asset Maintenance")!;
		const body = toBody(
			plan.fields,
			{
				assetId: "a1",
				assetMaintenanceTeamId: "t1",
				tasks: [
					{ id: "task-1", maintenanceTask: "Clean", periodicity: "Monthly", startDate: "2026-01-01" },
					{ maintenanceTask: "Calibrate", periodicity: "Yearly", startDate: "2026-01-01" },
				],
			},
			false,
		);
		expect(body).not.toHaveProperty("assetId");
		expect((body.tasks as Record<string, unknown>[]).map((task) => task.id)).toEqual(["task-1", undefined]);
	});

	it("colour asset statuses as ERPNext's list indicators", () => {
		expect(statusTheme("Partially Depreciated")).toBe("blue");
		expect(statusTheme("Fully Depreciated")).toBe("green");
		expect(statusTheme("Scrapped")).toBe("red");
		expect(statusTheme("In Maintenance")).toBe("amber");
	});

	it("put asset pages under the Assets module", () => {
		expect(moduleForPath("/desk/asset-movement/ACC-ASM-2026-00001").key).toBe("assets");
		expect(moduleForPath("/desk/asset-maintenance-log").key).toBe("assets");
		expect(moduleForPath("/desk/asset-value-adjustment/ACC-AVA-2026-00001").key).toBe("assets");
	});
});

describe("link options that are not masters", () => {
	it("read assets, users, roles and purchase invoices from their own routes; documents are never cached", async () => {
		const fetchMock = vi.fn(async (url: string) =>
			String(url).includes("Purchase%20Invoice")
				? json([
						{ id: "p1", name: "ACC-PINV-1", docstatus: 1 },
						{ id: "p2", name: "ACC-PINV-2", docstatus: 0 },
					])
				: json([{ id: "x", name: "X" }]),
		);
		vi.stubGlobal("fetch", fetchMock);

		expect(await masterOptions("Purchase Invoice")).toEqual([
			{ id: "p1", name: "ACC-PINV-1", docstatus: 1, disabled: false },
			{ id: "p2", name: "ACC-PINV-2", docstatus: 0, disabled: true },
		]);
		await masterOptions("Asset");
		await masterOptions("Asset");
		await masterOptions("User");
		await masterOptions("User");
		await masterOptions("Role");
		const urls = fetchMock.mock.calls.map(([url]) => String(url));
		expect(urls.filter((url) => url.endsWith("/assets/options"))).toHaveLength(2);
		expect(urls.filter((url) => url.endsWith("/users/options"))).toHaveLength(1);
		expect(urls.some((url) => url.endsWith("/roles/options"))).toBe(true);
	});
});

describe("asset actions", () => {
	const asset = (status: string, docstatus = 1): DocumentRow => ({
		id: "a1",
		doctype: "Asset",
		name: "ACC-ASS-2026-00001",
		docstatus,
		amendedFrom: null,
		createdAt: "2026-01-01T00:00:00Z",
		payload: { status, calculateDepreciation: true },
	});

	it("offer depreciation and scrapping on a live asset, and restoring a scrapped one", async () => {
		grants.value = [{ resource: "assets", actions: ["read", "submit"] }];
		const live = render(AssetActions, { props: { doc: asset("Partially Depreciated"), dirty: false } });
		expect(screen.getByRole("button", { name: "Post Depreciation" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Restore Asset" })).toBeNull();
		live.unmount();

		render(AssetActions, { props: { doc: asset("Scrapped"), dirty: false } });
		expect(screen.getByRole("button", { name: "Restore Asset" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Scrap Asset" })).toBeNull();
	});

	it("hide them without the submit permission", () => {
		grants.value = [{ resource: "assets", actions: ["read"] }];
		render(AssetActions, { props: { doc: asset("Submitted"), dirty: false } });
		expect(screen.queryByRole("button")).toBeNull();
	});

	it("scrap on the date picked, and pass the asset back", async () => {
		grants.value = [{ resource: "assets", actions: ["read", "submit"] }];
		const scrapped = { ...asset("Scrapped"), payload: { status: "Scrapped" } };
		const fetchMock = vi.fn().mockResolvedValue(json(scrapped));
		vi.stubGlobal("fetch", fetchMock);
		const view = render(AssetActions, { props: { doc: asset("Submitted"), dirty: false } });

		await fireEvent.click(screen.getByRole("button", { name: "Scrap Asset" }));
		await fireEvent.update(screen.getByLabelText("Scrap Date"), "2026-03-15");
		await fireEvent.click(screen.getByRole("button", { name: "Scrap Asset" }));

		await waitFor(() => expect(view.emitted("changed")).toBeTruthy());
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toContain("/documents/Asset/ACC-ASS-2026-00001/scrap");
		expect(JSON.parse(String(init.body))).toEqual({ date: "2026-03-15" });
	});
});

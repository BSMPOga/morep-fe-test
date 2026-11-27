import { cleanup, render, screen } from "@testing-library/vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moduleForPath } from "../../desk/registry";
import { clearSession, setSession } from "../../session";
import { grants } from "../access/access";
import type { DocumentRow } from "../documents/documents.api";
import { masterFor } from "../masters/definitions";
import { clearMasterOptions } from "../masters/masters.api";
import { TRANSACTION_FORMS } from "../transactions/forms";
import ProjectActions from "./ProjectActions.vue";

vi.mock("vue-router", () => ({ useRouter: () => ({ push: vi.fn() }) }));

beforeEach(() => {
	setSession({ accessToken: "tok", refreshToken: "ref" });
	clearMasterOptions();
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } })),
	);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	clearSession();
	grants.value = [];
});

describe("projects forms", () => {
	it("show a project's costing read-only, and log time with date and time fields", () => {
		const project = masterFor("Project")!;
		const costing = project.fields.filter((field) => field.readOnly).map((field) => field.key);
		expect(costing).toEqual(
			expect.arrayContaining(["totalCostingAmount", "totalPurchaseCost", "grossMargin", "perGrossMargin"]),
		);
		const logs = TRANSACTION_FORMS.Timesheet.tables[0].columns;
		expect(logs.find((column) => column.key === "fromTime")?.type).toBe("datetime");
		expect(masterFor("Task")!.fields.find((field) => field.key === "dependsOn")?.type).toBe("table");
	});

	it("live under the Projects module", () => {
		expect(moduleForPath("/desk/timesheet/TS-2026-00001").key).toBe("projects");
		expect(moduleForPath("/desk/activity-cost").key).toBe("projects");
	});
});

describe("projects actions", () => {
	const sheet = (payload: Record<string, unknown>, docstatus = 1): DocumentRow => ({
		id: "t1",
		doctype: "Timesheet",
		name: "TS-1",
		docstatus,
		amendedFrom: null,
		createdAt: "2026-01-01T00:00:00Z",
		payload,
	});
	const buttons = () => screen.queryAllByRole("button").map((button) => button.textContent?.trim());

	it("offer Create Sales Invoice on a submitted timesheet with hours left to bill", () => {
		grants.value = [{ resource: "accounts", actions: ["read", "create"] }];
		const open = render(ProjectActions, {
			props: { doc: sheet({ totalBillableAmount: "150", totalBilledAmount: "0" }), dirty: false },
		});
		expect(buttons()).toEqual(["Create Sales Invoice"]);
		open.unmount();
		const billed = render(ProjectActions, {
			props: { doc: sheet({ totalBillableAmount: "150", totalBilledAmount: "150" }), dirty: false },
		});
		expect(buttons()).toEqual([]);
		billed.unmount();
		grants.value = [];
		render(ProjectActions, {
			props: { doc: sheet({ totalBillableAmount: "150", totalBilledAmount: "0" }), dirty: false },
		});
		expect(buttons()).toEqual([]);
	});
});

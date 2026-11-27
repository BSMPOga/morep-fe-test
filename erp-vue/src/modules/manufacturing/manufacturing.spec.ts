import { cleanup, render, screen } from "@testing-library/vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moduleForPath } from "../../desk/registry";
import MasterField from "../../pages/masters/MasterField.vue";
import { clearSession, setSession } from "../../session";
import { grants } from "../access/access";
import type { DocumentRow } from "../documents/documents.api";
import { clearMasterOptions } from "../masters/masters.api";
import { TRANSACTION_FORMS } from "../transactions/forms";
import ManufacturingActions from "./ManufacturingActions.vue";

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

const doc = (doctype: string, payload: Record<string, unknown>, docstatus = 1): DocumentRow => ({
	id: "d1",
	doctype,
	name: "DOC-1",
	docstatus,
	amendedFrom: null,
	createdAt: "2026-01-01T00:00:00Z",
	payload,
});
const buttons = () => screen.queryAllByRole("button").map((button) => button.textContent?.trim());

describe("manufacturing forms", () => {
	it("start a BOM costed by valuation rate, and show its costs read-only", () => {
		expect(TRANSACTION_FORMS.BOM.defaults()).toMatchObject({
			rmCostAsPer: "Valuation Rate",
			isDefault: true,
		});
		const readOnly = TRANSACTION_FORMS.BOM.header.filter((field) => field.readOnly).map((field) => field.key);
		expect(readOnly).toEqual(["rawMaterialCost", "operatingCost", "scrapMaterialCost", "totalCost"]);
		expect(TRANSACTION_FORMS["Job Card"].tables[0].columns[0].type).toBe("datetime");
		expect(TRANSACTION_FORMS["Material Request"].defaults()).toMatchObject({
			materialRequestType: "Purchase",
		});
	});

	it("show a time log in the browser's time and send it as an ISO timestamp", async () => {
		const view = render(MasterField, {
			props: { field: { key: "fromTime", label: "From Time", type: "datetime" }, modelValue: "" },
		});
		const input = screen.getByLabelText("From Time") as HTMLInputElement;
		input.value = "2026-03-01T09:30";
		input.dispatchEvent(new Event("input"));
		const [[sent]] = view.emitted("update:modelValue") as [[string]];
		expect(new Date(sent).getTime()).toBe(new Date("2026-03-01T09:30").getTime());
	});

	it("live under the Manufacturing module, the material request too", () => {
		expect(moduleForPath("/desk/work-order/MFG-WO-2026-00001").key).toBe("manufacturing");
		expect(moduleForPath("/desk/material-request").key).toBe("manufacturing");
		expect(moduleForPath("/desk/workstation").key).toBe("manufacturing");
	});
});

describe("manufacturing actions", () => {
	it("offer Finish, Consume, Stop and Close on a running work order, Resume and Close on a stopped one", () => {
		grants.value = [
			{ resource: "stock", actions: ["read", "create"] },
			{ resource: "manufacturing", actions: ["read", "write"] },
		];
		const running = render(ManufacturingActions, {
			props: {
				doc: doc("Work Order", {
					status: "In Process",
					qty: "2",
					materialTransferredForManufacturing: "2",
					producedQty: "0",
				}),
				dirty: false,
			},
		});
		expect(buttons()).toEqual(["Finish", "Consume Material", "Stop", "Close"]);
		running.unmount();
		render(ManufacturingActions, {
			props: { doc: doc("Work Order", { status: "Stopped", qty: "2" }), dirty: false },
		});
		expect(buttons()).toEqual(["Close", "Resume"]);
	});

	it("offer a production plan's documents, and a purchase order for a purchase request not fully ordered", () => {
		grants.value = [
			{ resource: "manufacturing", actions: ["read", "create"] },
			{ resource: "buying", actions: ["read", "create"] },
		];
		const plan = render(ManufacturingActions, {
			props: { doc: doc("Production Plan", { status: "Submitted" }), dirty: false },
		});
		expect(buttons()).toEqual(["Make Work Orders", "Make Material Request"]);
		plan.unmount();
		const request = render(ManufacturingActions, {
			props: {
				doc: doc("Material Request", { materialRequestType: "Purchase", perOrdered: "40" }),
				dirty: false,
			},
		});
		expect(buttons()).toEqual(["Create Purchase Order"]);
		request.unmount();
		render(ManufacturingActions, {
			props: {
				doc: doc("Material Request", { materialRequestType: "Purchase", perOrdered: "100" }),
				dirty: false,
			},
		});
		expect(buttons()).toEqual([]);
	});

	it("offer the extended documents: a request's stock entry or work order, subcontracting, blanket and schedule", () => {
		grants.value = [
			{ resource: "manufacturing", actions: ["read", "create"] },
			{ resource: "stock", actions: ["read", "create"] },
			{ resource: "selling", actions: ["read", "create"] },
		];
		const cases: [string, Record<string, unknown>, string[]][] = [
			[
				"Material Request",
				{ materialRequestType: "Material Transfer", perOrdered: "0" },
				["Create Stock Entry"],
			],
			["Material Request", { materialRequestType: "Manufacture", perOrdered: "0" }, ["Create Work Order"]],
			["Subcontracting Order", { status: "Open" }, ["Send Materials", "Create Receipt"]],
			["Subcontracting Order", { status: "Completed" }, []],
			["Blanket Order", { blanketOrderType: "Selling" }, ["Create Sales Order"]],
			["Blanket Order", { blanketOrderType: "Purchasing" }, []],
			["Master Production Schedule", {}, ["Create Production Plan"]],
		];
		for (const [doctype, payload, expected] of cases) {
			const shown = render(ManufacturingActions, { props: { doc: doc(doctype, payload), dirty: false } });
			expect({ doctype, payload, buttons: buttons() }).toEqual({ doctype, payload, buttons: expected });
			shown.unmount();
		}
	});
});

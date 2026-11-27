import { cleanup, render, screen } from "@testing-library/vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moduleForPath } from "../../desk/registry";
import MasterField from "../../pages/masters/MasterField.vue";
import { clearSession, setSession } from "../../session";
import { grants } from "../access/access";
import type { DocumentRow } from "../documents/documents.api";
import { clearMasterOptions } from "../masters/masters.api";
import TransactionActions from "../transactions/TransactionActions.vue";
import TransactionForm from "../transactions/TransactionForm.vue";
import { TRANSACTION_FORMS } from "../transactions/forms";
import { reportQuery, shown, STOCK_REPORTS } from "./reports";

const route = { meta: { doctype: "Stock Reconciliation" } };
vi.mock("vue-router", () => ({ useRouter: () => ({ push: vi.fn() }), useRoute: () => route }));

const json = (body: unknown) =>
	new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
	setSession({ accessToken: "tok", refreshToken: "ref" });
	clearMasterOptions();
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => json([])),
	);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	clearSession();
	grants.value = [];
});

const keys = (doctype: string, table: string) =>
	TRANSACTION_FORMS[doctype].tables.find((row) => row.key === table)!.columns.map((column) => column.key);

describe("stock forms", () => {
	it("give receipts and delivery notes batch and serial columns beside the priced ones", () => {
		for (const doctype of ["Purchase Receipt", "Delivery Note"]) {
			expect(keys(doctype, "items")).toEqual(
				expect.arrayContaining(["itemId", "rate", "batchId", "serialNos"]),
			);
			expect(TRANSACTION_FORMS[doctype].priced).toBe(true);
		}
		expect(TRANSACTION_FORMS["Purchase Receipt"].priceListField).toBe("buyingPriceListId");
		expect(TRANSACTION_FORMS["Delivery Note"].priceListField).toBe("sellingPriceListId");
	});

	it("start a stock entry as a material receipt, a reconciliation as a count, with their own tables", () => {
		expect(TRANSACTION_FORMS["Stock Entry"].defaults()).toMatchObject({
			purpose: "Material Receipt",
			items: [],
			additionalCosts: [],
		});
		expect(keys("Stock Entry", "items")).toEqual(
			expect.arrayContaining(["sWarehouseId", "tWarehouseId", "basicRate", "expenseAccountId"]),
		);
		expect(TRANSACTION_FORMS["Stock Reconciliation"].defaults()).toMatchObject({
			purpose: "Stock Reconciliation",
		});
		expect(keys("Asset Repair", "stockItems")).toEqual(
			expect.arrayContaining(["itemId", "warehouseId", "qty"]),
		);
		expect(TRANSACTION_FORMS["Asset Capitalization"].tables.map((table) => table.key)).toEqual([
			"stockItems",
			"assetItems",
			"serviceItems",
		]);
	});

	it("show a row's own saved values in its read-only cells", async () => {
		render(TransactionForm, {
			props: {
				modelValue: {
					purpose: "Stock Reconciliation",
					postingDate: "2026-01-01",
					differenceAmount: "999",
					items: [
						{
							itemId: "",
							warehouseId: "",
							qty: "8",
							valuationRate: "55",
							currentQty: "10",
							amountDifference: "-60",
						},
					],
				},
				disabled: true,
			},
		});
		expect(screen.getByLabelText("Current Qty").textContent).toBe("10");
		expect(screen.getByLabelText("Amount Difference").textContent).toBe("-60");
	});

	it("show a list of serial numbers one per line", () => {
		render(MasterField, {
			props: { field: { key: "serialNos", label: "Serial Nos", type: "text" }, modelValue: ["SN-1", "SN-2"] },
		});
		expect((screen.getByLabelText("Serial Nos") as HTMLTextAreaElement).value).toBe("SN-1\nSN-2");
	});
});

describe("stock actions", () => {
	const doc = (doctype: string, payload: Record<string, unknown>): DocumentRow => ({
		id: "d1",
		doctype,
		name: "DOC-1",
		docstatus: 1,
		amendedFrom: null,
		createdAt: "2026-01-01T00:00:00Z",
		payload,
	});
	const buttons = () => screen.queryAllByRole("button").map((button) => button.textContent?.trim());

	it("offer the next stock documents where they apply and the user may make them", () => {
		grants.value = [
			{ resource: "stock", actions: ["read", "create"] },
			{ resource: "accounts", actions: ["read", "create"] },
			{ resource: "buying", actions: ["read"] },
		];
		const order = render(TransactionActions, {
			props: {
				doc: doc("Purchase Order", { status: "To Receive and Bill", perReceived: "50" }),
				dirty: false,
			},
		});
		expect(buttons()).toContain("Create Purchase Receipt");
		order.unmount();

		const receipt = render(TransactionActions, {
			props: {
				doc: doc("Purchase Receipt", { status: "To Bill", perBilled: "0", perReturned: "0" }),
				dirty: false,
			},
		});
		expect(buttons()).toEqual(expect.arrayContaining(["Create Purchase Invoice", "Create Return"]));
		receipt.unmount();

		const returned = render(TransactionActions, {
			props: { doc: doc("Delivery Note", { status: "Return", isReturn: true }), dirty: false },
		});
		expect(buttons()).not.toContain("Create Sales Invoice");
		expect(buttons()).not.toContain("Create Return");
		returned.unmount();

		render(TransactionActions, {
			props: {
				doc: doc("Delivery Note", { status: "Completed", perBilled: "100", perReturned: "0" }),
				dirty: false,
			},
		});
		expect(buttons()).toEqual(["Create Return", "Create Shipment"]);
	});

	it("hide them without the right to create stock documents", () => {
		grants.value = [{ resource: "buying", actions: ["read", "write"] }];
		render(TransactionActions, {
			props: {
				doc: doc("Purchase Order", { status: "To Receive and Bill", perReceived: "0" }),
				dirty: false,
			},
		});
		expect(buttons()).not.toContain("Create Purchase Receipt");
	});
});

describe("stock reports", () => {
	it("send only the filters that have a value, and show numbers without trailing zeros", () => {
		expect(reportQuery({ itemId: "i1", warehouseId: "", from: "2026-01-01" })).toBe(
			"?itemId=i1&from=2026-01-01",
		);
		expect(reportQuery({ itemId: "" })).toBe("");
		expect(shown("850.0000")).toBe("850");
		expect(shown("56.6667")).toBe("56.6667");
		expect(shown("Stores")).toBe("Stores");
	});

	it("live under the Stock module", () => {
		expect(STOCK_REPORTS.map((report) => report.slug)).toEqual([
			"stock-balance",
			"stock-ledger",
			"stock-ageing",
			"stock-projected-qty",
		]);
		expect(moduleForPath("/desk/stock-balance").key).toBe("stock");
		expect(moduleForPath("/desk/delivery-note/MAT-DN-2026-00001").key).toBe("stock");
	});
});

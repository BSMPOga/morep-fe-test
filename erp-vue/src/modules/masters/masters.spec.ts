import { describe, expect, it } from "vitest";
import { buildTree } from "../../desk/tree";
import { blank, masterFor, toBody } from "./definitions";

describe("buildTree", () => {
	it("nests rows under their parent ids, sorts children by name, and keeps orphans as roots", () => {
		const tree = buildTree(
			[
				{ id: "c", name: "Cash", parentAccountId: "h", isGroup: false, accountType: "Cash" },
				{ id: "a", name: "Assets", parentAccountId: null, isGroup: true },
				{ id: "h", name: "Cash In Hand", parentAccountId: "a", isGroup: true },
				{ id: "b", name: "Bank", parentAccountId: "a", isGroup: true },
				{ id: "l", name: "Lost", parentAccountId: "gone", isGroup: false },
			],
			"parentAccountId",
		);
		expect(tree.map((node) => node.name)).toEqual(["Assets", "Lost"]);
		expect(tree[0].children.map((node) => node.name)).toEqual(["Bank", "Cash In Hand"]);
		expect(tree[0].children[1].children[0]).toMatchObject({
			id: "c",
			name: "Cash",
			note: "Cash",
			isGroup: false,
		});
	});
});

describe("master form bodies", () => {
	const item = masterFor("Item")!;

	it("starts a new item from ERPNext's defaults", () => {
		expect(blank(item.fields)).toMatchObject({
			itemCode: "",
			itemGroupId: "Products",
			stockUomId: "Nos",
			isStockItem: true,
			uoms: [],
		});
	});

	it("sends blanks as null, keeps new-only fields on create, and sends the name fields on update so a row can be renamed", () => {
		const values = {
			...blank(item.fields),
			itemCode: "PEN",
			standardRate: "2.50",
			uoms: [{ uomId: "box-id", conversionFactor: "" }],
		};
		const created = toBody(item.fields, values, true);
		expect(created).toMatchObject({
			itemCode: "PEN",
			standardRate: "2.50",
			description: null,
			defaultWarehouseId: null,
		});
		expect(created.uoms).toEqual([{ uomId: "box-id", conversionFactor: null }]);

		const updated = toBody(item.fields, values, false);
		expect(updated).toMatchObject({ itemCode: "PEN" });
		expect(updated).not.toHaveProperty("standardRate");
	});

	it("turns a tax row's reference row into a number and leaves read-only fields out", () => {
		const template = masterFor("Sales Taxes and Charges Template")!;
		const body = toBody(
			template.fields,
			{
				title: "VAT",
				isDefault: false,
				disabled: false,
				taxes: [{ ...blank(template.fields[3].columns!), rowId: "1" }],
			},
			true,
		);
		expect((body.taxes as Record<string, unknown>[])[0]).toMatchObject({
			chargeType: "On Net Total",
			rowId: 1,
		});
		const account = masterFor("Account")!;
		expect(toBody(account.fields, { rootType: "Asset" }, true)).not.toHaveProperty("rootType");
	});
});

import { describe, expect, it } from "vitest";
import { userDefault, type MyUserPermission } from "./user-permissions";

const row = (forValue: string, extra: Partial<MyUserPermission> = {}): MyUserPermission => ({
	allow: "Warehouse",
	forValue,
	applicableFor: null,
	isDefault: false,
	...extra,
});

describe("userDefault", () => {
	it("is the row marked default, else the only row for every doctype", () => {
		expect(userDefault([row("a"), row("b", { isDefault: true })], "Warehouse")).toBe("b");
		expect(userDefault([row("a")], "Warehouse")).toBe("a");
		expect(userDefault([row("a"), row("b")], "Warehouse")).toBeNull();
		expect(userDefault([row("a", { applicableFor: "Stock Entry" })], "Warehouse")).toBeNull();
		expect(userDefault([row("a")], "Customer")).toBeNull();
	});
});

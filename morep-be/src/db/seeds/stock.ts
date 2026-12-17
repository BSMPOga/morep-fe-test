import { ago, Seed } from "./client";

// Stock movements between the showroom and stores, an issue, a receipt and a recount.
export async function seedStock(s: Seed): Promise<void> {
	if (await s.hasDocuments("Stock Entry")) return;
	const item = (code: string) => s.id("Item", code);
	const warehouse = (name: string) => s.id("Warehouse", name);
	const stores = await warehouse("Stores");
	const showroom = await warehouse("Lagos Showroom");
	const abuja = await warehouse("Abuja Depot");

	await s.submit("Stock Entry", {
		purpose: "Material Transfer",
		postingDate: ago(240),
		remarks: "Stock the Lagos showroom floor",
		items: [
			{ itemId: await item("TR-LAMP"), sWarehouseId: stores, tWarehouseId: showroom, qty: "10" },
			{ itemId: await item("TR-RUG"), sWarehouseId: stores, tWarehouseId: showroom, qty: "8" },
			{
				itemId: await item("FG-OFFCHAIR"),
				sWarehouseId: stores,
				tWarehouseId: showroom,
				qty: "2",
				serialNos: ["CHR-0001", "CHR-0002"],
			},
		],
	});
	await s.submit("Stock Entry", {
		purpose: "Material Transfer",
		postingDate: ago(236),
		remarks: "Send lamps to the Abuja depot",
		items: [{ itemId: await item("TR-LAMP"), sWarehouseId: stores, tWarehouseId: abuja, qty: "6" }],
	});
	await s.submit("Stock Entry", {
		purpose: "Material Issue",
		postingDate: ago(232),
		remarks: "Screws used for showroom repairs",
		items: [
			{
				itemId: await item("RM-SCREW"),
				sWarehouseId: stores,
				qty: "4",
				expenseAccountId: await s.id("Account", "Office Maintenance Expenses"),
				costCenterId: await s.id("Cost Center", "Lagos Showroom"),
			},
		],
	});
	await s.submit("Stock Entry", {
		purpose: "Material Receipt",
		postingDate: ago(228),
		remarks: "Sample rugs from a new weaver",
		items: [{ itemId: await item("TR-RUG"), tWarehouseId: stores, qty: "2", basicRate: "70000" }],
	});
	// A recount: two rugs fewer in stores than the books say.
	await s.submit("Stock Reconciliation", {
		purpose: "Stock Reconciliation",
		postingDate: ago(224),
		items: [{ itemId: await item("TR-RUG"), warehouseId: stores, qty: "17", valuationRate: "78000" }],
	});
	// A transfer still being prepared.
	await s.draft("Stock Entry", {
		purpose: "Material Transfer",
		postingDate: ago(220),
		remarks: "Rugs for the Abuja depot (awaiting truck)",
		items: [{ itemId: await item("TR-RUG"), sWarehouseId: stores, tWarehouseId: abuja, qty: "4" }],
	});
}

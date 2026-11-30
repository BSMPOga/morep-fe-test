import { ago, Seed, today } from "./client";

// Fixed assets bought on an invoice, an existing asset brought in with its past depreciation, depreciation posted to
// date, movements, maintenance, a repair, a revaluation, a capitalization and a scrapped asset.
export async function seedAssets(s: Seed): Promise<void> {
	if (await s.hasDocuments("Asset")) return;
	const item = (code: string) => s.id("Item", code);
	const location = (name: string) => s.id("Location", name);
	const hq = await location("Lagos HQ");
	const factory = await location("Ikeja Factory");

	// A van and a CNC router bought this year; the asset is made from its purchase invoice.
	const fromInvoice = async (code: string, supplier: string, billNo: string, rate: string, extra: object) => {
		const invoice = await s.submit("Purchase Invoice", {
			supplierId: await s.id("Supplier", supplier),
			postingDate: ago(320),
			billNo,
			items: [{ itemId: await item(code), qty: "1", rate }],
		});
		const made = await s.from("Asset", "Purchase Invoice", invoice.name, {}, (p) => ({ ...p, ...extra }));
		return s.submitDraft("Asset", made.name);
	};
	const van = await fromInvoice("FA-VAN", "Toyota Nigeria", "TN-55810", "38500000", {
		assetName: "Delivery Van LND-482-KJ",
		locationId: hq,
		availableForUseDate: ago(318),
		calculateDepreciation: true,
		depreciationMethod: "Straight Line",
		totalNumberOfDepreciations: 60,
		frequencyOfDepreciation: 1,
		depreciationStartDate: ago(290),
		expectedValueAfterUsefulLife: "5000000",
		maintenanceRequired: true,
	});
	const cnc = await fromInvoice("FA-CNC", "Ikeja Woodworks", "IW-MCH-0042", "14200000", {
		assetName: "CNC Router (Ikeja)",
		locationId: factory,
		availableForUseDate: ago(315),
		calculateDepreciation: true,
		depreciationMethod: "Written Down Value",
		totalNumberOfDepreciations: 20,
		frequencyOfDepreciation: 3,
		depreciationStartDate: ago(225),
		rateOfDepreciation: "15",
		maintenanceRequired: true,
	});

	// Laptops already owned before the books started here, with their depreciation so far.
	const laptop = (name: string, amount: string, booked: string) => ({
		itemId: "",
		assetName: name,
		locationId: hq,
		isExistingAsset: true,
		purchaseDate: ago(720),
		availableForUseDate: ago(720),
		netPurchaseAmount: amount,
		openingAccumulatedDepreciation: booked,
		openingNumberOfBookedDepreciations: 22,
		calculateDepreciation: true,
		depreciationMethod: "Straight Line",
		totalNumberOfDepreciations: 36,
		frequencyOfDepreciation: 1,
		// 22 months were booked before; the 23rd falls due this month.
		depreciationStartDate: ago(25),
	});
	const laptopItem = await item("FA-LAPTOP");
	const designLaptop = await s.submit("Asset", {
		...laptop("Design Laptop (Funmi)", "1800000", "1100000"),
		itemId: laptopItem,
	});
	const oldLaptop = await s.submit("Asset", {
		...laptop("Office Laptop (old)", "1200000", "733333"),
		itemId: laptopItem,
	});

	// The van moves to Abuja; the design laptop is issued to Funmi.
	await s.submit("Asset Movement", {
		purpose: "Transfer",
		transactionDate: ago(200),
		assets: [{ assetId: van.id, sourceLocationId: hq, targetLocationId: await location("Abuja Office") }],
	});
	await s.submit("Asset Movement", {
		purpose: "Issue",
		transactionDate: ago(150),
		assets: [{ assetId: designLaptop.id, toEmployeeId: await s.id("Employee", "Funmi Adeyemi") }],
	});

	// Monthly servicing of the CNC router: one log completed.
	const team = await s.id("Asset Maintenance Team", "Factory Maintenance");
	const users = await s.get<{ id: string; email: string }[]>("/users");
	const musa = users.find((user) => user.email === "musa.ibrahim@serenity.example")!.id;
	await s.createMaster("Asset Maintenance", {
		assetId: cnc.id,
		assetMaintenanceTeamId: team,
		tasks: [
			{
				maintenanceTask: "Lubricate spindle and rails",
				periodicity: "Monthly",
				startDate: ago(90),
				assignToId: musa,
			},
			{
				maintenanceTask: "Calibrate cutting head",
				maintenanceType: "Calibration",
				periodicity: "Quarterly",
				startDate: ago(60),
				assignToId: musa,
				certificateRequired: true,
			},
		],
	});
	await s.createMaster("Asset Maintenance", {
		assetId: van.id,
		assetMaintenanceTeamId: team,
		tasks: [
			{ maintenanceTask: "Engine service", periodicity: "Quarterly", startDate: ago(100), assignToId: musa },
		],
	});
	const logs = await s.get<{ name: string }[]>("/documents/Asset%20Maintenance%20Log?limit=20");
	const open = logs.length ? await s.find("Asset Maintenance Log", logs[logs.length - 1].name) : null;
	if (open && open.docstatus === 0) {
		await s.save("Asset Maintenance Log", open.name, {
			...open.payload,
			maintenanceStatus: "Completed",
			completionDate: ago(1),
			actionsPerformed: "Greased rails, replaced one bearing",
		});
		await s.submitDraft("Asset Maintenance Log", open.name);
	}

	// The CNC's spindle failed: repaired by an outside firm and the cost capitalized.
	const repairBill = await s.submit("Purchase Invoice", {
		supplierId: await s.id("Supplier", "Ikeja Woodworks"),
		postingDate: ago(45),
		billNo: "IW-REP-118",
		items: [
			{
				itemId: await item("SVC-REPAIR"),
				qty: "1",
				rate: "650000",
				expenseAccountId: await s.id("Account", "Office Maintenance Expenses"),
			},
		],
	});
	await s.submit("Asset Repair", {
		assetId: cnc.id,
		failureDate: ago(47),
		repairStatus: "Completed",
		completionDate: ago(44),
		description: "Spindle bearing seized",
		actionsPerformed: "Replaced spindle bearing and drive belt",
		capitalizeRepairCost: true,
		increaseInAssetLife: 3,
		stockItems: [
			{ itemId: await item("RM-SCREW"), warehouseId: await s.id("Warehouse", "Stores"), qty: "1" },
		],
		invoices: [
			{
				purchaseInvoiceId: repairBill.id,
				expenseAccountId: await s.id("Account", "Office Maintenance Expenses"),
				repairCost: "650000",
			},
		],
	});

	// Depreciation due up to today, posted the way the hourly job posts it.
	await s.post("/assets/post-depreciation", { date: today() });

	// The design laptop is written down after a market check.
	const current = await s.find("Asset", designLaptop.name);
	const value = Number(current.payload.valueAfterDepreciation ?? 0);
	if (value > 200000) {
		await s.submit("Asset Value Adjustment", {
			assetId: designLaptop.id,
			date: today(),
			newAssetValue: String(Math.round(value * 0.8)),
			differenceAccountId: await s.id("Account", "Impairment"),
		});
	}

	// A composite design workstation built from the old laptop, a monitor bought for it and setup work.
	const workstation = await s.draft("Asset", {
		itemId: await item("FA-WORKSTATION"),
		assetName: "Design Workstation (Studio)",
		locationId: hq,
		isCompositeAsset: true,
		purchaseDate: today(),
		availableForUseDate: today(),
	});
	await s.submit("Asset Capitalization", {
		targetAssetId: workstation.id,
		postingDate: today(),
		stockItems: [
			{ itemId: await item("RM-SCREW"), warehouseId: await s.id("Warehouse", "Stores"), qty: "2" },
		],
		assetItems: [{ assetId: oldLaptop.id }],
		serviceItems: [
			{
				itemId: await item("SVC-REPAIR"),
				expenseAccountId: await s.id("Account", "Office Maintenance Expenses"),
				qty: "1",
				rate: "150000",
			},
		],
	});
	await s.submitDraft("Asset", workstation.name);

	// An old laptop bought for parts, scrapped after it failed.
	const scrap = await s.submit("Asset", {
		...laptop("Reception Laptop", "600000", "560000"),
		itemId: laptopItem,
		calculateDepreciation: false,
	});
	await s.action("Asset", scrap.name, "scrap", { date: today() });
}

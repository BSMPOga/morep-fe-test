import { ago, Seed, year } from "./client";

// Users invited into Serenity (they sign in with the same password as the admin) and the roles they get.
export const TEAM = [
	{ firstName: "Ngozi", lastName: "Obi", email: "ngozi.obi@serenity.example", roles: ["Accounts Manager"] },
	{
		firstName: "Chidi",
		lastName: "Eze",
		email: "chidi.eze@serenity.example",
		roles: ["Manufacturing Manager", "Stock Manager"],
	},
	{
		firstName: "Funmi",
		lastName: "Adeyemi",
		email: "funmi.adeyemi@serenity.example",
		roles: ["Projects Manager"],
	},
	{
		firstName: "Musa",
		lastName: "Ibrahim",
		email: "musa.ibrahim@serenity.example",
		roles: ["Stock User", "Asset Manager"],
	},
	{ firstName: "Tola", lastName: "Bello", email: "tola.bello@serenity.example", roles: ["Showroom Staff"] },
] as const;

export interface SetupContext {
	s: Seed;
	password: string;
	verify: (email: string) => Promise<void>;
}

// Company profile, preferences, people and every master the documents need.
export async function seedSetup({ s, password, verify }: SetupContext): Promise<void> {
	const account = (name: string) => s.id("Account", name);

	// ---- accounts, banks and the company profile ----
	const zenith = await s.master("Account", "Zenith Bank Current", {
		accountName: "Zenith Bank Current",
		parentAccountId: await account("Bank Accounts"),
		accountType: "Bank",
	});
	const gtb = await s.master("Account", "GTBank Payroll", {
		accountName: "GTBank Payroll",
		parentAccountId: await account("Bank Accounts"),
		accountType: "Bank",
	});
	await s.master("Account", "Petty Cash", {
		accountName: "Petty Cash",
		parentAccountId: await account("Cash In Hand"),
		accountType: "Cash",
	});
	await s.master("Account", "Showroom Display Costs", {
		accountName: "Showroom Display Costs",
		parentAccountId: await account("Indirect Expenses"),
	});

	const company = await s.get("/company");
	await s.put("/company", {
		...company,
		taxId: "TIN-23847561-0001",
		phone: "+234 803 555 0142",
		email: "ilelaboyealekan@gmail.com",
		website: "https://serenity.example",
		defaultBankAccountId: zenith,
	});
	// Sales orders above ₦1.5m need approval: the Sales Order workflow, active, with an amount condition.
	const salesFlowId = await s.id("Workflow", "Sales Order Approval");
	const salesFlow = (await s.getMaster("Workflow", salesFlowId)) as {
		isActive: boolean;
		transitions: { actionId: string; allowedRoleId: string }[];
	};
	if (!salesFlow.isActive) {
		const request = await s.id("Workflow Action", "Request Approval");
		const limit = (operator: string) => ({
			conditionField: "baseGrandTotal",
			conditionOperator: operator,
			conditionValue: "1500000",
		});
		// Whoever may request approval submits smaller orders straight from Draft to Approved.
		const writers = new Set(
			salesFlow.transitions.filter((row) => row.actionId === request).map((row) => row.allowedRoleId),
		);
		const submit = {
			stateId: await s.id("Workflow State", "Draft"),
			actionId: await s.id("Workflow Action", "Submit"),
			nextStateId: await s.id("Workflow State", "Approved"),
			...limit("<="),
		};
		await s.updateMaster("Workflow", salesFlowId, {
			...salesFlow,
			isActive: true,
			transitions: [
				...salesFlow.transitions.map((row) => (row.actionId === request ? { ...row, ...limit(">") } : row)),
				...[...writers].map((allowedRoleId) => ({ ...submit, allowedRoleId })),
			],
		});
	}
	await s.put("/preferences", {
		exchangeRateSource: "Currency Exchange",
		enforceCreditLimit: true,
	});

	const zenithBank = await s.master("Bank", "Zenith Bank", {
		bankName: "Zenith Bank",
		swiftNumber: "ZEIBNGLA",
	});
	const gtBank = await s.master("Bank", "Guaranty Trust Bank", {
		bankName: "Guaranty Trust Bank",
		swiftNumber: "GTBINGLA",
	});
	await s.master("Bank Account", "Zenith Operating", {
		accountName: "Zenith Operating",
		bankId: zenithBank,
		accountId: zenith,
		bankAccountNo: "1012345678",
		isDefault: true,
	});
	await s.master("Bank Account", "GTB Payroll", {
		accountName: "GTB Payroll",
		bankId: gtBank,
		accountId: gtb,
		bankAccountNo: "0123456789",
	});

	// Last year, so its books can be closed by a Period Closing Voucher.
	await s.master("Fiscal Year", String(year - 1), {
		year: String(year - 1),
		startDate: `${year - 1}-01-01`,
		endDate: `${year - 1}-12-31`,
	});

	const root = await s.id("Cost Center", "Serenity");
	for (const name of ["Lagos Showroom", "Abuja Branch", "Ikeja Factory"]) {
		await s.master("Cost Center", name, { costCenterName: name, parentCostCenterId: root });
	}

	// ---- roles and people ----
	const roles = await s.get<{ id: string; name: string }[]>("/roles");
	if (!roles.some((role) => role.name === "Showroom Staff")) {
		await s.post("/roles", {
			name: "Showroom Staff",
			grants: [
				{ resource: "selling", actions: ["read", "create", "write", "submit"] },
				{ resource: "stock", actions: ["read"] },
				{ resource: "setup", actions: ["read"] },
			],
		});
	}
	const roleId = async (name: string) =>
		(await s.get<{ id: string; name: string }[]>("/roles")).find((role) => role.name === name)!.id;
	const users = await s.get<{ id: string; email: string }[]>("/users");
	for (const member of TEAM) {
		if (users.some((user) => user.email === member.email)) continue;
		await s.post("/users", {
			firstName: member.firstName,
			lastName: member.lastName,
			email: member.email,
			password,
			roleIds: await Promise.all(member.roles.map(roleId)),
		});
		await verify(member.email);
	}
	const userId = async (email: string) =>
		(await s.get<{ id: string; email: string }[]>("/users")).find((user) => user.email === email)!.id;

	const employees = [
		{ firstName: "Chidi", lastName: "Eze", designation: "Production Supervisor", email: TEAM[1].email },
		{ firstName: "Funmi", lastName: "Adeyemi", designation: "Interior Designer", email: TEAM[2].email },
		{ firstName: "Musa", lastName: "Ibrahim", designation: "Delivery Driver", email: TEAM[3].email },
		{ firstName: "Ngozi", lastName: "Obi", designation: "Accountant", email: TEAM[0].email },
		{ firstName: "Kelechi", lastName: "Nwankwo", designation: "Carpenter", email: null },
		{ firstName: "Emeka", lastName: "Nwosu", designation: "Upholsterer", email: null, status: "Left" },
	];
	for (const { email, ...employee } of employees) {
		await s.master("Employee", `${employee.firstName} ${employee.lastName}`, {
			...employee,
			userId: email ? await userId(email) : null,
		});
	}

	// ---- stock setup ----
	const allWarehouses = await s.id("Warehouse", "All Warehouses");
	for (const name of ["Lagos Showroom", "Abuja Depot", "Ikeja Woodworks (Subcontractor)"]) {
		await s.master("Warehouse", name, { warehouseName: name, parentWarehouseId: allWarehouses });
	}
	const groups = await s.id("Item Group", "All Item Groups");
	const furniture = await s.master("Item Group", "Furniture", {
		itemGroupName: "Furniture",
		parentItemGroupId: groups,
		isGroup: true,
	});
	for (const name of ["Living Room", "Dining", "Office"]) {
		await s.master("Item Group", name, { itemGroupName: name, parentItemGroupId: furniture });
	}
	await s.master("Item Group", "Decor", { itemGroupName: "Decor", parentItemGroupId: groups });
	await s.master("Item Group", "Fixed Assets", { itemGroupName: "Fixed Assets", parentItemGroupId: groups });

	await s.master("Price List", "Wholesale", { priceListName: "Wholesale", currency: "NGN", selling: true });
	await s.master("Price List", "Export USD", { priceListName: "Export USD", currency: "USD", selling: true });

	const vat = await account("VAT");
	await s.master("Sales Taxes and Charges Template", "VAT 7.5%", {
		title: "VAT 7.5%",
		isDefault: true,
		taxes: [{ chargeType: "On Net Total", accountHeadId: vat, description: "VAT @ 7.5%", rate: "7.5" }],
	});
	await s.master("Purchase Taxes and Charges Template", "VAT 7.5% + Freight", {
		title: "VAT 7.5% + Freight",
		taxes: [
			{ chargeType: "On Net Total", accountHeadId: vat, description: "VAT @ 7.5%", rate: "7.5" },
			{
				chargeType: "Actual",
				accountHeadId: await account("Freight and Forwarding Charges"),
				description: "Inbound freight",
				taxAmount: "25000",
				category: "Valuation and Total",
			},
		],
	});
	const exempt = await s.master("Item Tax Template", "VAT Exempt", {
		title: "VAT Exempt",
		taxes: [{ taxTypeId: vat, taxRate: "0" }],
	});

	// Quality inspection before the cushions are accepted.
	const moisture = await s.master("Quality Inspection Parameter", "Moisture Content", {
		parameter: "Moisture Content",
		description: "Percent moisture in the filling",
	});
	const colour = await s.master("Quality Inspection Parameter", "Colour Match", {
		parameter: "Colour Match",
		description: "Matches the approved swatch",
	});
	const cushionCheck = await s.master("Quality Inspection Template", "Cushion Inspection", {
		templateName: "Cushion Inspection",
		parameters: [
			{ parameterId: moisture, numeric: true, minValue: "0", maxValue: "12" },
			{ parameterId: colour, numeric: false, value: "Match" },
		],
	});

	// Asset categories, before the fixed asset items that name them.
	const category = (name: string, fixed: string, extra: object = {}) =>
		account(fixed).then((fixedAssetAccountId) =>
			s.master("Asset Category", name, {
				assetCategoryName: name,
				fixedAssetAccountId,
				depreciationMethod: "Straight Line",
				totalNumberOfDepreciations: 48,
				frequencyOfDepreciation: 1,
				...extra,
			}),
		);
	const vehicles = await category("Vehicles", "Capital Equipment");
	const machinery = await category("Machinery", "Plants and Machineries", {
		totalNumberOfDepreciations: 20,
		frequencyOfDepreciation: 3,
	});
	const it = await category("IT Equipment", "Electronic Equipment", { totalNumberOfDepreciations: 36 });
	await category("Land and Buildings", "Buildings", { nonDepreciableCategory: true });

	const uom = (name: string) => s.id("UOM", name);
	const group = (name: string) => s.id("Item Group", name);
	const stores = await s.id("Warehouse", "Stores");
	const item = async (code: string, body: object) =>
		s.master("Item", code, { itemCode: code, stockUomId: await uom("Nos"), ...body });
	const items: [string, object][] = [
		// Raw materials
		[
			"RM-TEAK",
			{ itemName: "Teak Plank 2m", itemGroupId: await group("Raw Material"), defaultWarehouseId: stores },
		],
		["RM-MAHOGANY", { itemName: "Mahogany Plank 2m", itemGroupId: await group("Raw Material") }],
		["RM-FOAM", { itemName: "High-Density Foam Sheet", itemGroupId: await group("Raw Material") }],
		[
			"RM-FABRIC",
			{
				itemName: "Upholstery Fabric (Grey)",
				itemGroupId: await group("Raw Material"),
				stockUomId: await uom("Meter"),
			},
		],
		[
			"RM-SCREW",
			{
				itemName: "Wood Screws (Box of 200)",
				itemGroupId: await group("Consumable"),
				stockUomId: await uom("Box"),
			},
		],
		[
			"RM-VARNISH",
			{
				itemName: "Clear Varnish 4L",
				itemGroupId: await group("Raw Material"),
				hasBatchNo: true,
				hasExpiryDate: true,
				shelfLifeInDays: 365,
			},
		],
		// Sub-assemblies and finished goods
		["SA-TABLETOP", { itemName: "Teak Table Top", itemGroupId: await group("Sub Assemblies") }],
		[
			"SC-OFFCUT",
			{ itemName: "Teak Offcuts (scrap)", itemGroupId: await group("Raw Material"), isPurchaseItem: false },
		],
		["SA-CUSHION", { itemName: "Sofa Seat Cushion", itemGroupId: await group("Sub Assemblies") }],
		[
			"FG-DINTABLE",
			{
				itemName: "Serenity 6-Seater Dining Table",
				itemGroupId: await group("Dining"),
				standardRate: "850000",
				weightPerUnit: "45",
				weightUomId: await uom("Kg"),
			},
		],
		[
			"FG-SOFA3",
			{
				itemName: "Serenity 3-Seater Sofa",
				itemGroupId: await group("Living Room"),
				standardRate: "1200000",
			},
		],
		[
			"FG-COFTABLE",
			{ itemName: "Teak Coffee Table", itemGroupId: await group("Living Room"), standardRate: "320000" },
		],
		[
			"FG-OFFCHAIR",
			{
				itemName: "Ergonomic Office Chair",
				itemGroupId: await group("Office"),
				standardRate: "185000",
				hasSerialNo: true,
			},
		],
		// Bought in and resold
		[
			"TR-LAMP",
			{
				itemName: "Brass Floor Lamp",
				itemGroupId: await group("Decor"),
				standardRate: "95000",
				weightPerUnit: "6.5",
				weightUomId: await uom("Kg"),
			},
		],
		[
			"TR-RUG",
			{ itemName: "Handwoven Area Rug 2x3m", itemGroupId: await group("Decor"), standardRate: "140000" },
		],
		[
			"TR-CUSHION",
			{
				itemName: "Decorative Cushion Set (4)",
				itemGroupId: await group("Decor"),
				standardRate: "45000",
				inspectionRequiredBeforePurchase: true,
				qualityInspectionTemplateId: cushionCheck,
			},
		],
		[
			"TR-OLDLAMP",
			{ itemName: "Classic Table Lamp (discontinued)", itemGroupId: await group("Decor"), disabled: true },
		],
		// Services
		[
			"SVC-DELIVERY",
			{
				itemName: "Delivery and Installation",
				itemGroupId: await group("Services"),
				isStockItem: false,
				standardRate: "35000",
			},
		],
		[
			"SVC-DESIGN",
			{
				itemName: "Interior Design Consultation",
				itemGroupId: await group("Services"),
				isStockItem: false,
				stockUomId: await uom("Hour"),
				itemTaxTemplateId: exempt,
			},
		],
		[
			"SVC-REPAIR",
			{
				itemName: "Equipment Repair Service",
				itemGroupId: await group("Services"),
				isStockItem: false,
				isSalesItem: false,
			},
		],
		// Fixed assets
		...(
			[
				["FA-VAN", "Toyota Hiace Delivery Van", vehicles],
				["FA-CNC", "CNC Router Machine", machinery],
				["FA-LAPTOP", "Dell Latitude Laptop", it],
				["FA-WORKSTATION", "Design Workstation (Composite)", it],
			] as const
		).map(
			([code, itemName, assetCategoryId]) =>
				[
					code,
					{
						itemName,
						itemGroupId: "",
						isStockItem: false,
						isSalesItem: false,
						isFixedAsset: true,
						assetCategoryId,
					},
				] as [string, object],
		),
	];
	const fixedAssets = await group("Fixed Assets");
	for (const [code, body] of items) {
		const typed = body as { itemGroupId: string };
		await item(code, { ...body, itemGroupId: typed.itemGroupId || fixedAssets });
	}
	const itemId = (code: string) => s.id("Item", code);

	if (await s.isEmpty("Item Alternative")) {
		await s.createMaster("Item Alternative", {
			itemId: await itemId("RM-TEAK"),
			alternativeItemId: await itemId("RM-MAHOGANY"),
			twoWay: true,
		});
	}

	// Items with a standard rate already have their Standard Selling price; each other price is made once.
	{
		const existing = await s.get<{ itemId: string; priceListId: string }[]>("/masters/Item%20Price");
		const buying = await s.id("Price List", "Standard Buying");
		const wholesale = await s.id("Price List", "Wholesale");
		const exportUsd = await s.id("Price List", "Export USD");
		const prices: [string, string, string][] = [
			["RM-TEAK", buying, "38000"],
			["RM-MAHOGANY", buying, "42000"],
			["RM-FOAM", buying, "18500"],
			["RM-FABRIC", buying, "7500"],
			["RM-SCREW", buying, "4200"],
			["RM-VARNISH", buying, "26000"],
			["TR-LAMP", buying, "52000"],
			["TR-RUG", buying, "78000"],
			["TR-CUSHION", buying, "21000"],
			["FG-OFFCHAIR", buying, "98000"],
			["FG-DINTABLE", wholesale, "765000"],
			["FG-SOFA3", wholesale, "1080000"],
			["FG-OFFCHAIR", wholesale, "166000"],
			["TR-LAMP", exportUsd, "75"],
			["TR-RUG", exportUsd, "110"],
		];
		for (const [code, priceListId, rate] of prices) {
			const id = await itemId(code);
			if (existing.some((price) => price.itemId === id && price.priceListId === priceListId)) continue;
			await s.createMaster("Item Price", { itemId: id, priceListId, rate });
		}
	}

	for (const [batchId, days] of [
		["VARN-2401", 340],
		["VARN-2402", 200],
	] as const) {
		await s.master("Batch", batchId, {
			batchId,
			itemId: await itemId("RM-VARNISH"),
			manufacturingDate: ago(days),
			description: "Supplier lot",
		});
	}

	if (await s.isEmpty("Putaway Rule")) {
		const rug = await itemId("TR-RUG");
		await s.createMaster("Putaway Rule", {
			itemId: rug,
			warehouseId: await s.id("Warehouse", "Lagos Showroom"),
			capacity: "20",
			priority: 1,
		});
		await s.createMaster("Putaway Rule", { itemId: rug, warehouseId: stores, capacity: "200", priority: 2 });
	}

	// ---- parties ----
	const net30 = await s.master("Payment Term", "Net 30", {
		paymentTermName: "Net 30",
		invoicePortion: "100",
		creditDays: 30,
	});
	const advance = await s.master("Payment Term", "50% Advance", {
		paymentTermName: "50% Advance",
		invoicePortion: "50",
		creditDays: 7,
		discount: "2",
		discountValidity: 5,
	});
	const onDelivery = await s.master("Payment Term", "50% Within 45 Days", {
		paymentTermName: "50% Within 45 Days",
		invoicePortion: "50",
		creditDays: 45,
	});
	const split = await s.master("Payment Terms Template", "50/50 Advance and Balance", {
		templateName: "50/50 Advance and Balance",
		allocatePaymentBasedOnPaymentTerms: true,
		terms: [{ paymentTermId: advance }, { paymentTermId: onDelivery }],
	});
	const net30Template = await s.master("Payment Terms Template", "Net 30 Days", {
		templateName: "Net 30 Days",
		terms: [{ paymentTermId: net30 }],
	});
	await s.master("Payment Terms Template", "End of Next Month", {
		templateName: "End of Next Month",
		terms: [
			{
				invoicePortion: "100",
				dueDateBasedOn: "Month(s) after the end of the invoice month",
				creditMonths: 1,
			},
		],
	});

	const customerGroup = (name: string) => s.id("Customer Group", name);
	const wholesaleList = await s.id("Price List", "Wholesale");
	const customers = [
		{
			customerName: "Eko Hotels & Suites",
			customerGroupId: await customerGroup("Commercial"),
			creditLimit: "50000000",
			email: "procurement@ekohotels.example",
			phone: "+234 1 277 2700",
			taxId: "TIN-10293847",
		},
		{
			customerName: "Lagos State Ministry of Education",
			customerGroupId: await customerGroup("Government"),
			paymentTermsTemplateId: net30Template,
			bypassCreditLimitCheck: true,
		},
		{
			customerName: "Habitat Homes Ltd",
			customerGroupId: await customerGroup("Commercial"),
			paymentTermsTemplateId: split,
			creditLimit: "30000000",
			email: "accounts@habitathomes.example",
		},
		{
			customerName: "Kano Interiors Co",
			customerGroupId: await customerGroup("Commercial"),
			defaultPriceListId: wholesaleList,
			creditLimit: "20000000",
		},
		{
			customerName: "Adaeze Okonkwo",
			customerType: "Individual",
			customerGroupId: await customerGroup("Individual"),
			phone: "+234 806 123 4567",
		},
		{
			customerName: "Accra Living Ltd",
			customerGroupId: await customerGroup("Commercial"),
			defaultCurrency: "USD",
			defaultPriceListId: await s.id("Price List", "Export USD"),
		},
		{ customerName: "Hope Foundation", customerGroupId: await customerGroup("Non Profit") },
		{
			customerName: "Old Mutual Interiors",
			customerGroupId: await customerGroup("Commercial"),
			disabled: true,
		},
	];
	for (const customer of customers) await s.master("Customer", customer.customerName, customer);

	// The company's default groups, made again if someone deleted or renamed one.
	const supplierGroup = async (name: string) =>
		s.master("Supplier Group", name, {
			supplierGroupName: name,
			parentSupplierGroupId: await s.id("Supplier Group", "All Supplier Groups"),
		});
	const suppliers = [
		{
			supplierName: "Ogun Timber Mills",
			supplierGroupId: await supplierGroup("Raw Material"),
			country: "Nigeria",
			email: "sales@oguntimber.example",
			paymentTermsTemplateId: net30Template,
		},
		{
			supplierName: "FoamTech Nigeria",
			supplierGroupId: await supplierGroup("Raw Material"),
			country: "Nigeria",
			email: "orders@foamtech.example",
		},
		{
			supplierName: "Aba Textiles",
			supplierGroupId: await supplierGroup("Raw Material"),
			country: "Nigeria",
		},
		{
			supplierName: "Lumina Lighting Imports",
			supplierGroupId: await supplierGroup("Distributor"),
			country: "China",
			defaultCurrency: "USD",
		},
		{ supplierName: "Ikeja Woodworks", supplierGroupId: await supplierGroup("Services"), country: "Nigeria" },
		{ supplierName: "Swift Logistics", supplierGroupId: await supplierGroup("Services"), country: "Nigeria" },
		{
			supplierName: "Toyota Nigeria",
			supplierGroupId: await supplierGroup("Distributor"),
			country: "Nigeria",
		},
		{
			supplierName: "Royal Hardware",
			supplierGroupId: await supplierGroup("Hardware"),
			country: "Nigeria",
			onHold: true,
			holdType: "All",
		},
	];
	for (const supplier of suppliers) await s.master("Supplier", supplier.supplierName, supplier);

	await s.master("Pricing Rule", "Bulk Office Chair Discount", {
		title: "Bulk Office Chair Discount",
		applyOn: "Item Code",
		items: [{ itemId: await itemId("FG-OFFCHAIR") }],
		minQty: "10",
		rateOrDiscount: "Discount Percentage",
		discountPercentage: "10",
		priority: 1,
	});
	await s.master("Pricing Rule", "Hotel Decor Discount", {
		title: "Hotel Decor Discount",
		applyOn: "Item Group",
		items: [{ itemGroupId: await group("Decor") }],
		applicableFor: "Customer",
		customerId: await s.id("Customer", "Eko Hotels & Suites"),
		rateOrDiscount: "Discount Percentage",
		discountPercentage: "5",
	});
	for (const [date, rate] of [
		[ago(340), "1540"],
		[ago(180), "1585"],
		[ago(30), "1610"],
	]) {
		await s.master("Currency Exchange", `${date}-USD-NGN`, {
			date,
			fromCurrency: "USD",
			toCurrency: "NGN",
			exchangeRate: rate,
		});
	}

	// ---- assets setup ----
	const allLocations = await s.id("Location", "All Locations");
	for (const name of ["Lagos HQ", "Ikeja Factory", "Abuja Office"]) {
		await s.master("Location", name, { locationName: name, parentLocationId: allLocations });
	}
	const musa = await userId(TEAM[3].email);
	const chidi = await userId(TEAM[1].email);
	await s.master("Asset Maintenance Team", "Factory Maintenance", {
		maintenanceTeamName: "Factory Maintenance",
		maintenanceManagerId: chidi,
		members: [
			{ userId: chidi, roleId: await roleId("Manufacturing Manager") },
			{ userId: musa, roleId: await roleId("Asset Manager") },
		],
	});

	// ---- manufacturing setup ----
	const bench = await s.master("Workstation Type", "Woodwork Bench", {
		workstationType: "Woodwork Bench",
		hourRateElectricity: "1500",
		hourRateConsumable: "800",
		hourRateLabour: "4500",
	});
	const floor = await s.master("Plant Floor", "Ikeja Factory Floor", {
		floorName: "Ikeja Factory Floor",
		warehouseId: await s.id("Warehouse", "Work In Progress"),
	});
	const hours = [{ startTime: "08:00", endTime: "17:00" }];
	const cutting = await s.master("Workstation", "Cutting Station", {
		workstationName: "Cutting Station",
		workstationTypeId: bench,
		plantFloorId: floor,
		hourRateRent: "2000",
		workingHours: hours,
	});
	const assembly = await s.master("Workstation", "Assembly Bench", {
		workstationName: "Assembly Bench",
		workstationTypeId: bench,
		plantFloorId: floor,
		productionCapacity: 2,
		workingHours: hours,
	});
	const upholstery = await s.master("Workstation", "Upholstery Station", {
		workstationName: "Upholstery Station",
		plantFloorId: floor,
		hourRateLabour: "5000",
		hourRateElectricity: "600",
		workingHours: hours,
	});
	const op = (name: string, workstationId: string, description: string) =>
		s.master("Operation", name, { operationName: name, workstationId, description });
	const cut = await op("Cutting", cutting, "Cut planks to size");
	const assemble = await op("Assembly", assembly, "Join and glue the frame");
	const finish = await op("Finishing", assembly, "Sand and varnish");
	await op("Upholstery", upholstery, "Fit foam and fabric");
	await s.master("Operation", "Table Build", {
		operationName: "Table Build",
		description: "Cutting, assembly and finishing",
		subOperations: [
			{ operationId: cut, timeInMins: "30" },
			{ operationId: assemble, timeInMins: "60" },
			{ operationId: finish, timeInMins: "45" },
		],
	});
	await s.master("Routing", "Dining Table Routing", {
		routingName: "Dining Table Routing",
		operations: [
			{ operationId: cut, workstationId: cutting, timeInMins: "30", sequenceId: 1 },
			{ operationId: assemble, workstationId: assembly, timeInMins: "60", sequenceId: 2 },
			{ operationId: finish, workstationId: assembly, timeInMins: "45", sequenceId: 3 },
		],
	});

	// ---- projects setup ----
	const fitout = await s.master("Project Type", "Interior Fit-out", {
		projectType: "Interior Fit-out",
		description: "Design and furnish a commercial space",
	});
	await s.master("Project Type", "Bulk Supply", { projectType: "Bulk Supply" });
	const design = await s.master("Task Type", "Design", { taskType: "Design", weight: "3" });
	const install = await s.master("Task Type", "Installation", { taskType: "Installation", weight: "2" });
	await s.master("Project Template", "Hotel Lobby Fit-out", {
		templateName: "Hotel Lobby Fit-out",
		projectTypeId: fitout,
		tasks: [
			{ subject: "Site survey", start: 0, duration: 2, taskTypeId: design },
			{ subject: "Concept design", start: 2, duration: 5, taskTypeId: design, dependsOnRow: 1 },
			{ subject: "Furniture production", start: 7, duration: 14, dependsOnRow: 2 },
			{ subject: "Delivery and installation", start: 21, duration: 3, taskTypeId: install, dependsOnRow: 3 },
		],
	});
	const consulting = await s.master("Activity Type", "Design Consultation", {
		activityType: "Design Consultation",
		costingRate: "8000",
		billingRate: "25000",
	});
	await s.master("Activity Type", "Site Installation", {
		activityType: "Site Installation",
		costingRate: "5000",
		billingRate: "15000",
	});
	if (await s.isEmpty("Activity Cost")) {
		await s.createMaster("Activity Cost", {
			activityTypeId: consulting,
			employeeId: await s.id("Employee", "Funmi Adeyemi"),
			costingRate: "10000",
			billingRate: "30000",
		});
	}
	await s.master("Expense Claim Type", "Travel", {
		expenseType: "Travel",
		defaultAccountId: await account("Travel Expenses"),
	});
	await s.master("Expense Claim Type", "Client Entertainment", {
		expenseType: "Client Entertainment",
		defaultAccountId: await account("Entertainment Expenses"),
	});
}

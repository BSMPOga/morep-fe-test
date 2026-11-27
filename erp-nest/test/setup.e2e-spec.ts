import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import uoms from "../src/modules/setup/data/uoms.json";
import { Api, auth, uniq } from "./support/api";

// Setup module: what registration seeds, the master rules, ledger checks on submit, permissions and isolation.
// Scenario numbers match docs/modules/setup.md.
const today = () => new Date().toISOString().slice(0, 10);
const year = new Date().getUTCFullYear();

describe("setup (e2e)", () => {
	let app: INestApplication;
	let api: Api;
	let db: DataSource;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		api = new Api(app, app.get(MailService));
		db = app.get(DataSource);
	});

	afterAll(async () => {
		await app.close();
	});

	type Admin = Awaited<ReturnType<Api["admin"]>>;
	const http = () => api.http();
	// One master doctype's routes. Rows are addressed by id; `id` and `named` look a row up by its name.
	const master = (admin: Admin, doctype: string) => {
		const path = (id?: string) => `/masters/${doctype}${id ? `/${id}` : ""}`;
		const id = async (name: string) => (await api.ids(admin.token, doctype))(name);
		return {
			id,
			get: (rowId: string) => http().get(path(rowId)).set(auth(admin.token)),
			named: async (name: string) =>
				(
					await http()
						.get(path(await id(name)))
						.set(auth(admin.token))
						.expect(200)
				).body,
			create: (body: object) => http().post(path()).set(auth(admin.token)).send(body),
			update: (rowId: string, body: object) => http().put(path(rowId)).set(auth(admin.token)).send(body),
			remove: (rowId: string) => http().delete(path(rowId)).set(auth(admin.token)),
		};
	};
	const ids = (admin: Admin, doctype: string) => api.ids(admin.token, doctype);

	// Saves a document, then submits it expecting the given status, so a test can expect a refusal (typed documents
	// refuse a bad body when it is saved, the others when it is submitted).
	const submit = (admin: Admin, doctype: string, body: object) => ({
		async expect(status: number) {
			const doc = await http().post(`/documents/${doctype}`).set(auth(admin.token)).expect(200);
			const saved = await http()
				.put(`/documents/${doctype}/${doc.body.name}`)
				.set(auth(admin.token))
				.send(body);
			if (status !== 200 && saved.status === status) return saved;
			expect(saved.status).toBe(200);
			return http()
				.post(`/documents/${doctype}/${doc.body.name}/submit`)
				.set(auth(admin.token))
				.expect(status);
		},
	});

	// Journal lines name their accounts; they are sent as ids.
	const journal = async (
		admin: Admin,
		lines: { account: string; debit: string; credit: string }[],
		postingDate = today(),
		currency = "NGN",
	) => {
		const account = await ids(admin, "Account");
		return submit(admin, "Journal Entry", {
			postingDate,
			currency,
			lines: lines.map(({ account: name, ...amounts }) => ({ accountId: account(name), ...amounts })),
		});
	};

	const cashToSales = (admin: Admin, amount = "100.00") =>
		journal(admin, [
			{ account: "Cash", debit: amount, credit: "0" },
			{ account: "Sales", debit: "0", credit: amount },
		]);

	const receive = async (admin: Admin, itemId: string, qty = "10", warehouse = "Stores") =>
		submit(admin, "Stock Entry", {
			purpose: "Material Receipt",
			postingDate: today(),
			items: [{ itemId, tWarehouseId: (await ids(admin, "Warehouse"))(warehouse), qty, basicRate: "5" }],
		});

	const missing = "00000000-0000-4000-8000-000000000000";

	it("1. registration seeds the chart, cost centers, warehouses, UOMs, groups, price lists, fiscal year and taxes", async () => {
		const admin = await api.admin();
		expect(admin.abbr).toMatch(/^C[0-9A-F]$/);

		const account = await ids(admin, "Account");
		const company = (await http().get("/company").set(auth(admin.token)).expect(200)).body;
		expect(company).toMatchObject({
			costCenterId: (await ids(admin, "Cost Center"))("Main"),
			defaultCashAccountId: account("Cash"),
			defaultReceivableAccountId: account("Debtors"),
			defaultPayableAccountId: account("Creditors"),
			defaultIncomeAccountId: account("Sales"),
			defaultExpenseAccountId: account("Cost of Goods Sold"),
			defaultInventoryAccountId: account("Stock In Hand"),
			roundOffAccountId: account("Round Off"),
		});

		const accounts = (await http().get("/masters/Account").set(auth(admin.token)).expect(200)).body as {
			name: string;
			parentAccount: string | null;
			parentAccountId: string | null;
			isGroup: boolean;
			rootType: string;
			reportType: string;
			accountType: string | null;
			taxRate: string | null;
		}[];
		expect(
			accounts
				.filter((row) => !row.parentAccountId)
				.map((row) => row.name)
				.sort(),
		).toEqual(
			[
				"Application of Funds (Assets)",
				"Equity",
				"Expenses",
				"Income",
				"Source of Funds (Liabilities)",
			].sort(),
		);
		const byName = (name: string) => accounts.find((row) => row.name === name);
		expect(byName("Cash")).toMatchObject({
			parentAccount: "Cash In Hand",
			parentAccountId: account("Cash In Hand"),
			isGroup: false,
			rootType: "Asset",
			reportType: "Balance Sheet",
			accountType: "Cash",
		});
		expect(byName("Sales")).toMatchObject({
			rootType: "Income",
			reportType: "Profit and Loss",
			isGroup: false,
		});
		expect(byName("Bank Accounts")).toMatchObject({ isGroup: true, accountType: "Bank" });
		// Nigeria's standard tax, as ERPNext's country data has it.
		expect(byName("VAT")).toMatchObject({
			parentAccount: "Duties and Taxes",
			accountType: "Tax",
			taxRate: "5",
		});

		const names = async (doctype: string) =>
			(
				(await http().get(`/masters/${doctype}`).set(auth(admin.token)).expect(200)).body as {
					name: string;
				}[]
			)
				.map((row) => row.name)
				.sort();
		expect(await names("Cost Center")).toEqual(["Main", company.name].sort());
		expect(await names("Warehouse")).toEqual([
			"All Warehouses",
			"Finished Goods",
			"Goods In Transit",
			"Stores",
			"Work In Progress",
		]);
		expect(await names("Item Group")).toEqual([
			"All Item Groups",
			"Consumable",
			"Products",
			"Raw Material",
			"Services",
			"Sub Assemblies",
		]);
		expect(await names("Price List")).toEqual(["Standard Buying", "Standard Selling"]);
		expect(await names("Fiscal Year")).toEqual([String(year)]);
		expect((await names("UOM")).length).toBe(uoms.length);
		expect(await names("Sales Taxes and Charges Template")).toEqual(["Nigeria Tax"]);
		expect(await names("Purchase Taxes and Charges Template")).toEqual(["Nigeria Tax"]);
		expect(await names("Item Tax Template")).toEqual(["Nigeria Tax"]);

		const template = await master(admin, "Sales Taxes and Charges Template").named("Nigeria Tax");
		expect(template.taxes).toEqual([
			expect.objectContaining({ chargeType: "On Net Total", accountHeadId: account("VAT"), rate: "5" }),
		]);
		const fy = await master(admin, "Fiscal Year").named(String(year));
		expect(fy).toMatchObject({ startDate: `${year}-01-01`, endDate: `${year}-12-31` });
	});

	it("2. a new account takes its parent's root type and an optional unique number", async () => {
		const admin = await api.admin();
		const accounts = master(admin, "Account");
		const cashInHand = await accounts.id("Cash In Hand");
		const created = await accounts
			.create({ accountName: "Petty Cash", accountNumber: "1110", parentAccountId: cashInHand })
			.expect(200);
		expect(created.body).toMatchObject({
			name: "1110 - Petty Cash",
			parentAccount: "Cash In Hand",
			rootType: "Asset",
			reportType: "Balance Sheet",
			currency: "NGN",
		});
		const dup = await accounts
			.create({ accountName: "Float", accountNumber: "1110", parentAccountId: cashInHand })
			.expect(400);
		expect(JSON.stringify(dup.body)).toContain("Account Number 1110 already used");
		await accounts
			.create({ accountName: "Petty Cash", accountNumber: "1110", parentAccountId: cashInHand })
			.expect(400);
		await accounts.create({ accountName: "1110 - Petty Cash", parentAccountId: cashInHand }).expect(400);
	});

	it("3. a tree row needs a parent that is a group", async () => {
		const admin = await api.admin();
		await master(admin, "Account").create({ accountName: "Loose" }).expect(400);
		const underLedger = await master(admin, "Account")
			.create({ accountName: "Sub Cash", parentAccountId: await master(admin, "Account").id("Cash") })
			.expect(400);
		expect(JSON.stringify(underLedger.body)).toContain("must be a group");
		await master(admin, "Warehouse")
			.create({ warehouseName: "Shelf", parentWarehouseId: await master(admin, "Warehouse").id("Stores") })
			.expect(400);
		await master(admin, "Item Group")
			.create({ itemGroupName: "Toys", parentItemGroupId: missing })
			.expect(400);
		await master(admin, "Item Group")
			.create({ itemGroupName: "Toys", parentItemGroupId: "Nope" })
			.expect(422);
	});

	it("4. accounts with entries or children keep their kind and cannot be deleted; defaults cannot be deleted", async () => {
		const admin = await api.admin();
		const accounts = master(admin, "Account");
		const account = await ids(admin, "Account");
		await (await cashToSales(admin)).expect(200);

		const cash = await accounts.named("Cash");
		await accounts.update(cash.id, { isGroup: true }).expect(400);
		const used = await accounts.remove(account("Sales")).expect(400);
		expect(used.body.message).toContain("linked with GL Entry");

		await accounts.update(account("Cash In Hand"), { isGroup: false }).expect(400);
		const withChild = await accounts.remove(account("Cash In Hand")).expect(400);
		expect(withChild.body.message).toContain("linked with Account");

		const isDefault = await accounts.remove(account("Round Off")).expect(400);
		expect(isDefault.body.message).toContain("linked with the company settings");

		const spare = await accounts
			.create({ accountName: "Spare", parentAccountId: account("Indirect Expenses") })
			.expect(200);
		await accounts.remove(spare.body.id).expect(200);
		await accounts.get(spare.body.id).expect(404);
	});

	it("5. a group cannot move under its own descendant, and a root cannot be edited", async () => {
		const admin = await api.admin();
		const accounts = master(admin, "Account");
		const account = await ids(admin, "Account");
		await accounts
			.update(account("Current Assets"), { parentAccountId: account("Cash In Hand") })
			.expect(400);
		await accounts.update(account("Equity"), { frozen: true }).expect(400);

		const groups = master(admin, "Item Group");
		await groups
			.create({
				itemGroupName: `Toys ${uniq()}`,
				parentItemGroupId: await groups.id("All Item Groups"),
				isGroup: true,
			})
			.expect(200);
		await groups
			.update(await groups.id("All Item Groups"), { parentItemGroupId: await groups.id("Products") })
			.expect(400);
	});

	it("6. a fiscal year runs one year less a day unless short, and years cannot overlap", async () => {
		const admin = await api.admin();
		const years = master(admin, "Fiscal Year");
		const next = year + 1;
		const wrong = await years
			.create({ year: `${next}`, startDate: `${next}-01-01`, endDate: `${next}-11-30` })
			.expect(400);
		expect(JSON.stringify(wrong.body)).toContain("one year after");
		await years.create({ year: `${next}`, startDate: `${next}-01-01`, endDate: `${next}-12-31` }).expect(200);
		await years
			.create({
				year: `${next + 1} short`,
				startDate: `${next + 1}-01-01`,
				endDate: `${next + 1}-06-30`,
				isShortYear: true,
			})
			.expect(200);
		const overlap = await years
			.create({ year: `${next}-${next + 1}`, startDate: `${next}-07-01`, endDate: `${next + 1}-06-30` })
			.expect(400);
		expect(overlap.body.message).toContain("overlapping");
	});

	it("7. a journal entry posts only to enabled ledger accounts in an open fiscal year; P&L lines get the default cost center", async () => {
		const admin = await api.admin();
		const unknown = await submit(admin, "Journal Entry", {
			postingDate: today(),
			currency: "NGN",
			lines: [
				{ accountId: missing, debit: "1", credit: "0" },
				{ accountId: (await ids(admin, "Account"))("Sales"), debit: "0", credit: "1" },
			],
		}).expect(400);
		expect(unknown.body.message).toContain("Row 1: Account does not exist");
		await (
			await journal(admin, [
				{ account: "Cash In Hand", debit: "1", credit: "0" },
				{ account: "Sales", debit: "0", credit: "1" },
			])
		).expect(400);
		const cashSales = [
			{ account: "Cash", debit: "1", credit: "0" },
			{ account: "Sales", debit: "0", credit: "1" },
		];
		await (await journal(admin, cashSales, `${year + 5}-01-15`)).expect(400);
		const wrongCurrency = await (await journal(admin, cashSales, today(), "USD")).expect(400);
		expect(wrongCurrency.body.message).toContain("company currency NGN");

		const accounts = master(admin, "Account");
		await accounts.update(await accounts.id("Service"), { frozen: true }).expect(200);
		const frozen = await (
			await journal(admin, [
				{ account: "Cash", debit: "1", credit: "0" },
				{ account: "Service", debit: "0", credit: "1" },
			])
		).expect(400);
		expect(frozen.body.message).toContain("frozen");

		const posted = await (await cashToSales(admin, "40.00")).expect(200);
		const rows = await db.query(
			`SELECT a.name AS account, c.name AS "costCenter" FROM gl_entries g
			 JOIN accounts a ON a.id = g."accountId" LEFT JOIN cost_centers c ON c.id = g."costCenterId"
			 WHERE g."companyId" = $1 AND g."voucherNo" = $2 ORDER BY a.name`,
			[admin.companyId, posted.body.name],
		);
		expect(rows).toEqual([
			{ account: "Cash", costCenter: null },
			{ account: "Sales", costCenter: "Main" },
		]);
	});

	it("8. an item gets its stock UOM at 1, a standard rate becomes a selling price, and its stock settings lock once used", async () => {
		const admin = await api.admin();
		const items = master(admin, "Item");
		const uom = await ids(admin, "UOM");
		const group = await ids(admin, "Item Group");
		const base = { itemGroupId: group("Products"), stockUomId: uom("Nos") };
		const code = `ITEM-${uniq()}`;
		const created = await items
			.create({
				itemCode: code,
				// The form sends a blank name as null; it takes the code.
				itemName: null,
				...base,
				uoms: [{ uomId: uom("Box"), conversionFactor: "12" }],
				standardRate: "250.50",
			})
			.expect(200);
		expect(created.body).toMatchObject({
			name: code,
			itemName: code,
			isStockItem: true,
			itemGroup: "Products",
			stockUom: "Nos",
		});
		expect(created.body.uoms).toEqual([
			{ uomId: uom("Nos"), conversionFactor: "1" },
			{ uomId: uom("Box"), conversionFactor: "12" },
		]);
		const prices = (await http().get("/masters/Item Price").set(auth(admin.token)).expect(200)).body;
		expect(prices).toEqual([
			expect.objectContaining({ item: code, priceList: "Standard Selling", uom: "Nos", rate: "250.5" }),
		]);

		await items
			.create({ itemCode: `X-${uniq()}`, ...base, uoms: [{ uomId: uom("Nos"), conversionFactor: "2" }] })
			.expect(400);
		const twice = await items
			.create({
				itemCode: `X-${uniq()}`,
				...base,
				uoms: [
					{ uomId: uom("Box"), conversionFactor: "2" },
					{ uomId: uom("Box"), conversionFactor: "3" },
				],
			})
			.expect(400);
		expect(twice.body.message).toContain("Unit of Measure Box has been entered more than once");
		await items.create({ itemCode: `X-${uniq()}`, ...base, itemGroupId: missing }).expect(400);
		await items
			.create({
				itemCode: `X-${uniq()}`,
				...base,
				defaultWarehouseId: (await ids(admin, "Warehouse"))("All Warehouses"),
			})
			.expect(400);

		await (await receive(admin, created.body.id)).expect(200);
		await items.update(created.body.id, { stockUomId: uom("Box") }).expect(400);
		await items.update(created.body.id, { isStockItem: false }).expect(400);
		await items.update(created.body.id, { itemName: "Renamed" }).expect(200);
		const linked = await items.remove(created.body.id).expect(400);
		expect(linked.body.message).toContain(`Cannot delete Item ${code}`);
	});

	it("9. item prices use one of the item's UOMs, an enabled price list, and are unique per item, list and UOM", async () => {
		const admin = await api.admin();
		const item = await api.stockItem(admin.token);
		const prices = master(admin, "Item Price");
		const list = await ids(admin, "Price List");
		const buying = { itemId: item.id, priceListId: list("Standard Buying") };
		await prices.create({ ...buying, uomId: (await ids(admin, "UOM"))("Box"), rate: "1" }).expect(400);
		const created = await prices.create({ ...buying, rate: "1" }).expect(200);
		expect(created.body).toMatchObject({ item: item.code, priceList: "Standard Buying", uom: "Nos" });
		await prices.create({ ...buying, rate: "2" }).expect(400);
		const lists = master(admin, "Price List");
		await lists.create({ priceListName: "Neither", currency: "NGN" }).expect(400);
		const off = await lists
			.create({ priceListName: "Off", currency: "NGN", selling: true, enabled: false })
			.expect(200);
		await prices.create({ itemId: item.id, priceListId: off.body.id, rate: "1" }).expect(400);
	});

	it("10. a stock entry posts only enabled stock items into enabled ledger warehouses", async () => {
		const admin = await api.admin();
		await (await receive(admin, missing)).expect(400);
		const service = await master(admin, "Item")
			.create({
				itemCode: `SVC-${uniq()}`,
				itemGroupId: (await ids(admin, "Item Group"))("Services"),
				stockUomId: (await ids(admin, "UOM"))("Nos"),
				isStockItem: false,
			})
			.expect(200);
		const notStock = await (await receive(admin, service.body.id)).expect(400);
		expect(notStock.body.message).toContain("not a stock item");
		const item = await api.stockItem(admin.token);
		await (await receive(admin, item.id, "1", "All Warehouses")).expect(400);
	});

	it("11. warehouses with stock keep their kind, cannot be disabled or deleted", async () => {
		const admin = await api.admin();
		const warehouses = master(admin, "Warehouse");
		const created = await warehouses
			.create({ warehouseName: "Shop", parentWarehouseId: await warehouses.id("All Warehouses") })
			.expect(200);
		expect(created.body).toMatchObject({ name: "Shop", parentWarehouse: "All Warehouses" });
		await (await receive(admin, (await api.stockItem(admin.token)).id, "3", "Shop")).expect(200);
		await warehouses.update(created.body.id, { isGroup: true }).expect(400);
		await warehouses.update(created.body.id, { disabled: true }).expect(400);
		await warehouses.remove(created.body.id).expect(400);
	});

	it("12. tax template rows follow ERPNext's row rules, and one template is the default", async () => {
		const admin = await api.admin();
		const templates = master(admin, "Sales Taxes and Charges Template");
		const account = await ids(admin, "Account");
		const row = (extra: object) => ({
			chargeType: "On Net Total",
			accountHeadId: account("VAT"),
			rate: "5",
			...extra,
		});
		const firstPrevious = await templates
			.create({ title: "Bad", taxes: [row({ chargeType: "On Previous Row Total", rowId: 1 })] })
			.expect(400);
		expect(JSON.stringify(firstPrevious.body)).toContain("for first row");
		await templates
			.create({ title: "Bad", taxes: [row({}), row({ chargeType: "On Previous Row Amount", rowId: 2 })] })
			.expect(400);
		await templates
			.create({
				title: "Bad",
				taxes: [row({ chargeType: "Actual", taxAmount: "10", includedInPrintRate: true })],
			})
			.expect(400);
		await templates
			.create({ title: "Bad", taxes: [row({ accountHeadId: account("Duties and Taxes") })] })
			.expect(400);
		await templates.create({ title: "Bad", isDefault: true, disabled: true }).expect(400);

		const ok = await templates
			.create({
				title: "VAT and Freight",
				isDefault: true,
				taxes: [row({}), row({ chargeType: "On Previous Row Total", rowId: 1 })],
			})
			.expect(200);
		expect(ok.body.name).toBe("VAT and Freight");
		expect(ok.body.taxes).toHaveLength(2);
		const second = await templates.create({ title: "Export", isDefault: true }).expect(200);
		expect((await templates.get(ok.body.id).expect(200)).body.isDefault).toBe(false);
		expect(second.body.isDefault).toBe(true);

		await master(admin, "Purchase Taxes and Charges Template")
			.create({ title: "Bad", taxes: [row({ category: "Valuation", includedInPrintRate: true })] })
			.expect(400);
		const vat = await master(admin, "Account").remove(account("VAT")).expect(400);
		expect(vat.body.message).toContain("linked with");
	});

	it("13. item tax templates use tax, income, expense or chargeable accounts, each once", async () => {
		const admin = await api.admin();
		const templates = master(admin, "Item Tax Template");
		const account = await ids(admin, "Account");
		await templates
			.create({ title: "Bad", taxes: [{ taxTypeId: account("Cash"), taxRate: "5" }] })
			.expect(400);
		await templates
			.create({
				title: "Bad",
				taxes: [
					{ taxTypeId: account("VAT"), taxRate: "5" },
					{ taxTypeId: account("VAT"), taxRate: "7" },
				],
			})
			.expect(400);
		await templates
			.create({ title: "Zero", taxes: [{ taxTypeId: account("VAT"), taxRate: "0" }] })
			.expect(200);
	});

	it("14. company defaults must be ledger rows of the company, and the currency locks after the first entry", async () => {
		const admin = await api.admin();
		const company = (await http().get("/company").set(auth(admin.token)).expect(200)).body;
		const put = (body: object) =>
			http()
				.put("/company")
				.set(auth(admin.token))
				.send({ ...company, ...body });
		await put({ defaultCashAccountId: (await ids(admin, "Account"))("Cash In Hand") }).expect(400);
		await put({ costCenterId: (await ids(admin, "Cost Center"))(company.name) }).expect(400);
		await put({ costCenterId: missing }).expect(400);
		const saved = await put({ taxId: "TIN-123", phone: "+234 1 000 0000" }).expect(200);
		expect(saved.body).toMatchObject({ taxId: "TIN-123", name: company.name, abbr: admin.abbr });
		await put({ currency: "USD" }).expect(200);
		await put({ currency: "NGN" }).expect(200);
		await (await cashToSales(admin)).expect(200);
		await put({ currency: "USD" }).expect(400);
	});

	it("15. each master needs its ERPNext module's permission; link options are open to every user", async () => {
		const admin = await api.admin();
		const stockUser = await api.invite(admin.token, [admin.roleId("Stock User")]);
		const salesUser = await api.invite(admin.token, [admin.roleId("Sales User")]);
		const as = (token: string) => ({ ...admin, token });

		await master(as(stockUser.token), "Item")
			.create({
				itemCode: `S-${uniq()}`,
				itemGroupId: (await ids(admin, "Item Group"))("Products"),
				stockUomId: (await ids(admin, "UOM"))("Nos"),
			})
			.expect(200);
		await master(as(stockUser.token), "Customer").create({ customerName: "Nope" }).expect(403);
		const ada = await master(as(salesUser.token), "Customer").create({ customerName: "Ada" }).expect(200);
		await master(as(stockUser.token), "Customer").remove(ada.body.id).expect(403);
		await master(as(stockUser.token), "Account")
			.create({ accountName: "X", parentAccountId: (await ids(admin, "Account"))("Indirect Expenses") })
			.expect(403);
		await http().put("/company").set(auth(stockUser.token)).send({}).expect(403);

		const options = await http()
			.get("/masters/Item Tax Template/options")
			.set(auth(stockUser.token))
			.expect(200);
		expect(options.body).toEqual([{ id: expect.any(String), name: "Nigeria Tax", disabled: false }]);
		await http().get("/masters/Nope").set(auth(admin.token)).expect(404);
		await http().get("/masters/Item/not-an-id").set(auth(admin.token)).expect(422);
	});

	it("16. company isolation: another company's masters are a 404 and cannot be linked", async () => {
		const a = await api.admin();
		const b = await api.admin();
		const gadgets = await master(a, "Item Group")
			.create({
				itemGroupName: "Gadgets",
				parentItemGroupId: await master(a, "Item Group").id("All Item Groups"),
			})
			.expect(200);
		const item = await api.stockItem(a.token);

		await master(b, "Item").get(item.id).expect(404);
		await master(b, "Item").update(item.id, { itemName: "Mine" }).expect(404);
		await master(b, "Item").remove(item.id).expect(404);
		await master(b, "Item")
			.create({
				itemCode: `B-${uniq()}`,
				itemGroupId: gadgets.body.id,
				stockUomId: (await ids(b, "UOM"))("Nos"),
			})
			.expect(400);
		await master(b, "Account")
			.create({ accountName: "Theirs", parentAccountId: await master(a, "Account").id("Cash In Hand") })
			.expect(400);
		await (await receive(b, item.id)).expect(400);
		const listB = (await http().get("/masters/Item").set(auth(b.token)).expect(200)).body as { id: string }[];
		expect(listB.find((row) => row.id === item.id)).toBeUndefined();
	});

	it("17. master changes are audited", async () => {
		const admin = await api.admin();
		const created = await master(admin, "Customer").create({ customerName: "Audited" }).expect(200);
		await master(admin, "Customer").update(created.body.id, { phone: "123" }).expect(200);
		await master(admin, "Customer").remove(created.body.id).expect(200);
		const trail = await http()
			.get("/audit")
			.query({ entityType: "Customer", entityId: created.body.id })
			.set(auth(admin.token))
			.expect(200);
		expect(trail.body.map((row: { action: string }) => row.action)).toEqual(["create", "update", "delete"]);
	});

	it("18. a record can be renamed; everything that links to it follows, and names stay unique", async () => {
		const admin = await api.admin();
		const accounts = master(admin, "Account");
		const cash = await accounts.id("Cash");
		const posted = await (await cashToSales(admin)).expect(200);

		const renamed = await accounts.update(cash, { accountName: "Cash on Hand" }).expect(200);
		expect(renamed.body).toMatchObject({ id: cash, name: "Cash on Hand", accountName: "Cash on Hand" });
		await accounts.update(cash, { accountNumber: "1100" }).expect(200);
		expect((await accounts.get(cash).expect(200)).body.name).toBe("1100 - Cash on Hand");
		const company = (await http().get("/company").set(auth(admin.token)).expect(200)).body;
		expect(company.defaultCashAccountId).toBe(cash);
		const [row] = await db.query(
			`SELECT a.name FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
			 WHERE g."companyId" = $1 AND g."voucherNo" = $2 AND g.debit > 0`,
			[admin.companyId, posted.body.name],
		);
		expect(row.name).toBe("1100 - Cash on Hand");
		await accounts.update(cash, { accountName: "Debtors", accountNumber: null }).expect(400);

		const item = await api.stockItem(admin.token);
		await (await receive(admin, item.id)).expect(200);
		const items = master(admin, "Item");
		await items.update(item.id, { itemCode: "PEN-001" }).expect(200);
		expect((await items.get(item.id).expect(200)).body).toMatchObject({
			name: "PEN-001",
			itemName: item.code,
		});
		const stores = master(admin, "Warehouse");
		await stores.update(await stores.id("Stores"), { warehouseName: "Main Store" }).expect(200);
		const children = (await http().get("/masters/Warehouse").set(auth(admin.token)).expect(200)).body as {
			name: string;
			parentWarehouse: string;
		}[];
		expect(children.find((w) => w.name === "Main Store")?.parentWarehouse).toBe("All Warehouses");
		await (await receive(admin, item.id, "1", "Main Store")).expect(200);
	});
});

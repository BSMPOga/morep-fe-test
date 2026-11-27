import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Assets: categories, assets bought on purchase invoices, depreciation schedules and posting, scrap and restore, sale
// on a sales invoice, movements, repairs and maintenance. Scenario numbers match docs/modules/assets.md. Postings use
// last year (its fiscal year is created here), so every date is in the past.
const Y = new Date().getUTCFullYear() - 1;
const d = (monthDay: string) => `${Y}-${monthDay}`;
const today = () => new Date().toISOString().slice(0, 10);
const daysFromToday = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

describe("assets (e2e)", () => {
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

	const http = () => api.http();

	const master = async (token: string, doctype: string, body: object) =>
		(await http().post(`/masters/${doctype}`).set(auth(token)).send(body).expect(200)).body as {
			id: string;
			name: string;
			[key: string]: unknown;
		};

	async function setup() {
		const admin = await api.admin();
		const token = admin.token;
		const [account, location, group, uom] = await Promise.all([
			api.ids(token, "Account"),
			api.ids(token, "Location"),
			api.ids(token, "Item Group"),
			api.ids(token, "UOM"),
		]);
		await master(token, "Fiscal Year", { year: String(Y), startDate: d("01-01"), endDate: d("12-31") });
		const head = await master(token, "Location", {
			locationName: "Head Office",
			parentLocationId: location("All Locations"),
		});
		const branch = await master(token, "Location", {
			locationName: "Branch",
			parentLocationId: location("All Locations"),
		});
		const category = await master(token, "Asset Category", {
			assetCategoryName: `Computers ${uniq()}`,
			fixedAssetAccountId: account("Office Equipment"),
			depreciationMethod: "Straight Line",
			totalNumberOfDepreciations: 12,
			frequencyOfDepreciation: 1,
		});
		const item = await master(token, "Item", {
			itemCode: `LAPTOP-${uniq()}`,
			itemGroupId: group("Products"),
			stockUomId: uom("Nos"),
			isStockItem: false,
			isFixedAsset: true,
			assetCategoryId: category.id,
		});
		const service = await master(token, "Item", {
			itemCode: `REPAIR-${uniq()}`,
			itemGroupId: group("Services"),
			stockUomId: uom("Nos"),
			isStockItem: false,
		});
		return { admin, token, account, group, uom, head: head.id, branch: branch.id, category, item, service };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	const doc = (token: string, doctype: string) => ({
		create: async () =>
			(await http().post(`/documents/${doctype}`).set(auth(token)).expect(200)).body.name as string,
		save: (name: string, body: object) =>
			http().put(`/documents/${doctype}/${name}`).set(auth(token)).send(body),
		get: (name: string) => http().get(`/documents/${doctype}/${name}`).set(auth(token)),
		submit: (name: string) => http().post(`/documents/${doctype}/${name}/submit`).set(auth(token)),
		cancel: (name: string) => http().post(`/documents/${doctype}/${name}/cancel`).set(auth(token)),
		action: (name: string, action: string, body: object = {}) =>
			http().post(`/documents/${doctype}/${name}/${action}`).set(auth(token)).send(body),
		from: (source: string, name: string, body: object = {}) =>
			http().post(`/documents/${doctype}/from/${source}/${name}`).set(auth(token)).send(body),
	});

	async function draft(token: string, doctype: string, body: object) {
		const docs = doc(token, doctype);
		const name = await docs.create();
		await docs.save(name, body).expect(200);
		return name;
	}

	async function submitted(token: string, doctype: string, body: object) {
		const name = await draft(token, doctype, body);
		return (await doc(token, doctype).submit(name).expect(200)).body;
	}

	// A laptop worth 12,000, straight line over 12 months from 1 January last year: 1,000 a month.
	const assetBody = (ctx: Ctx, extra: object = {}) => ({
		itemId: ctx.item.id,
		locationId: ctx.head,
		purchaseDate: d("01-01"),
		availableForUseDate: d("01-01"),
		netPurchaseAmount: "12000",
		calculateDepreciation: true,
		depreciationMethod: "Straight Line",
		totalNumberOfDepreciations: 12,
		frequencyOfDepreciation: 1,
		depreciationStartDate: d("01-31"),
		...extra,
	});

	const asset = async (ctx: Ctx, extra: object = {}) => submitted(ctx.token, "Asset", assetBody(ctx, extra));

	const postDepreciation = (token: string, date: string) =>
		http().post("/assets/post-depreciation").set(auth(token)).send({ date });

	const schedule = (body: { payload: { schedules: Record<string, string>[] } }) =>
		body.payload.schedules.map((row) => [
			row.scheduleDate,
			Number(row.depreciationAmount).toFixed(2),
			Number(row.accumulatedDepreciationAmount).toFixed(2),
		]);

	async function gl(companyId: string, voucherNo: string) {
		const rows = await db.query(
			`SELECT a.name AS account, to_char(g.debit, 'FM999999990.00') AS debit, to_char(g.credit, 'FM999999990.00') AS credit,
			 c.name AS "costCenter", g."againstVoucherNo" AS against
			 FROM gl_entries g JOIN accounts a ON a.id = g."accountId" LEFT JOIN cost_centers c ON c.id = g."costCenterId"
			 WHERE g."companyId" = $1 AND g."voucherNo" = $2 AND NOT g."isReversal" ORDER BY a.name`,
			[companyId, voucherNo],
		);
		const [sums] = await db.query(
			`SELECT SUM(debit)::text AS debit, SUM(credit)::text AS credit FROM gl_entries
			 WHERE "companyId" = $1 AND "voucherNo" = $2 AND NOT "isReversal"`,
			[companyId, voucherNo],
		);
		expect(sums.debit).toBe(sums.credit);
		return rows;
	}

	// Debit less credit on an account, over every voucher (reversals included).
	const balance = async (companyId: string, account: string) =>
		(
			await db.query(
				`SELECT to_char(COALESCE(SUM(g.debit - g.credit), 0), 'FM999999990.00') AS net FROM gl_entries g
				 JOIN accounts a ON a.id = g."accountId" WHERE g."companyId" = $1 AND a.name = $2`,
				[companyId, account],
			)
		)[0].net as string;

	const reversed = async (companyId: string, voucherNo: string) =>
		(
			await db.query(
				`SELECT COUNT(*)::int AS n FROM gl_entries WHERE "companyId" = $1 AND "voucherNo" = $2 AND "isReversal"`,
				[companyId, voucherNo],
			)
		)[0].n > 0;

	const status = async (ctx: Ctx, name: string) =>
		(await doc(ctx.token, "Asset").get(name).expect(200)).body.payload.status as string;

	it("1. registration seeds the asset accounts and a root location; categories and items are checked", async () => {
		const ctx = await setup();
		const company = (await http().get("/company").set(auth(ctx.token)).expect(200)).body;
		const accounts = (await http().get("/masters/Account").set(auth(ctx.token)).expect(200)).body as {
			id: string;
			name: string;
		}[];
		const name = (id: string) => accounts.find((row) => row.id === id)?.name;
		expect({
			accumulated: name(company.accumulatedDepreciationAccountId),
			expense: name(company.depreciationExpenseAccountId),
			disposal: name(company.disposalAccountId),
		}).toEqual({
			accumulated: "Accumulated Depreciation",
			expense: "Depreciation",
			disposal: "Gain/Loss on Asset Disposal",
		});
		expect(company.depreciationCostCenterId).toBe(company.costCenterId);

		const wrongType = await http()
			.post("/masters/Asset Category")
			.set(auth(ctx.token))
			.send({ assetCategoryName: "Bad", fixedAssetAccountId: ctx.account("Cash") })
			.expect(400);
		expect(wrongType.body.message).toMatch(/should be Fixed Asset/);
		const stockAsset = await http()
			.post("/masters/Item")
			.set(auth(ctx.token))
			.send({
				itemCode: `BAD-${uniq()}`,
				itemGroupId: ctx.group("Products"),
				stockUomId: ctx.uom("Nos"),
				isFixedAsset: true,
				assetCategoryId: ctx.category.id,
			})
			.expect(400);
		expect(stockAsset.body.message).toBe("Fixed Asset Item must be a non-stock item.");
		const noCategory = await http()
			.post("/masters/Item")
			.set(auth(ctx.token))
			.send({
				itemCode: `BAD-${uniq()}`,
				itemGroupId: ctx.group("Products"),
				stockUomId: ctx.uom("Nos"),
				isStockItem: false,
				isFixedAsset: true,
			})
			.expect(400);
		expect(noCategory.body.message).toBe("Asset Category is mandatory for Fixed Asset item");
	});

	it("2. a purchase invoice books fixed assets to the category's account, and makes one asset per unit", async () => {
		const ctx = await setup();
		const supplier = await master(ctx.token, "Supplier", { supplierName: `Supplier ${uniq()}` });
		const invoice = await submitted(ctx.token, "Purchase Invoice", {
			supplierId: supplier.id,
			postingDate: d("01-01"),
			items: [{ itemId: ctx.item.id, qty: "2", rate: "50000" }],
		});
		expect(await gl(ctx.admin.companyId, invoice.name)).toEqual([
			expect.objectContaining({ account: "Creditors", debit: "0.00", credit: "100000.00" }),
			expect.objectContaining({ account: "Office Equipment", debit: "100000.00", credit: "0.00" }),
		]);

		const assets = doc(ctx.token, "Asset");
		const first = (await assets.from("Purchase Invoice", invoice.name).expect(200)).body;
		expect(first.payload).toMatchObject({
			itemId: ctx.item.id,
			purchaseInvoiceId: invoice.id,
			netPurchaseAmount: "50000",
			purchaseDate: d("01-01"),
			locationId: ctx.branch,
			calculateDepreciation: true,
			depreciationMethod: "Straight Line",
			totalNumberOfDepreciations: 12,
		});
		const submittedAsset = (await assets.submit(first.name).expect(200)).body;
		expect(submittedAsset.payload.status).toBe("Submitted");
		// The invoice booked the asset; submitting it posts nothing.
		expect(await gl(ctx.admin.companyId, first.name)).toEqual([]);

		// Saved by hand: one unit costs 50,000, and only two were bought.
		const name = await assets.create();
		const body = assetBody(ctx, { purchaseInvoiceId: invoice.id, netPurchaseAmount: "40000" });
		const wrongAmount = await assets.save(name, body).expect(400);
		expect(wrongAmount.body.message).toMatch(/equal to purchase amount of one single Asset/);
		await assets.from("Purchase Invoice", invoice.name).expect(200);
		const third = await assets.from("Purchase Invoice", invoice.name).expect(400);
		expect(third.body.message).toMatch(/no fixed asset left/);
		const tooMany = await assets.save(name, { ...body, netPurchaseAmount: "50000" }).expect(400);
		expect(tooMany.body.message).toMatch(/only 2 of .* were bought/);

		const draftInvoice = await draft(ctx.token, "Purchase Invoice", {
			supplierId: supplier.id,
			postingDate: d("01-01"),
			items: [{ itemId: ctx.item.id, qty: "1", rate: "100" }],
		});
		const draftId = (await doc(ctx.token, "Purchase Invoice").get(draftInvoice).expect(200)).body.id;
		const notSubmitted = await assets.save(name, { ...body, purchaseInvoiceId: draftId }).expect(400);
		expect(notSubmitted.body.message).toMatch(/is in Draft. Submit it before creating the Asset/);
	});

	it("3. schedules match ERPNext: pro-rated straight line, written down value, an existing asset", async () => {
		const ctx = await setup();
		const assets = doc(ctx.token, "Asset");
		const proRated = await draft(ctx.token, "Asset", {
			...assetBody(ctx),
			netPurchaseAmount: "100000",
			purchaseDate: "2030-01-30",
			availableForUseDate: "2030-01-30",
			totalNumberOfDepreciations: 3,
			frequencyOfDepreciation: 12,
			depreciationStartDate: "2030-12-31",
			expectedValueAfterUsefulLife: "10000",
		});
		expect(schedule((await assets.get(proRated).expect(200)).body)).toEqual([
			["2030-12-31", "27616.44", "27616.44"],
			["2031-12-31", "30000.00", "57616.44"],
			["2032-12-31", "30000.00", "87616.44"],
			["2033-01-30", "2383.56", "90000.00"],
		]);

		const wdv = await draft(ctx.token, "Asset", {
			...assetBody(ctx),
			netPurchaseAmount: "100000",
			purchaseDate: "2030-01-01",
			availableForUseDate: "2030-06-06",
			depreciationMethod: "Written Down Value",
			totalNumberOfDepreciations: 3,
			frequencyOfDepreciation: 12,
			depreciationStartDate: "2030-12-31",
			expectedValueAfterUsefulLife: "12500",
		});
		const wdvBody = (await assets.get(wdv).expect(200)).body;
		expect(wdvBody.payload.rateOfDepreciation).toBe("50");
		expect(schedule(wdvBody)).toEqual([
			["2030-12-31", "28630.14", "28630.14"],
			["2031-12-31", "35684.93", "64315.07"],
			["2032-12-31", "17842.46", "82157.53"],
			["2033-06-06", "5342.47", "87500.00"],
		]);

		const existing = await draft(ctx.token, "Asset", {
			...assetBody(ctx),
			isExistingAsset: true,
			netPurchaseAmount: "60000",
			purchaseDate: "2020-04-01",
			availableForUseDate: "2020-04-01",
			openingAccumulatedDepreciation: "24000",
			openingNumberOfBookedDepreciations: 2,
			totalNumberOfDepreciations: 5,
			frequencyOfDepreciation: 12,
			depreciationStartDate: "2023-03-31",
		});
		const existingBody = (await assets.get(existing).expect(200)).body;
		expect(existingBody.payload.valueAfterDepreciation).toBe("36000");
		expect(schedule(existingBody)).toEqual([
			["2023-03-31", "12000.00", "36000.00"],
			["2024-03-31", "12000.00", "48000.00"],
			["2025-03-31", "12000.00", "60000.00"],
		]);
	});

	it("4. due depreciation posts one balanced voucher per row, once", async () => {
		const ctx = await setup();
		const laptop = await asset(ctx);
		expect(schedule(laptop)).toHaveLength(12);
		const run = (await postDepreciation(ctx.token, d("03-31")).expect(200)).body;
		expect(run).toEqual({ posted: 3, failed: [] });
		const body = (await doc(ctx.token, "Asset").get(laptop.name).expect(200)).body;
		expect(body.payload).toMatchObject({ valueAfterDepreciation: "9000", status: "Partially Depreciated" });
		const vouchers = body.payload.schedules.slice(0, 3).map((row: { voucherNo: string }) => row.voucherNo);
		expect(vouchers.every(Boolean)).toBe(true);
		expect(body.payload.schedules[3].voucherNo).toBeNull();
		expect(await gl(ctx.admin.companyId, vouchers[0])).toEqual([
			{
				account: "Accumulated Depreciation",
				debit: "0.00",
				credit: "1000.00",
				costCenter: "Main",
				against: laptop.name,
			},
			{ account: "Depreciation", debit: "1000.00", credit: "0.00", costCenter: "Main", against: laptop.name },
		]);
		// Each row is posted by a submitted Journal Entry of type Depreciation Entry, as in ERPNext.
		const journal = (await doc(ctx.token, "Journal Entry").get(vouchers[0]).expect(200)).body;
		expect(journal).toMatchObject({
			docstatus: 1,
			payload: { voucherType: "Depreciation Entry", postingDate: d("01-31") },
		});
		expect(journal.payload.lines).toHaveLength(2);
		expect((await postDepreciation(ctx.token, d("03-31")).expect(200)).body).toEqual({
			posted: 0,
			failed: [],
		});
		expect(await balance(ctx.admin.companyId, "Accumulated Depreciation")).toBe("-3000.00");
	});

	it("5. scrapping posts the part-month's depreciation and the loss; restoring undoes both", async () => {
		const ctx = await setup();
		const laptop = await asset(ctx);
		await postDepreciation(ctx.token, d("03-31")).expect(200);
		const assets = doc(ctx.token, "Asset");
		const future = await assets.action(laptop.name, "scrap", { date: daysFromToday(2) }).expect(400);
		expect(future.body.message).toBe("Future date is not allowed");
		const early = await assets.action(laptop.name, "scrap", { date: d("03-15") }).expect(400);
		expect(early.body.message).toBe("Asset cannot be scrapped before the last depreciation entry.");

		const scrapped = (await assets.action(laptop.name, "scrap", { date: d("04-15") }).expect(200)).body;
		expect(scrapped.payload).toMatchObject({
			status: "Scrapped",
			disposalDate: d("04-15"),
			valueAfterDepreciation: "8500",
		});
		// 1,000 for April × 15 of its 30 days.
		const partMonth = scrapped.payload.schedules[3];
		expect(partMonth).toMatchObject({ scheduleDate: d("04-15"), depreciationAmount: "500" });
		expect(scrapped.payload.schedules).toHaveLength(4);
		expect(await gl(ctx.admin.companyId, scrapped.payload.scrapVoucherNo)).toEqual([
			expect.objectContaining({ account: "Accumulated Depreciation", debit: "3500.00", credit: "0.00" }),
			expect.objectContaining({ account: "Gain/Loss on Asset Disposal", debit: "8500.00", credit: "0.00" }),
			expect.objectContaining({ account: "Office Equipment", debit: "0.00", credit: "12000.00" }),
		]);
		const again = await assets.action(laptop.name, "scrap", { date: d("04-20") }).expect(400);
		expect(again.body.message).toMatch(/already Scrapped/);
		await assets.cancel(laptop.name).expect(400);
		const scrapJournal = doc(ctx.token, "Journal Entry");
		expect((await scrapJournal.get(scrapped.payload.scrapVoucherNo).expect(200)).body.docstatus).toBe(1);
		const noCancel = await scrapJournal.cancel(scrapped.payload.scrapVoucherNo).expect(400);
		expect(noCancel.body.message).toBe(
			"Journal Entry for Asset scrapping cannot be cancelled. Please restore the Asset.",
		);

		const restored = (await assets.action(laptop.name, "restore").expect(200)).body;
		expect(restored.payload).toMatchObject({
			status: "Partially Depreciated",
			disposalDate: null,
			scrapVoucherNo: null,
			valueAfterDepreciation: "9000",
		});
		expect(await reversed(ctx.admin.companyId, scrapped.payload.scrapVoucherNo)).toBe(true);
		expect(await reversed(ctx.admin.companyId, partMonth.voucherNo)).toBe(true);
		expect((await scrapJournal.get(scrapped.payload.scrapVoucherNo).expect(200)).body.docstatus).toBe(2);
		expect(restored.payload.schedules).toHaveLength(12);
		expect(restored.payload.schedules[3]).toMatchObject({
			scheduleDate: d("04-30"),
			depreciationAmount: "1000",
			voucherNo: null,
		});
		expect(await balance(ctx.admin.companyId, "Accumulated Depreciation")).toBe("-3000.00");
		expect(await balance(ctx.admin.companyId, "Office Equipment")).toBe("0.00");
	});

	it("6. a sales invoice sells an asset at a gain; a credit note or cancelling brings it back", async () => {
		const ctx = await setup();
		const laptop = await asset(ctx);
		await postDepreciation(ctx.token, d("03-31")).expect(200);
		const customer = await master(ctx.token, "Customer", { customerName: `Customer ${uniq()}` });
		const row = { itemId: ctx.item.id, qty: "1", rate: "10000", assetId: laptop.id };
		const invoices = doc(ctx.token, "Sales Invoice");
		const name = await invoices.create();
		const two = await invoices
			.save(name, { customerId: customer.id, postingDate: d("04-15"), items: [{ ...row, qty: "2" }] })
			.expect(400);
		expect(two.body.message).toBe("Row 1: an asset is sold with quantity 1");
		const other = await master(ctx.token, "Item", {
			itemCode: `PHONE-${uniq()}`,
			itemGroupId: ctx.group("Products"),
			stockUomId: ctx.uom("Nos"),
			isStockItem: false,
			isFixedAsset: true,
			assetCategoryId: ctx.category.id,
		});
		const wrongItem = await invoices
			.save(name, { customerId: customer.id, postingDate: d("04-15"), items: [{ ...row, itemId: other.id }] })
			.expect(400);
		expect(wrongItem.body.message).toMatch(/is not of this row's item/);
		await invoices.save(name, { customerId: customer.id, postingDate: d("04-15"), items: [row] }).expect(200);
		await invoices.submit(name).expect(200);

		expect(await status(ctx, laptop.name)).toBe("Sold");
		// Value 9,000 less half of April's 1,000 = 8,500; sold for 10,000: a gain of 1,500.
		expect(await gl(ctx.admin.companyId, name)).toEqual([
			expect.objectContaining({ account: "Accumulated Depreciation", debit: "3500.00", credit: "0.00" }),
			expect.objectContaining({ account: "Debtors", debit: "10000.00", credit: "0.00" }),
			expect.objectContaining({ account: "Gain/Loss on Asset Disposal", debit: "0.00", credit: "1500.00" }),
			expect.objectContaining({ account: "Office Equipment", debit: "0.00", credit: "12000.00" }),
		]);
		await doc(ctx.token, "Asset").cancel(laptop.name).expect(400);

		// A credit note returns it: the disposal comes off on the credit note's date, and April's half month with it.
		const mapped = (await invoices.from("Sales Invoice", name).expect(200)).body;
		expect(mapped.payload.items[0]).toMatchObject({ assetId: laptop.id, qty: "-1" });
		const returnBody = { ...mapped.payload, postingDate: d("05-10"), dueDate: d("05-10") };
		const twoBack = await invoices
			.save(mapped.name, { ...returnBody, items: [{ ...mapped.payload.items[0], qty: "-2" }] })
			.expect(400);
		expect(twoBack.body.message).toMatch(/Row 1: /);
		const early = await invoices.save(mapped.name, { ...returnBody, postingDate: d("04-10") }).expect(400);
		expect(early.body.message).toMatch(/cannot be returned before it was sold/);
		await invoices.save(mapped.name, returnBody).expect(200);
		await invoices.submit(mapped.name).expect(200);
		expect(await gl(ctx.admin.companyId, mapped.name)).toEqual([
			expect.objectContaining({ account: "Accumulated Depreciation", debit: "0.00", credit: "3500.00" }),
			expect.objectContaining({ account: "Debtors", debit: "0.00", credit: "10000.00" }),
			expect.objectContaining({ account: "Gain/Loss on Asset Disposal", debit: "1500.00", credit: "0.00" }),
			expect.objectContaining({ account: "Office Equipment", debit: "12000.00", credit: "0.00" }),
		]);
		const returned = (await doc(ctx.token, "Asset").get(laptop.name).expect(200)).body;
		expect(returned.payload).toMatchObject({
			status: "Partially Depreciated",
			disposalDate: null,
			valueAfterDepreciation: "9000",
		});
		expect(await balance(ctx.admin.companyId, "Office Equipment")).toBe("0.00");
		expect(await balance(ctx.admin.companyId, "Accumulated Depreciation")).toBe("-3000.00");
		expect(await balance(ctx.admin.companyId, "Gain/Loss on Asset Disposal")).toBe("0.00");
		await invoices.cancel(name).expect(400);

		// Cancelling the credit note sells it again on the invoice's date.
		await invoices.cancel(mapped.name).expect(200);
		expect(await status(ctx, laptop.name)).toBe("Sold");
		expect(await balance(ctx.admin.companyId, "Office Equipment")).toBe("-12000.00");
		expect(await balance(ctx.admin.companyId, "Gain/Loss on Asset Disposal")).toBe("-1500.00");

		await invoices.cancel(name).expect(200);
		const back = (await doc(ctx.token, "Asset").get(laptop.name).expect(200)).body;
		expect(back.payload).toMatchObject({ status: "Partially Depreciated", valueAfterDepreciation: "9000" });
		expect(await balance(ctx.admin.companyId, "Office Equipment")).toBe("0.00");
		expect(await balance(ctx.admin.companyId, "Accumulated Depreciation")).toBe("-3000.00");
		expect(await balance(ctx.admin.companyId, "Gain/Loss on Asset Disposal")).toBe("0.00");
	});

	it("7. movements transfer an asset, issue it to an employee and take it back; cancelling restores", async () => {
		const ctx = await setup();
		const laptop = await asset(ctx);
		const employee = await master(ctx.token, "Employee", { firstName: "Ada", lastName: `Okafor ${uniq()}` });
		const placement = async () => {
			const payload = (await doc(ctx.token, "Asset").get(laptop.name).expect(200)).body.payload;
			return { location: payload.locationId, custodian: payload.custodianId };
		};
		const movements = doc(ctx.token, "Asset Movement");
		const receipts = (await http().get("/documents/Asset Movement").set(auth(ctx.token)).expect(200)).body;
		expect(receipts).toEqual(
			expect.arrayContaining([expect.objectContaining({ purpose: "Receipt", status: "Submitted" })]),
		);

		const sameName = await movements.create();
		const same = await movements
			.save(sameName, {
				purpose: "Transfer",
				transactionDate: d("02-01"),
				assets: [{ assetId: laptop.id, targetLocationId: ctx.head }],
			})
			.expect(400);
		expect(same.body.message).toBe("Source and Target Location cannot be same");
		const wrongSource = await movements
			.save(sameName, {
				purpose: "Transfer",
				transactionDate: d("02-01"),
				assets: [{ assetId: laptop.id, sourceLocationId: ctx.branch, targetLocationId: ctx.head }],
			})
			.expect(400);
		expect(wrongSource.body.message).toMatch(/does not belong to that source location/);

		await submitted(ctx.token, "Asset Movement", {
			purpose: "Transfer",
			transactionDate: d("02-01"),
			assets: [{ assetId: laptop.id, targetLocationId: ctx.branch }],
		});
		expect(await placement()).toEqual({ location: ctx.branch, custodian: null });
		await submitted(ctx.token, "Asset Movement", {
			purpose: "Issue",
			transactionDate: d("02-02"),
			assets: [{ assetId: laptop.id, toEmployeeId: employee.id }],
		});
		expect(await placement()).toEqual({ location: ctx.branch, custodian: employee.id });
		const back = await submitted(ctx.token, "Asset Movement", {
			purpose: "Receipt",
			transactionDate: d("02-03"),
			assets: [{ assetId: laptop.id, fromEmployeeId: employee.id, targetLocationId: ctx.head }],
		});
		expect(await placement()).toEqual({ location: ctx.head, custodian: null });

		const earlier = await movements
			.save(sameName, {
				purpose: "Transfer",
				transactionDate: d("02-02"),
				assets: [{ assetId: laptop.id, targetLocationId: ctx.branch }],
			})
			.expect(400);
		expect(earlier.body.message).toBe("Transaction date can't be earlier than previous movement date");

		await movements.cancel(back.name).expect(200);
		expect(await placement()).toEqual({ location: ctx.branch, custodian: employee.id });
	});

	it("8. a capitalized repair adds its cost to the asset and its schedule; cancelling takes it off", async () => {
		const ctx = await setup();
		const laptop = await asset(ctx);
		const supplier = await master(ctx.token, "Supplier", { supplierName: `Supplier ${uniq()}` });
		const bill = await submitted(ctx.token, "Purchase Invoice", {
			supplierId: supplier.id,
			postingDate: d("02-10"),
			items: [
				{
					itemId: ctx.service.id,
					qty: "1",
					rate: "2400",
					expenseAccountId: ctx.account("Office Maintenance Expenses"),
				},
			],
		});
		const repairs = doc(ctx.token, "Asset Repair");
		const invoiceRow = {
			purchaseInvoiceId: bill.id,
			expenseAccountId: ctx.account("Office Maintenance Expenses"),
			repairCost: "2400",
		};
		const name = await draft(ctx.token, "Asset Repair", {
			assetId: laptop.id,
			failureDate: d("02-10"),
			capitalizeRepairCost: true,
			invoices: [invoiceRow],
		});
		expect(await status(ctx, laptop.name)).toBe("Out of Order");
		const pending = await repairs.submit(name).expect(400);
		expect(pending.body.message).toBe("Only an Asset Repair with Repair Status Completed can be submitted.");
		const wrongAccount = await repairs
			.save(name, {
				assetId: laptop.id,
				failureDate: d("02-10"),
				invoices: [{ ...invoiceRow, expenseAccountId: ctx.account("Cash") }],
			})
			.expect(400);
		expect(wrongAccount.body.message).toMatch(/Only expense accounts from non-stock items are allowed/);
		await repairs
			.save(name, {
				assetId: laptop.id,
				failureDate: d("02-10"),
				repairStatus: "Completed",
				completionDate: d("02-12"),
				capitalizeRepairCost: true,
				invoices: [invoiceRow],
			})
			.expect(200);
		const done = (await repairs.submit(name).expect(200)).body;
		expect(done.payload.status).toBe("Completed");
		expect(await gl(ctx.admin.companyId, name)).toEqual([
			expect.objectContaining({ account: "Office Equipment", debit: "2400.00", credit: "0.00" }),
			expect.objectContaining({ account: "Office Maintenance Expenses", debit: "0.00", credit: "2400.00" }),
		]);
		const repaired = (await doc(ctx.token, "Asset").get(laptop.name).expect(200)).body.payload;
		expect(repaired).toMatchObject({
			status: "Submitted",
			totalAssetCost: "14400",
			valueAfterDepreciation: "14400",
		});
		// Nothing was posted yet, so the whole schedule spreads 14,400 over the 12 months.
		expect(repaired.schedules[0].depreciationAmount).toBe("1200");
		expect(repaired.schedules.at(-1).accumulatedDepreciationAmount).toBe("14400");

		const second = await draft(ctx.token, "Asset Repair", {
			assetId: laptop.id,
			failureDate: d("03-01"),
			repairStatus: "Completed",
			completionDate: d("03-02"),
			invoices: [{ ...invoiceRow, repairCost: "0" }],
		});
		const overdrawn = await repairs
			.save(second, {
				assetId: laptop.id,
				failureDate: d("03-01"),
				repairStatus: "Completed",
				completionDate: d("03-02"),
				invoices: [{ ...invoiceRow, repairCost: "100" }],
			})
			.expect(400);
		expect(overdrawn.body.message).toMatch(/exceeds available amount 0.00/);

		await repairs.cancel(name).expect(200);
		const after = (await doc(ctx.token, "Asset").get(laptop.name).expect(200)).body.payload;
		expect(after).toMatchObject({ totalAssetCost: "12000", valueAfterDepreciation: "12000" });
		expect(after.schedules[0].depreciationAmount).toBe("1000");
		expect(await reversed(ctx.admin.companyId, name)).toBe(true);
	});

	it("9. maintenance: a team's monthly task keeps one open log; completing it moves the due date on", async () => {
		const ctx = await setup();
		const laptop = await asset(ctx, { maintenanceRequired: true });
		const users = (await http().get("/users").set(auth(ctx.token)).expect(200)).body as {
			id: string;
			email: string;
		}[];
		const me = users.find((user) => user.email === ctx.admin.email)!.id;
		const team = await master(ctx.token, "Asset Maintenance Team", {
			maintenanceTeamName: `Team ${uniq()}`,
			maintenanceManagerId: me,
			members: [{ userId: me, roleId: ctx.admin.roleId("System Manager") }],
		});
		const outsider = await api.invite(ctx.token, [ctx.admin.roleId("Accounts User")]);
		const outsiderId = (await http().get("/users").set(auth(ctx.token)).expect(200)).body.find(
			(user: { email: string }) => user.email === outsider.email,
		).id;
		const start = daysFromToday(-40);
		const task = { maintenanceTask: "Clean fans", periodicity: "Monthly", startDate: start, assignToId: me };
		const refused = await http()
			.post("/masters/Asset Maintenance")
			.set(auth(ctx.token))
			.send({
				assetId: laptop.id,
				assetMaintenanceTeamId: team.id,
				tasks: [{ ...task, assignToId: outsiderId }],
			})
			.expect(400);
		expect(refused.body.message).toMatch(/not a member of the maintenance team/);
		const plan = await master(ctx.token, "Asset Maintenance", {
			assetId: laptop.id,
			assetMaintenanceTeamId: team.id,
			tasks: [task],
		});
		expect(plan.name).toBe(laptop.name);
		const savedTask = (plan.tasks as { id: string; nextDueDate: string; maintenanceStatus: string }[])[0];
		expect(savedTask).toMatchObject({ maintenanceStatus: "Overdue" });

		const openLogs = async () =>
			(
				(await http().get("/documents/Asset Maintenance Log").set(auth(ctx.token)).expect(200)).body as {
					name: string;
					status: string;
					assetName: string;
					docstatus: number;
				}[]
			).filter((log) => log.docstatus === 0);
		const [log] = await openLogs();
		expect(log).toMatchObject({ status: "Overdue", assetName: laptop.payload.assetName });
		expect(await status(ctx, laptop.name)).toBe("In Maintenance");

		const logs = doc(ctx.token, "Asset Maintenance Log");
		const body = { assetMaintenanceId: plan.id, taskId: savedTask.id };
		await logs.submit(log.name).expect(400);
		await logs
			.save(log.name, { ...body, maintenanceStatus: "Completed", completionDate: today() })
			.expect(200);
		await logs.submit(log.name).expect(200);
		const after = (await http().get(`/masters/Asset Maintenance/${plan.id}`).set(auth(ctx.token)).expect(200))
			.body;
		expect(after.tasks[0]).toMatchObject({
			id: savedTask.id,
			lastCompletionDate: today(),
			maintenanceStatus: "Planned",
		});
		const [next] = await openLogs();
		expect(next.name).not.toBe(log.name);
		expect(next.status).toBe("Planned");
		expect(await status(ctx, laptop.name)).toBe("Submitted");
	});

	it("10. cancelling an asset reverses its depreciation and its movements", async () => {
		const ctx = await setup();
		const laptop = await asset(ctx);
		await postDepreciation(ctx.token, d("02-28")).expect(200);
		const cancelled = (await doc(ctx.token, "Asset").cancel(laptop.name).expect(200)).body;
		expect(cancelled.payload.status).toBe("Cancelled");
		expect(await balance(ctx.admin.companyId, "Accumulated Depreciation")).toBe("0.00");
		expect(await balance(ctx.admin.companyId, "Depreciation")).toBe("0.00");
		const movements = (await http().get("/documents/Asset Movement").set(auth(ctx.token)).expect(200)).body;
		expect(movements.map((row: { status: string }) => row.status)).toEqual(["Cancelled"]);
		const amended = (await doc(ctx.token, "Asset").action(laptop.name, "amend").expect(200)).body;
		expect(amended.payload).toMatchObject({ status: "Draft", valueAfterDepreciation: "12000" });
		expect(amended.payload.schedules.every((row: { voucherNo: string | null }) => !row.voucherNo)).toBe(true);
	});

	it("14. a value adjustment revalues an asset by a Journal Entry and re-works its schedule; cancelling undoes it", async () => {
		const ctx = await setup();
		const laptop = await asset(ctx);
		await postDepreciation(ctx.token, d("06-30")).expect(200);
		const adjustments = doc(ctx.token, "Asset Value Adjustment");
		const body = {
			assetId: laptop.id,
			date: d("07-01"),
			newAssetValue: "3000",
			differenceAccountId: ctx.account("Depreciation"),
		};
		const name = await adjustments.create();
		const early = await adjustments.save(name, { ...body, date: d("06-15") }).expect(400);
		expect(early.body.message).toBe(
			`Asset Value Adjustment cannot be posted before the last depreciation entry dated ${d("06-30")}`,
		);
		const same = await adjustments.save(name, { ...body, newAssetValue: "6000" }).expect(400);
		expect(same.body.message).toBe("New Asset Value is the same as the current asset value");
		const saved = (await adjustments.save(name, body).expect(200)).body;
		expect(saved.payload).toMatchObject({ currentAssetValue: "6000", differenceAmount: "-3000" });

		// An impairment of 3,000: the remaining 6 months depreciate 3,000, 500 a month.
		const submitted = (await adjustments.submit(name).expect(200)).body;
		const journal = submitted.payload.journalEntry as string;
		expect(await gl(ctx.admin.companyId, journal)).toEqual([
			expect.objectContaining({
				account: "Depreciation",
				debit: "3000.00",
				credit: "0.00",
				costCenter: "Main",
			}),
			expect.objectContaining({ account: "Office Equipment", debit: "0.00", credit: "3000.00" }),
		]);
		const adjusted = (await doc(ctx.token, "Asset").get(laptop.name).expect(200)).body;
		expect(adjusted.payload).toMatchObject({ valueAfterDepreciation: "3000", totalAssetCost: "9000" });
		expect(schedule(adjusted).slice(6)).toEqual([
			[d("07-31"), "500.00", "6500.00"],
			[d("08-31"), "500.00", "7000.00"],
			[d("09-30"), "500.00", "7500.00"],
			[d("10-31"), "500.00", "8000.00"],
			[d("11-30"), "500.00", "8500.00"],
			[d("12-31"), "500.00", "9000.00"],
		]);
		const noCancel = await doc(ctx.token, "Journal Entry").cancel(journal).expect(400);
		expect(noCancel.body.message).toMatch(/linked with the submitted Asset Value Adjustment/);

		await adjustments.cancel(name).expect(200);
		const back = (await doc(ctx.token, "Asset").get(laptop.name).expect(200)).body;
		expect(back.payload).toMatchObject({ valueAfterDepreciation: "6000", totalAssetCost: "12000" });
		expect(schedule(back)[6]).toEqual([d("07-31"), "1000.00", "7000.00"]);
		expect(await balance(ctx.admin.companyId, "Office Equipment")).toBe("0.00");
		expect((await doc(ctx.token, "Journal Entry").get(journal).expect(200)).body.docstatus).toBe(2);
	});

	it("15. cancelling a Depreciation Entry by hand gives its row back; one cannot be typed in", async () => {
		const ctx = await setup();
		const laptop = await asset(ctx);
		await postDepreciation(ctx.token, d("02-28")).expect(200);
		const before = (await doc(ctx.token, "Asset").get(laptop.name).expect(200)).body;
		const february = before.payload.schedules[1].voucherNo as string;
		const journals = doc(ctx.token, "Journal Entry");
		await journals.cancel(february).expect(200);
		const after = (await doc(ctx.token, "Asset").get(laptop.name).expect(200)).body;
		expect(after.payload.schedules[1].voucherNo).toBeNull();
		expect(after.payload.valueAfterDepreciation).toBe("11000");
		expect(await balance(ctx.admin.companyId, "Accumulated Depreciation")).toBe("-1000.00");
		expect((await postDepreciation(ctx.token, d("02-28")).expect(200)).body.posted).toBe(1);

		const amended = (await journals.action(february, "amend").expect(200)).body;
		const refused = await journals.submit(amended.name).expect(400);
		expect(refused.body.message).toBe(
			"Depreciation Entries are posted by assets and cannot be submitted by hand",
		);
	});

	it("11. validations", async () => {
		const ctx = await setup();
		const assets = doc(ctx.token, "Asset");
		const name = await assets.create();
		const refuse = async (body: object, message: string | RegExp) => {
			const res = await assets.save(name, { ...assetBody(ctx), ...body }).expect(400);
			expect(res.body.message).toMatch(message);
		};
		const stock = await api.stockItem(ctx.token);
		await refuse({ itemId: stock.id }, /must be a Fixed Asset Item/);
		await refuse({ purchaseDate: d("02-01") }, "Available-for-use Date should be after purchase date");
		await refuse(
			{ expectedValueAfterUsefulLife: "12000" },
			"Expected Value After Useful Life must be less than Net Purchase Amount",
		);
		await refuse(
			{ availableForUseDate: d("02-15") },
			"Depreciation Start Date cannot be before Available-for-use Date",
		);
		await refuse({ depreciationMethod: "Written Down Value" }, /Set a Rate of Depreciation/);
		const land = await master(ctx.token, "Asset Category", {
			assetCategoryName: `Land ${uniq()}`,
			fixedAssetAccountId: ctx.account("Buildings"),
			nonDepreciableCategory: true,
		});
		await refuse({ assetCategoryId: land.id }, /marked as non-depreciable/);
		await refuse(
			{ isExistingAsset: true, openingAccumulatedDepreciation: "1000" },
			"Please set opening number of booked depreciations",
		);
		const malformed = await assets.save(name, { ...assetBody(ctx), netPurchaseAmount: "abc" }).expect(422);
		expect(malformed.body.errors[0].field).toBe("netPurchaseAmount");
		await assets.save(name, assetBody(ctx, { calculateDepreciation: false })).expect(200);
		expect((await assets.get(name).expect(200)).body.payload.schedules).toEqual([]);
	});

	it("12. permissions: a Stock User cannot keep assets; an Accounts User can, and can pick users and roles", async () => {
		const ctx = await setup();
		const stockUser = await api.invite(ctx.token, [ctx.admin.roleId("Stock User")]);
		await http().post("/documents/Asset").set(auth(stockUser.token)).expect(403);
		await postDepreciation(stockUser.token, d("01-31")).expect(403);
		const accountsUser = await api.invite(ctx.token, [ctx.admin.roleId("Accounts User")]);
		// Pickers on a maintenance team list the company's users and roles without core rights.
		await http().get("/users").set(auth(accountsUser.token)).expect(403);
		const users = (await http().get("/users/options").set(auth(accountsUser.token)).expect(200)).body;
		expect(users).toEqual(expect.arrayContaining([{ id: expect.any(String), name: "Ada Lovelace" }]));
		const roles = (await http().get("/roles/options").set(auth(accountsUser.token)).expect(200)).body;
		expect(roles.map((role: { name: string }) => role.name)).toContain("Asset Manager");
		const asset = await submitted(accountsUser.token, "Asset", assetBody(ctx));
		expect(asset.payload.status).toBe("Submitted");
		expect((await postDepreciation(accountsUser.token, d("01-31")).expect(200)).body.posted).toBe(1);
	});

	it("13. isolation: company B cannot see or use company A's assets", async () => {
		const a = await setup();
		const b = await setup();
		const laptop = await asset(a);
		await doc(b.token, "Asset").get(laptop.name).expect(404);
		await doc(b.token, "Asset")
			.action(laptop.name, "scrap", { date: d("02-01") })
			.expect(404);
		const name = await doc(b.token, "Asset").create();
		const category = await doc(b.token, "Asset")
			.save(name, assetBody(b, { assetCategoryId: a.category.id }))
			.expect(400);
		expect(category.body.message).toBe("Asset Category does not exist");
		const location = await doc(b.token, "Asset")
			.save(name, assetBody(b, { locationId: a.head }))
			.expect(400);
		expect(location.body.message).toBe("Location does not exist");
		const movement = await doc(b.token, "Asset Movement").create();
		const moved = await doc(b.token, "Asset Movement")
			.save(movement, {
				purpose: "Transfer",
				transactionDate: d("02-01"),
				assets: [{ assetId: laptop.id, targetLocationId: b.branch }],
			})
			.expect(400);
		expect(moved.body.message).toBe("Row 1: Asset does not exist");
		const options = (await http().get("/assets/options").set(auth(b.token)).expect(200)).body;
		expect(options.some((option: { id: string }) => option.id === laptop.id)).toBe(false);
		// The picker's search finds an asset by its ID, and by id for a saved value, only in its own company.
		const found = async (token: string, query: object) =>
			(await http().get("/assets/options").query(query).set(auth(token)).expect(200)).body.map(
				(option: { id: string }) => option.id,
			);
		expect(await found(a.token, { q: laptop.name })).toEqual([laptop.id]);
		expect(await found(a.token, { ids: laptop.id })).toEqual([laptop.id]);
		expect(await found(b.token, { ids: laptop.id })).toEqual([]);
		expect(await found(a.token, { q: "%" })).toEqual([]);
		expect((await postDepreciation(b.token, d("12-31")).expect(200)).body.posted).toBe(0);
		expect(
			(await doc(a.token, "Asset").get(laptop.name).expect(200)).body.payload.schedules[0].voucherNo,
		).toBeNull();
	});
});

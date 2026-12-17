import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import Decimal from "decimal.js";
import { randomUUID } from "node:crypto";
import { DataSource, EntityManager } from "typeorm";
import { AppModule } from "../src/app.module";
import { Company } from "../src/modules/company/entities/company.entity";
import { AuditService } from "../src/modules/platform/audit.service";
import {
	DocumentHandler,
	DocumentLifecycleService,
} from "../src/modules/platform/document-lifecycle.service";
import { GlLedgerService } from "../src/modules/platform/gl-ledger.service";
import { StockLedgerService, StockLine } from "../src/modules/platform/stock-ledger.service";
import { seedCompanyDefaults } from "../src/modules/setup/company-defaults";
import { Item } from "../src/modules/setup/entities/masters.entity";

// Each test makes its own company and items, so nothing needs cleaning up.
const uniq = () => randomUUID().slice(0, 8);
const today = () => new Date().toISOString().slice(0, 10);
const d = (value: number | string) => new Decimal(value);

describe("core ledgers and document lifecycle (e2e)", () => {
	let app: INestApplication;
	let dataSource: DataSource;
	let stock: StockLedgerService;
	let gl: GlLedgerService;
	let lifecycle: DocumentLifecycleService;
	let audit: AuditService;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		dataSource = app.get(DataSource);
		stock = app.get(StockLedgerService);
		gl = app.get(GlLedgerService);
		lifecycle = app.get(DocumentLifecycleService);
		audit = app.get(AuditService);
	});

	afterAll(async () => {
		await app.close();
	});

	// A company with the masters registration seeds, so ledger rows have accounts, items and warehouses to link to.
	async function newCompany(): Promise<string> {
		return dataSource.transaction(async (m) => {
			const company = await m.save(Company, { name: `Co ${uniq()}`, country: "NG", currency: "NGN" });
			await seedCompanyDefaults(m, company);
			return company.id;
		});
	}

	// A user of the company to act as: documents record who created them.
	const userIn = async (companyId: string): Promise<string> =>
		(
			await dataSource.query(
				`INSERT INTO users ("companyId", email, "passwordHash") VALUES ($1, $2, 'x') RETURNING id`,
				[companyId, `actor-${uniq()}@acme.test`],
			)
		)[0].id;

	const idOf = async (table: string, companyId: string, name: string): Promise<string> =>
		(
			await dataSource.query(`SELECT id FROM ${table} WHERE "companyId" = $1 AND name = $2`, [
				companyId,
				name,
			])
		)[0].id;

	// A new stock item and the Stores warehouse of the company.
	async function stockSetup(companyId: string): Promise<{ item: string; WH: string }> {
		const item = await dataSource.getRepository(Item).save({
			companyId,
			name: `ITEM-${uniq()}`,
			itemName: "Test item",
			itemGroupId: await idOf("item_groups", companyId, "Products"),
			stockUomId: await idOf("uoms", companyId, "Nos"),
		});
		return { item: item.id, WH: await idOf("warehouses", companyId, "Stores") };
	}

	const receipt = (itemId: string, warehouseId: string, qty: number, rate: number): StockLine => ({
		itemId,
		warehouseId,
		qty: d(qty),
		rate: d(rate),
	});
	const issue = (itemId: string, warehouseId: string, qty: number): StockLine => ({
		itemId,
		warehouseId,
		qty: d(-qty),
	});

	// Posts straight to the ledger engines with a voucher name the test chooses.
	const postStock = (companyId: string, voucherNo: string, lines: StockLine[], manager?: EntityManager) =>
		stock.post({ companyId, voucherNo, voucherType: "Stock Entry", postingDate: today(), lines }, manager);

	// A document handler that posts stock lines on submit and reverses them on cancel.
	const stockHandler = (companyId: string, lines: StockLine[]): DocumentHandler => ({
		onSubmit: async (m, doc) => {
			await postStock(companyId, doc.name, lines, m);
		},
		onCancel: (m, doc) => stock.reverse(companyId, doc.name, m),
	});

	it("11. FIFO: an issue takes the oldest layers first and carries their exact value", async () => {
		const companyId = await newCompany();
		const { item, WH } = await stockSetup(companyId);
		await postStock(companyId, "R-1", [receipt(item, WH, 10, 5)]);
		await postStock(companyId, "R-2", [receipt(item, WH, 10, 7)]);
		await postStock(companyId, "I-1", [issue(item, WH, 15)]);

		const issueRow = await dataSource.query(
			`SELECT "stockValueDifference"::text AS value, "valuationRate"::text AS rate FROM stock_ledger_entries
			 WHERE "companyId" = $1 AND "voucherNo" = 'I-1'`,
			[companyId],
		);
		expect(issueRow[0].value).toBe("-85.0000");
		expect(issueRow[0].rate).toBe("5.6667");

		const balance = await stock.balance(companyId, item, WH);
		expect(balance.qty.toString()).toBe("5");
		expect(balance.value.toFixed(4)).toBe("35.0000");
	});

	it("12. an issue beyond the balance is rejected and writes nothing", async () => {
		const companyId = await newCompany();
		const { item, WH } = await stockSetup(companyId);
		await postStock(companyId, "R-1", [receipt(item, WH, 4, 2)]);
		await expect(postStock(companyId, "I-1", [issue(item, WH, 5)])).rejects.toThrow("Insufficient stock");
		const balance = await stock.balance(companyId, item, WH);
		expect(balance.qty.toString()).toBe("4");
	});

	it("13. concurrent receipts keep the quantity and value exact", async () => {
		const companyId = await newCompany();
		const { item, WH } = await stockSetup(companyId);
		await Promise.all(
			Array.from({ length: 10 }, (_, i) => postStock(companyId, `R-${i}`, [receipt(item, WH, 1, 2)])),
		);
		const balance = await stock.balance(companyId, item, WH);
		expect(balance.qty.toString()).toBe("10");
		expect(balance.value.toFixed(4)).toBe("20.0000");
	});

	it("14. the stock ledger is append-only, even for the app role", async () => {
		const companyId = await newCompany();
		const { item, WH } = await stockSetup(companyId);
		await postStock(companyId, "R-1", [receipt(item, WH, 1, 1)]);
		await expect(
			dataSource.query(`UPDATE stock_ledger_entries SET "actualQty" = 99 WHERE "companyId" = $1`, [
				companyId,
			]),
		).rejects.toThrow("stock_ledger_entries is append-only");
		await expect(
			dataSource.query(`DELETE FROM stock_ledger_entries WHERE "companyId" = $1`, [companyId]),
		).rejects.toThrow("stock_ledger_entries is append-only");
	});

	it("15. submit posts the ledgers, cancel reverses them, and both are audited", async () => {
		const companyId = await newCompany();
		const { item, WH } = await stockSetup(companyId);
		await postStock(companyId, "R-1", [receipt(item, WH, 10, 5)]);

		const actor = await userIn(companyId);
		const doc = await lifecycle.create(companyId, "Stock Entry", actor);
		const lines = [issue(item, WH, 4)];
		await lifecycle.submit(companyId, "Stock Entry", doc.name, stockHandler(companyId, lines), actor);
		expect((await stock.balance(companyId, item, WH)).qty.toString()).toBe("6");

		await lifecycle.cancel(companyId, "Stock Entry", doc.name, stockHandler(companyId, lines), actor);
		const after = await stock.balance(companyId, item, WH);
		expect(after.qty.toString()).toBe("10");
		expect(after.value.toFixed(4)).toBe("50.0000");

		const trail = await audit.listFor(companyId, "Stock Entry", doc.name);
		expect(trail.map((row) => row.action)).toEqual(["create", "submit", "cancel"]);
		expect(trail.every((row) => row.actorId === actor || row.action === "create")).toBe(true);
	});

	it("16. a document cannot be submitted twice, cancelled as a draft, or amended before cancel", async () => {
		const companyId = await newCompany();
		const { item, WH } = await stockSetup(companyId);
		await postStock(companyId, "R-1", [receipt(item, WH, 10, 5)]);
		const doc = await lifecycle.create(companyId, "Stock Entry");
		const lines = [issue(item, WH, 1)];

		await expect(
			lifecycle.cancel(companyId, "Stock Entry", doc.name, stockHandler(companyId, lines)),
		).rejects.toThrow("is not submitted");
		await lifecycle.submit(companyId, "Stock Entry", doc.name, stockHandler(companyId, lines));
		await expect(
			lifecycle.submit(companyId, "Stock Entry", doc.name, stockHandler(companyId, lines)),
		).rejects.toThrow("is not a draft");
		await expect(lifecycle.amend(companyId, "Stock Entry", doc.name)).rejects.toThrow("Only a cancelled");
	});

	it("17. amend creates a new draft named -1, then -2, linked to the original", async () => {
		const companyId = await newCompany();
		const { item, WH } = await stockSetup(companyId);
		await postStock(companyId, "R-1", [receipt(item, WH, 10, 5)]);
		const doc = await lifecycle.create(companyId, "Stock Entry");
		const lines = [issue(item, WH, 2)];
		await lifecycle.submit(companyId, "Stock Entry", doc.name, stockHandler(companyId, lines));
		await lifecycle.cancel(companyId, "Stock Entry", doc.name, stockHandler(companyId, lines));

		const first = await lifecycle.amend(companyId, "Stock Entry", doc.name);
		expect(first.name).toBe(`${doc.name}-1`);
		expect(first.docstatus).toBe(0);
		expect(first.amendedFrom).toBe(doc.name);

		await lifecycle.submit(companyId, "Stock Entry", first.name, stockHandler(companyId, lines));
		await lifecycle.cancel(companyId, "Stock Entry", first.name, stockHandler(companyId, lines));
		const second = await lifecycle.amend(companyId, "Stock Entry", doc.name);
		expect(second.name).toBe(`${doc.name}-2`);
	});

	it("18. cancelling an issue restores the receipt at the value it consumed", async () => {
		const companyId = await newCompany();
		const { item, WH } = await stockSetup(companyId);
		await postStock(companyId, "R-1", [receipt(item, WH, 10, 5)]);
		const doc = await lifecycle.create(companyId, "Stock Entry");
		const lines = [issue(item, WH, 3)];
		await lifecycle.submit(companyId, "Stock Entry", doc.name, stockHandler(companyId, lines));
		// Balance after the issue: 7 units, value 35 (the 3 issued were worth 15).
		expect((await stock.balance(companyId, item, WH)).value.toFixed(4)).toBe("35.0000");
		await lifecycle.cancel(companyId, "Stock Entry", doc.name, stockHandler(companyId, lines));
		const restored = await stock.balance(companyId, item, WH);
		expect(restored.qty.toString()).toBe("10");
		expect(restored.value.toFixed(4)).toBe("50.0000");
	});

	it("19. a receipt cannot be cancelled once part of it has been issued", async () => {
		const companyId = await newCompany();
		const { item, WH } = await stockSetup(companyId);
		const receiptDoc = await lifecycle.create(companyId, "Stock Entry");
		const receiptLines = [receipt(item, WH, 10, 5)];
		await lifecycle.submit(companyId, "Stock Entry", receiptDoc.name, stockHandler(companyId, receiptLines));

		await postStock(companyId, "I-1", [issue(item, WH, 4)]);

		await expect(
			lifecycle.cancel(companyId, "Stock Entry", receiptDoc.name, stockHandler(companyId, receiptLines)),
		).rejects.toThrow("has been used");
		expect((await stock.balance(companyId, item, WH)).qty.toString()).toBe("6");
	});

	it("20. a submitted journal entry posts GL rows, and cancel reverses them", async () => {
		const companyId = await newCompany();
		const cash = await idOf("accounts", companyId, "Cash");
		const sales = await idOf("accounts", companyId, "Sales");
		const handler: DocumentHandler = {
			onSubmit: (m, doc) =>
				gl
					.post(
						{
							companyId,
							voucherNo: doc.name,
							voucherType: doc.doctype,
							postingDate: today(),
							currency: "NGN",
							lines: [
								{ accountId: cash, debit: d(100), credit: d(0) },
								{ accountId: sales, debit: d(0), credit: d(100) },
							],
						},
						m,
					)
					.then(() => undefined),
			onCancel: (m, doc) => gl.reverse(companyId, doc.name, m),
		};
		const doc = await lifecycle.create(companyId, "Journal Entry");
		await lifecycle.submit(companyId, "Journal Entry", doc.name, handler);
		await lifecycle.cancel(companyId, "Journal Entry", doc.name, handler);

		const net = await dataSource.query(
			`SELECT a.name AS account, SUM("debit" - "credit")::text AS net FROM gl_entries g
			 JOIN accounts a ON a.id = g."accountId"
			 WHERE g."companyId" = $1 AND "voucherNo" = $2 GROUP BY a.name ORDER BY a.name`,
			[companyId, doc.name],
		);
		expect(net).toEqual([
			{ account: "Cash", net: "0.0000" },
			{ account: "Sales", net: "0.0000" },
		]);
	});

	it("21. the audit log is append-only", async () => {
		const companyId = await newCompany();
		const actor = await userIn(companyId);
		const doc = await lifecycle.create(companyId, "Stock Entry", actor);
		await expect(
			dataSource.query(`UPDATE audit_logs SET action = 'tampered' WHERE "companyId" = $1`, [companyId]),
		).rejects.toThrow("audit_logs is append-only");
		await expect(
			dataSource.query(`DELETE FROM audit_logs WHERE "companyId" = $1`, [companyId]),
		).rejects.toThrow("audit_logs is append-only");
		expect(doc.name).toBeTruthy();
	});

	it("22. company isolation: stock in one company is never used by another", async () => {
		const companyA = await newCompany();
		const companyB = await newCompany();
		const { item, WH } = await stockSetup(companyA);
		await postStock(companyA, "R-1", [receipt(item, WH, 10, 5)]);

		await expect(postStock(companyB, "I-1", [issue(item, WH, 1)])).rejects.toThrow("Insufficient stock");
		expect((await stock.balance(companyB, item, WH)).qty.toString()).toBe("0");
		expect((await stock.balance(companyA, item, WH)).qty.toString()).toBe("10");
	});
});

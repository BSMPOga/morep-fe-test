import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth } from "./support/api";

const today = () => new Date().toISOString().slice(0, 10);

describe("document lifecycle over HTTP (e2e)", () => {
	let app: INestApplication;
	let api: Api;
	let dataSource: DataSource;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		api = new Api(app, app.get(MailService));
		dataSource = app.get(DataSource);
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => api.http();
	// A journal body builder for the company's seeded Cash and Sales accounts.
	const journalFor = async (token: string) => {
		const account = await api.ids(token, "Account");
		return (amount = "100.00", credit = "100.00") => ({
			postingDate: today(),
			currency: "NGN",
			lines: [
				{ accountId: account("Cash"), debit: amount, credit: "0" },
				{ accountId: account("Sales"), debit: "0", credit },
			],
		});
	};
	// A stock line in the Stores warehouse.
	// A stock entry body moving qty of the item into Stores (a material receipt at the rate) or, for a negative qty,
	// out of it (a material issue).
	const storesEntry = async (token: string, itemId: string, qty: string, rate?: string) => {
		const stores = (await api.ids(token, "Warehouse"))("Stores");
		const issue = qty.startsWith("-");
		return {
			purpose: issue ? "Material Issue" : "Material Receipt",
			postingDate: today(),
			items: [
				issue
					? { itemId, sWarehouseId: stores, qty: qty.slice(1) }
					: { itemId, tWarehouseId: stores, qty, basicRate: rate },
			],
		};
	};
	const glNet = (companyId: string, voucherNo: string) =>
		dataSource.query(
			`SELECT COALESCE(SUM("debit" - "credit"), 0)::text AS net FROM gl_entries WHERE "companyId" = $1 AND "voucherNo" = $2`,
			[companyId, voucherNo],
		);

	it("a journal entry is saved as a draft, submitted to the GL, cancelled, and amended", async () => {
		const admin = await api.admin();
		const journal = await journalFor(admin.token);
		const companyId = (await http().get("/company").set(auth(admin.token)).expect(200)).body.id;

		const doc = await http().post("/documents/Journal Entry").set(auth(admin.token)).expect(200);
		const name = doc.body.name as string;
		await http().put(`/documents/Journal Entry/${name}`).set(auth(admin.token)).send(journal()).expect(200);

		await http().post(`/documents/Journal Entry/${name}/submit`).set(auth(admin.token)).expect(200);
		expect((await glNet(companyId, name))[0].net).toBe("0.0000");
		const rows = await dataSource.query(
			`SELECT COUNT(*)::int AS n FROM gl_entries WHERE "companyId" = $1 AND "voucherNo" = $2`,
			[companyId, name],
		);
		expect(rows[0].n).toBe(2);

		// A submitted document cannot be edited.
		await http().put(`/documents/Journal Entry/${name}`).set(auth(admin.token)).send(journal()).expect(400);

		await http().post(`/documents/Journal Entry/${name}/cancel`).set(auth(admin.token)).expect(200);
		const cancelled = await http().get(`/documents/Journal Entry/${name}`).set(auth(admin.token)).expect(200);
		expect(cancelled.body.docstatus).toBe(2);

		const amended = await http()
			.post(`/documents/Journal Entry/${name}/amend`)
			.set(auth(admin.token))
			.expect(200);
		expect(amended.body.name).toBe(`${name}-1`);
		// The amendment copies the rows (now typed: parties and references empty, amounts as stored).
		const { lines } = journal();
		expect(amended.body.payload).toMatchObject({
			postingDate: today(),
			voucherType: "Journal Entry",
			lines: [
				{ accountId: lines[0].accountId, debit: "100", credit: "0", partyId: null, referenceId: null },
				{ accountId: lines[1].accountId, debit: "0", credit: "100", partyId: null, referenceId: null },
			],
		});
	});

	it("a malformed amount is refused on save, before anything is stored", async () => {
		const admin = await api.admin();
		const journal = await journalFor(admin.token);
		const doc = await http().post("/documents/Journal Entry").set(auth(admin.token)).expect(200);
		const name = doc.body.name as string;

		await http()
			.put(`/documents/Journal Entry/${name}`)
			.set(auth(admin.token))
			.send(journal("12.34567", "0"))
			.expect(422);
	});

	it("a submit that the ledger refuses leaves the document a draft", async () => {
		const admin = await api.admin();
		const journal = await journalFor(admin.token);
		const doc = await http().post("/documents/Journal Entry").set(auth(admin.token)).expect(200);
		const name = doc.body.name as string;
		// An unbalanced entry is refused on save (as in ERPNext). A Depreciation Entry saves, but only assets may post one.
		await http()
			.put(`/documents/Journal Entry/${name}`)
			.set(auth(admin.token))
			.send(journal("100.00", "90.00"))
			.expect(400);
		await http()
			.put(`/documents/Journal Entry/${name}`)
			.set(auth(admin.token))
			.send({ ...journal(), voucherType: "Depreciation Entry" })
			.expect(200);

		await http().post(`/documents/Journal Entry/${name}/submit`).set(auth(admin.token)).expect(400);
		const after = await http().get(`/documents/Journal Entry/${name}`).set(auth(admin.token)).expect(200);
		expect(after.body.docstatus).toBe(0);
	});

	it("a stock issue beyond the balance is refused at submit, and the draft stays a draft", async () => {
		const admin = await api.admin();
		const doc = await http().post("/documents/Stock Entry").set(auth(admin.token)).expect(200);
		const name = doc.body.name as string;
		const item = await api.stockItem(admin.token);
		const body = await storesEntry(admin.token, item.id, "-5");
		await http().put(`/documents/Stock Entry/${name}`).set(auth(admin.token)).send(body).expect(200);

		await http().post(`/documents/Stock Entry/${name}/submit`).set(auth(admin.token)).expect(400);
		const after = await http().get(`/documents/Stock Entry/${name}`).set(auth(admin.token)).expect(200);
		expect(after.body.docstatus).toBe(0);
	});

	it("a stock receipt submitted over HTTP can be issued and the issue cancelled", async () => {
		const admin = await api.admin();
		const item = await api.stockItem(admin.token);
		const receiptBody = await storesEntry(admin.token, item.id, "10", "5");
		const issueBody = await storesEntry(admin.token, item.id, "-4");

		const receipt = await http().post("/documents/Stock Entry").set(auth(admin.token)).expect(200);
		await http()
			.put(`/documents/Stock Entry/${receipt.body.name}`)
			.set(auth(admin.token))
			.send(receiptBody)
			.expect(200);
		await http()
			.post(`/documents/Stock Entry/${receipt.body.name}/submit`)
			.set(auth(admin.token))
			.expect(200);

		const issue = await http().post("/documents/Stock Entry").set(auth(admin.token)).expect(200);
		await http()
			.put(`/documents/Stock Entry/${issue.body.name}`)
			.set(auth(admin.token))
			.send(issueBody)
			.expect(200);
		await http().post(`/documents/Stock Entry/${issue.body.name}/submit`).set(auth(admin.token)).expect(200);

		await http().post(`/documents/Stock Entry/${issue.body.name}/cancel`).set(auth(admin.token)).expect(200);
		const balance = await dataSource.query(
			`SELECT "qtyAfter"::text AS qty, "valueAfter"::text AS value FROM stock_ledger_entries
			 WHERE "itemId" = $1 ORDER BY id DESC LIMIT 1`,
			[item.id],
		);
		expect(balance[0]).toEqual({ qty: "10.0000", value: "50.0000" });
	});

	it("a user without the module permission is refused, and an unknown doctype is refused", async () => {
		const admin = await api.admin();
		const stockUser = await api.invite(admin.token, [admin.roleId("Stock User")]);

		const doc = await http().post("/documents/Journal Entry").set(auth(admin.token)).expect(200);
		await http()
			.post(`/documents/Journal Entry/${doc.body.name}/submit`)
			.set(auth(stockUser.token))
			.expect(403);
		await http().post("/documents/Nope").set(auth(admin.token)).expect(400);
	});

	it("another company's document cannot be submitted", async () => {
		const a = await api.admin();
		const b = await api.admin();
		const doc = await http().post("/documents/Journal Entry").set(auth(a.token)).expect(200);
		await http().post(`/documents/Journal Entry/${doc.body.name}/submit`).set(auth(b.token)).expect(404);
	});
});

describe("document list over HTTP (e2e)", () => {
	let app: INestApplication;
	let api: Api;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		api = new Api(app, app.get(MailService));
	});

	afterAll(async () => {
		await app.close();
	});

	it("lists a doctype newest first, limited, and only for the caller's company", async () => {
		const a = await api.admin();
		const b = await api.admin();
		for (let i = 0; i < 3; i++) {
			await api.http().post("/documents/Journal Entry").set(auth(a.token)).expect(200);
		}
		await api.http().post("/documents/Journal Entry").set(auth(b.token)).expect(200);

		const list = await api
			.http()
			.get("/documents/Journal Entry")
			.query({ limit: 2 })
			.set(auth(a.token))
			.expect(200);
		expect(list.body).toHaveLength(2);
		expect(list.body[0].name > list.body[1].name).toBe(true);

		const all = await api
			.http()
			.get("/documents/Journal Entry")
			.query({ limit: 100 })
			.set(auth(a.token))
			.expect(200);
		expect(all.body).toHaveLength(3);
		const fromB = await api.http().get("/documents/Journal Entry").set(auth(b.token)).expect(200);
		expect(fromB.body).toHaveLength(1);
	});

	it("pages a doctype in the database, with filters, order and the count of every match", async () => {
		const a = await api.admin();
		const b = await api.admin();
		for (let i = 0; i < 3; i++) {
			await api.http().post("/documents/Journal Entry").set(auth(a.token)).expect(200);
		}
		await api.http().post("/documents/Journal Entry").set(auth(b.token)).expect(200);
		const page = async (token: string, query: Record<string, string | number>, status = 200) =>
			(await api.http().get("/documents/Journal Entry/page").query(query).set(auth(token)).expect(status))
				.body as { rows: { name: string }[]; total: number };

		const first = await page(a.token, { limit: 2 });
		const second = await page(a.token, { limit: 2, offset: 2 });
		expect(first.total).toBe(3);
		expect(first.rows).toHaveLength(2);
		expect(second.rows).toHaveLength(1);
		const names = [...first.rows, ...second.rows].map((row) => row.name);
		expect(new Set(names).size).toBe(3);
		expect(names[0] > names[1]).toBe(true);

		const oldest = await page(a.token, { order: "oldest" });
		expect(oldest.rows.map((row) => row.name)).toEqual([...names].reverse());

		const one = await page(a.token, { name: names[1].slice(-3) });
		expect(one.rows.map((row) => row.name)).toEqual([names[1]]);
		expect(one.total).toBe(1);
		expect((await page(a.token, { name: "%" })).total).toBe(0);
		expect((await page(a.token, { docstatus: 1 })).total).toBe(0);
		expect((await page(a.token, { docstatus: 0 })).total).toBe(3);
		expect((await page(b.token, {})).total).toBe(1);
		await page(a.token, { limit: 501 }, 422);
	});

	it("needs read on the doctype's module", async () => {
		const admin = await api.admin();
		const stockUser = await api.invite(admin.token, [admin.roleId("Stock User")]);
		await api.http().get("/documents/Journal Entry").set(auth(stockUser.token)).expect(403);
	});
});

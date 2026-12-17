import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { NotificationsService } from "../src/modules/notifications/notifications.service";
import type { NotificationLogRow } from "../src/shared";
import { Api, auth, uniq } from "./support/api";

// Notifications and the bell. Scenario numbers match docs/modules/notifications.md.
const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe("notifications (e2e)", () => {
	let app: INestApplication;
	let api: Api;
	let db: DataSource;
	let mail: MailService;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		mail = app.get(MailService);
		api = new Api(app, mail);
		db = app.get(DataSource);
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => api.http();

	async function setup() {
		const admin = await api.admin();
		const [account, warehouse, state, action] = await Promise.all([
			api.ids(admin.token, "Account"),
			api.ids(admin.token, "Warehouse"),
			api.ids(admin.token, "Workflow State"),
			api.ids(admin.token, "Workflow Action"),
		]);
		const item = await api.stockItem(admin.token);
		return { admin, token: admin.token, account, warehouse, state, action, item };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	async function user(ctx: Ctx, roles: string[]) {
		const invited = await api.invite(
			ctx.token,
			roles.map((role) => ctx.admin.roleId(role)),
		);
		const [row] = await db.query(`SELECT id FROM users WHERE email = $1`, [invited.email]);
		return { ...invited, id: row.id as string };
	}

	const customer = async (token: string, name = `Customer ${uniq()}`) =>
		(await http().post("/masters/Customer").set(auth(token)).send({ customerName: name }).expect(200))
			.body as {
			id: string;
			name: string;
		};
	const notification = (token: string, body: object) =>
		http()
			.post("/masters/Notification")
			.set(auth(token))
			.send({ notificationName: `N ${uniq()}`, subject: "{{ doctype }} {{ doc.name }}", ...body });
	const salesOrder = (ctx: Ctx, customerId: string, rate: string, extra: object = {}) => ({
		customerId,
		transactionDate: day(),
		deliveryDate: day(),
		items: [{ itemId: ctx.item.id, qty: "1", rate, warehouseId: ctx.warehouse("Stores") }],
		...extra,
	});
	async function draft(token: string, doctype: string, body: object) {
		const name = (await http().post(`/documents/${doctype}`).set(auth(token)).expect(200)).body
			.name as string;
		await http().put(`/documents/${doctype}/${name}`).set(auth(token)).send(body).expect(200);
		return name;
	}
	const submit = (token: string, doctype: string, name: string) =>
		http().post(`/documents/${doctype}/${name}/submit`).set(auth(token)).expect(200);
	// Alerts only: invited users also got a verification email.
	const mailTo = (email: string) =>
		mail.sent.filter((message) => message.to === email && !message.subject.startsWith("Verify"));
	const bell = async (token: string) =>
		(await http().get("/notifications").set(auth(token)).expect(200)).body as {
			rows: NotificationLogRow[];
			unread: number;
		};

	it("1. email on submit, with a condition and the template filled", async () => {
		const ctx = await setup();
		const manager = await user(ctx, ["Sales Manager"]);
		await http()
			.post("/masters/Custom Field")
			.set(auth(ctx.token))
			.send({ doctype: "Sales Order", label: "PO Ref", fieldtype: "Data" })
			.expect(200);
		await notification(ctx.token, {
			documentType: "Sales Order",
			event: "Submit",
			subject: "Order {{ doc.name }} for {{ doc.customer }}",
			message: "Total {{ doc.grandTotal }}, ref {{ doc.custom.po_ref }}",
			conditionField: "grandTotal",
			conditionOperator: ">",
			conditionValue: "100",
			recipients: [{ receiverByRoleId: ctx.admin.roleId("Sales Manager") }],
		}).expect(200);
		const buyer = await customer(ctx.token);

		const small = await draft(ctx.token, "Sales Order", salesOrder(ctx, buyer.id, "50"));
		await submit(ctx.token, "Sales Order", small);
		expect(mailTo(manager.email)).toHaveLength(0);

		const big = await draft(
			ctx.token,
			"Sales Order",
			salesOrder(ctx, buyer.id, "500", { custom: { po_ref: "PO-<7>" } }),
		);
		await submit(ctx.token, "Sales Order", big);
		const [sent] = mailTo(manager.email);
		expect(sent.subject).toBe(`Order ${big} for ${buyer.name}`);
		expect(sent.text).toMatch(/^Total 500(\.0+)?, ref PO-<7>/);
		expect(sent.html).toContain("ref PO-&#60;7&#62;");
		expect(sent.html).toContain(`/desk/sales-order/${big}`);
	});

	it("2. bell on new, read and read-all", async () => {
		const ctx = await setup();
		const manager = await user(ctx, ["Sales Manager"]);
		const other = await user(ctx, ["Stock User"]);
		await notification(ctx.token, {
			documentType: "Customer",
			event: "New",
			channel: "System Notification",
			subject: "New customer {{ doc.customerName }}",
			recipients: [{ receiverByRoleId: ctx.admin.roleId("Sales Manager") }],
		}).expect(200);
		const first = await customer(ctx.token);
		const second = await customer(ctx.token);

		const mine = await bell(manager.token);
		expect(mine.unread).toBe(2);
		expect(mine.rows.map((row) => row.subject)).toEqual([
			`New customer ${second.name}`,
			`New customer ${first.name}`,
		]);
		expect(mine.rows[0]).toMatchObject({
			documentType: "Customer",
			documentName: second.name,
			path: `/desk/customer/${second.id}`,
			read: false,
		});
		expect(mailTo(manager.email)).toHaveLength(0);
		expect((await bell(other.token)).rows).toEqual([]);

		await http().post(`/notifications/${mine.rows[0].id}/read`).set(auth(other.token)).expect(404);
		const read = await http()
			.post(`/notifications/${mine.rows[0].id}/read`)
			.set(auth(manager.token))
			.expect(200);
		expect(read.body.unread).toBe(1);
		const all = await http().post("/notifications/read-all").set(auth(manager.token)).expect(200);
		expect(all.body.unread).toBe(0);
		expect(all.body.rows.every((row: NotificationLogRow) => row.read)).toBe(true);
	});

	it("3. value change on the workflow state", async () => {
		const ctx = await setup();
		const editor = ctx.admin.roleId("System Manager");
		await http()
			.post("/masters/Workflow")
			.set(auth(ctx.token))
			.send({
				workflowName: `JE ${uniq()}`,
				documentType: "Journal Entry",
				isActive: true,
				states: [
					{ stateId: ctx.state("Draft"), docStatus: 0, allowEditRoleId: editor },
					{ stateId: ctx.state("Approved"), docStatus: 1, allowEditRoleId: editor },
				],
				transitions: [
					{
						stateId: ctx.state("Draft"),
						actionId: ctx.action("Approve"),
						nextStateId: ctx.state("Approved"),
						allowedRoleId: editor,
						allowSelfApproval: true,
					},
				],
			})
			.expect(200);
		const watcher = `watch-${uniq()}@outside.test`;
		await notification(ctx.token, {
			documentType: "Journal Entry",
			event: "Value Change",
			valueChanged: "workflowState",
			subject: "{{ doc.name }} is now {{ doc.workflowState }}",
			recipients: [{ email: watcher }],
		}).expect(200);
		const journal = (amount: string) => ({
			postingDate: day(),
			lines: [
				{ accountId: ctx.account("Cash"), debit: amount },
				{ accountId: ctx.account("Sales"), credit: amount },
			],
		});

		const name = await draft(ctx.token, "Journal Entry", journal("100"));
		await http()
			.put(`/documents/Journal Entry/${name}`)
			.set(auth(ctx.token))
			.send(journal("200"))
			.expect(200);
		expect(mailTo(watcher)).toHaveLength(0);
		await http()
			.post(`/documents/Journal Entry/${name}/workflow`)
			.set(auth(ctx.token))
			.send({ action: "Approve" })
			.expect(200);
		expect(mailTo(watcher).map((message) => message.subject)).toEqual([`${name} is now Approved`]);
	});

	it("4. recipients by field: the owner and an email field", async () => {
		const ctx = await setup();
		const seller = await user(ctx, ["Sales User"]);
		await http()
			.post("/masters/Custom Field")
			.set(auth(ctx.token))
			.send({ doctype: "Sales Order", label: "Contact Email", fieldtype: "Data" })
			.expect(200);
		await notification(ctx.token, {
			documentType: "Sales Order",
			event: "Submit",
			recipients: [{ receiverByField: "owner" }, { receiverByField: "custom.contact_email" }],
		}).expect(200);
		const buyer = await customer(ctx.token);
		const contact = `buyer-${uniq()}@outside.test`;
		const name = await draft(
			seller.token,
			"Sales Order",
			salesOrder(ctx, buyer.id, "10", { custom: { contact_email: contact } }),
		);
		await submit(ctx.token, "Sales Order", name);
		expect(mailTo(seller.email).map((message) => message.subject)).toEqual([`Sales Order ${name}`]);
		expect(mailTo(contact)).toHaveLength(1);
		expect(mailTo(ctx.admin.email)).toHaveLength(0);
	});

	it("5. user permissions and disabled notifications", async () => {
		const ctx = await setup();
		const allowed = await user(ctx, ["Sales Manager"]);
		const limited = await user(ctx, ["Sales Manager"]);
		const [buyer, elsewhere] = [await customer(ctx.token), await customer(ctx.token)];
		await http()
			.post("/masters/User Permission")
			.set(auth(ctx.token))
			.send({ userId: limited.id, allow: "Customer", forValue: elsewhere.id })
			.expect(200);
		const id = (
			await notification(ctx.token, {
				documentType: "Sales Order",
				event: "Submit",
				recipients: [{ receiverByRoleId: ctx.admin.roleId("Sales Manager") }],
			}).expect(200)
		).body.id as string;

		const name = await draft(ctx.token, "Sales Order", salesOrder(ctx, buyer.id, "10"));
		await submit(ctx.token, "Sales Order", name);
		expect(mailTo(allowed.email)).toHaveLength(1);
		expect(mailTo(limited.email)).toHaveLength(0);

		await http().put(`/masters/Notification/${id}`).set(auth(ctx.token)).send({ enabled: false }).expect(200);
		const next = await draft(ctx.token, "Sales Order", salesOrder(ctx, buyer.id, "10"));
		await submit(ctx.token, "Sales Order", next);
		expect(mailTo(allowed.email)).toHaveLength(1);
	});

	it("6. days before a date, once a day", async () => {
		const ctx = await setup();
		const manager = await user(ctx, ["Sales Manager"]);
		await notification(ctx.token, {
			documentType: "Sales Order",
			event: "Days Before",
			dateField: "deliveryDate",
			days: 2,
			subject: "{{ doc.name }} delivers on {{ doc.deliveryDate }}",
			recipients: [{ receiverByRoleId: ctx.admin.roleId("Sales Manager") }],
		}).expect(200);
		const buyer = await customer(ctx.token);
		const due = await draft(
			ctx.token,
			"Sales Order",
			salesOrder(ctx, buyer.id, "10", { deliveryDate: day(2) }),
		);
		await draft(ctx.token, "Sales Order", salesOrder(ctx, buyer.id, "10", { deliveryDate: day(3) }));

		const notifications = app.get(NotificationsService);
		expect(await notifications.companiesDue(day())).toContain(ctx.admin.companyId);
		await notifications.daily(ctx.admin.companyId, day());
		expect(mailTo(manager.email).map((message) => message.subject)).toEqual([`${due} delivers on ${day(2)}`]);
		await notifications.daily(ctx.admin.companyId, day());
		expect(mailTo(manager.email)).toHaveLength(1);
		expect(await notifications.companiesDue(day())).not.toContain(ctx.admin.companyId);
	});

	it("7. rules", async () => {
		const ctx = await setup();
		const role = [{ receiverByRoleId: ctx.admin.roleId("Sales Manager") }];
		const refused = async (body: object) =>
			(await notification(ctx.token, { recipients: role, ...body }).expect(400)).body.message as string;
		expect(await refused({ documentType: "Customer", event: "Submit" })).toBe(
			"Customer is not submittable, so it has no Submit event",
		);
		expect(await refused({ documentType: "Sales Order", event: "Days Before" })).toBe(
			"Days Before needs a date field",
		);
		expect(await refused({ documentType: "Sales Order", event: "Value Change" })).toBe(
			"Value Change needs the field to watch",
		);
		expect(await refused({ documentType: "Nowhere", event: "New" })).toBe(
			"Nowhere is not a doctype notifications can watch",
		);
		expect(
			await refused({ documentType: "Customer", event: "New", recipients: [{ email: "not-an-email" }] }),
		).toMatch(/not-an-email is not an email address/);
		expect(await refused({ documentType: "Customer", event: "New", recipients: [{}] })).toMatch(
			/choose a document field, a role or an email address/,
		);
		await notification(ctx.token, { documentType: "Customer", event: "New", recipients: [] }).expect(422);
		const manager = await user(ctx, ["Sales Manager"]);
		await notification(manager.token, { documentType: "Customer", event: "New", recipients: role }).expect(
			403,
		);
	});

	it("8. company isolation", async () => {
		const ctx = await setup();
		const other = await setup();
		const outside = `other-${uniq()}@outside.test`;
		await notification(other.token, {
			documentType: "Customer",
			event: "New",
			recipients: [{ email: outside }],
		}).expect(200);
		await notification(other.token, {
			documentType: "Customer",
			event: "New",
			channel: "System Notification",
			recipients: [{ receiverByRoleId: other.admin.roleId("System Manager") }],
		}).expect(200);
		await customer(ctx.token);
		expect(mailTo(outside)).toHaveLength(0);
		expect((await bell(other.token)).rows).toEqual([]);

		await customer(other.token);
		const [entry] = (await bell(other.token)).rows;
		expect(entry).toBeDefined();
		await http().post(`/notifications/${entry.id}/read`).set(auth(ctx.token)).expect(404);
		expect((await bell(ctx.token)).rows).toEqual([]);
	});
});

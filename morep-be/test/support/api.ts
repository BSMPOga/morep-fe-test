import { INestApplication } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { MailService } from "../../src/modules/mail/mail.service";

export const uniq = () => randomUUID().slice(0, 8);
export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

// Test helpers for HTTP suites. Mail stays in memory (MAIL_TRANSPORT=memory), so the tests read verification links
// from it instead of an inbox.
export class Api {
	constructor(
		private readonly app: INestApplication,
		private readonly mail: MailService,
	) {}

	http() {
		return request(this.app.getHttpServer());
	}

	async verifyLatest(email: string): Promise<void> {
		const message = [...this.mail.sent].reverse().find((m) => m.to === email);
		const link = message?.text.match(/https?:\/\/\S+/)?.[0] as string;
		const token = decodeURIComponent(new URL(link).searchParams.get("token") as string);
		await this.http().post("/auth/verify-email").send({ token }).expect(200);
	}

	async signIn(email: string, password: string): Promise<string> {
		const res = await this.http().post("/auth/login").send({ email, password }).expect(200);
		return res.body.accessToken;
	}

	// A new company, verified and signed in as its System Manager.
	async admin() {
		const email = `sm-${uniq()}@acme.test`;
		await this.http()
			.post("/auth/register")
			.send({
				firstName: "Ada",
				lastName: "Lovelace",
				companyName: `Co ${uniq()}`,
				country: "NG",
				currency: "NGN",
				email,
				password: "secret-pass-1",
			})
			.expect(200);
		await this.verifyLatest(email);
		const token = await this.signIn(email, "secret-pass-1");
		const roles = (await this.http().get("/roles").set(auth(token)).expect(200)).body as {
			id: string;
			name: string;
		}[];
		const company = (await this.http().get("/company").set(auth(token)).expect(200)).body as {
			id: string;
			abbr: string;
		};
		return {
			email,
			token,
			roles,
			companyId: company.id,
			abbr: company.abbr,
			roleId: (name: string) => roles.find((r) => r.name === name)?.id as string,
		};
	}

	// A lookup from name to id for one master doctype, read from its link options. Throws on an unknown name.
	async ids(token: string, doctype: string): Promise<(name: string) => string> {
		const options: { id: string; name: string }[] = [];
		for (let page: typeof options = []; options.length === 0 || page.length === 200;) {
			page = (
				await this.http()
					.get(`/masters/${doctype}/options`)
					.query({ limit: 200, offset: options.length })
					.set(auth(token))
					.expect(200)
			).body;
			options.push(...page);
			if (page.length === 0) break;
		}
		return (name: string) => {
			const found = options.find((option) => option.name === name);
			if (!found) throw new Error(`No ${doctype} named ${name}`);
			return found.id;
		};
	}

	// A new stock item in the company, with the seeded defaults (Products, Nos).
	async stockItem(token: string): Promise<{ id: string; code: string }> {
		const code = `ITEM-${uniq()}`;
		// Ids first: an await inside a supertest chain starts the request before the body is set.
		const body = {
			itemCode: code,
			itemGroupId: (await this.ids(token, "Item Group"))("Products"),
			stockUomId: (await this.ids(token, "UOM"))("Nos"),
		};
		const res = await this.http().post("/masters/Item").set(auth(token)).send(body).expect(200);
		return { id: res.body.id, code };
	}

	// Invites a user into the company with the given roles and returns their token.
	async invite(adminToken: string, roleIds: string[]) {
		const email = `user-${uniq()}@acme.test`;
		await this.http()
			.post("/users")
			.set(auth(adminToken))
			.send({ firstName: "Grace", lastName: "Hopper", email, password: "secret-pass-1", roleIds })
			.expect(200);
		await this.verifyLatest(email);
		return { email, token: await this.signIn(email, "secret-pass-1") };
	}
}

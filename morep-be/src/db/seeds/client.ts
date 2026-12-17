// The seeders' view of the API: they create everything through the same routes the app uses, so every record passes
// the schemas, business rules, naming series and ledgers, exactly as if a user had entered it.

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- response bodies are read loosely, like the e2e tests
export type Body = Record<string, any>;
export interface Doc {
	id: string;
	name: string;
	docstatus: number;
	payload: Body;
	result?: Body;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

// Dates count back from today, so a seed run in any month keeps its documents in the past and in order.
export const today = () => iso(new Date());
export const ago = (days: number) => iso(new Date(Date.now() - days * 86400000));
export const ahead = (days: number) => iso(new Date(Date.now() + days * 86400000));
// A time on a day some days ago, as an ISO instant.
export const at = (daysAgo: number, time: string) => `${ago(daysAgo)}T${time}:00Z`;
export const year = new Date().getUTCFullYear();

export class Seed {
	private readonly names = new Map<string, Map<string, string>>();

	constructor(
		readonly base: string,
		private token = "",
		// Signs in again when the access token expires (it lasts 15 minutes; a long seed outlives it).
		private readonly relogin?: () => Promise<string>,
	) {}

	signedIn(token: string, relogin?: () => Promise<string>): Seed {
		return new Seed(this.base, token, relogin);
	}

	async call<T = Body>(method: string, path: string, body?: unknown): Promise<T> {
		const send = () =>
			fetch(`${this.base}${path}`, {
				method,
				headers: {
					"Content-Type": "application/json",
					...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
				},
				body: body === undefined ? undefined : JSON.stringify(body),
			});
		let res = await send();
		if (res.status === 401 && this.relogin) {
			this.token = await this.relogin();
			res = await send();
		}
		const text = await res.text();
		const data = text ? JSON.parse(text) : undefined;
		if (!res.ok) {
			const fields = data?.errors?.map((e: Body) => `${e.field}: ${e.message}`).join("; ");
			throw new Error(
				`${method} ${path} -> ${res.status} ${data?.message ?? text}${fields ? ` (${fields})` : ""}`,
			);
		}
		return data as T;
	}

	get = <T = Body>(path: string) => this.call<T>("GET", path);
	post = <T = Body>(path: string, body: unknown = {}) => this.call<T>("POST", path, body);
	put = <T = Body>(path: string, body: unknown) => this.call<T>("PUT", path, body);

	// ---- masters ----

	// Every master of a doctype, name to id (paged through the link options).
	private async load(doctype: string): Promise<Map<string, string>> {
		const map = new Map<string, string>();
		for (let offset = 0; ; offset += 200) {
			const page = await this.get<{ id: string; name: string }[]>(
				`/masters/${encodeURIComponent(doctype)}/options?limit=200&offset=${offset}`,
			);
			for (const row of page) map.set(row.name, row.id);
			if (page.length < 200) break;
		}
		this.names.set(doctype, map);
		return map;
	}

	// The id of a master by its name. Throws on an unknown name, so a typo fails loudly.
	async id(doctype: string, name: string): Promise<string> {
		const found = (this.names.get(doctype) ?? (await this.load(doctype))).get(name);
		if (found) return found;
		const fresh = (await this.load(doctype)).get(name);
		if (!fresh) throw new Error(`No ${doctype} named ${name}`);
		return fresh;
	}

	async exists(doctype: string, name: string): Promise<boolean> {
		return (await this.load(doctype)).has(name);
	}

	// Creates a master unless one of that name exists (idempotent), and returns its id.
	async master(doctype: string, name: string, body: Body): Promise<string> {
		const known = (this.names.get(doctype) ?? (await this.load(doctype))).get(name);
		if (known) return known;
		const made = await this.post<{ id: string; name: string }>(
			`/masters/${encodeURIComponent(doctype)}`,
			body,
		);
		this.names.get(doctype)?.set(made.name, made.id);
		return made.id;
	}

	// Masters named by a series (Task, Item Price, ...) have no name to look up: they are made only while the company
	// has none of that doctype yet.
	async isEmpty(doctype: string): Promise<boolean> {
		return (await this.get<unknown[]>(`/masters/${encodeURIComponent(doctype)}`)).length === 0;
	}

	createMaster = (doctype: string, body: Body) =>
		this.post<Body>(`/masters/${encodeURIComponent(doctype)}`, body);
	getMaster = (doctype: string, id: string) =>
		this.get<Body>(`/masters/${encodeURIComponent(doctype)}/${id}`);
	updateMaster = (doctype: string, id: string, body: Body) =>
		this.put<Body>(`/masters/${encodeURIComponent(doctype)}/${id}`, body);

	// ---- documents ----

	private path = (doctype: string, ...rest: string[]) =>
		["/documents", encodeURIComponent(doctype), ...rest.map(encodeURIComponent)].join("/");

	async hasDocuments(doctype: string): Promise<boolean> {
		return (await this.get<unknown[]>(`${this.path(doctype)}?limit=1`)).length > 0;
	}

	async draft(doctype: string, body: Body): Promise<Doc> {
		const { name } = await this.post<Doc>(this.path(doctype));
		return this.put<Doc>(this.path(doctype, name), body);
	}

	save = (doctype: string, name: string, body: Body) => this.put<Doc>(this.path(doctype, name), body);
	find = (doctype: string, name: string) => this.get<Doc>(this.path(doctype, name));
	submitDraft = (doctype: string, name: string) => this.post<Doc>(this.path(doctype, name, "submit"));
	cancel = (doctype: string, name: string) => this.post<Doc>(this.path(doctype, name, "cancel"));
	action = (doctype: string, name: string, action: string, body: Body = {}) =>
		this.post<Doc>(this.path(doctype, name, action), body);

	async submit(doctype: string, body: Body): Promise<Doc> {
		return this.submitDraft(doctype, (await this.draft(doctype, body)).name);
	}

	// Takes a workflow action (Request Approval, Approve, ...) on a document.
	step = (doctype: string, name: string, action: string) =>
		this.post<Doc>(this.path(doctype, name, "workflow"), { action });

	// Submits an order, going through its approval workflow when that has no plain submit (every purchase order, and
	// sales orders above the approval amount). The seed's admin is a System Manager, who may approve.
	async submitOrApprove(doctype: string, name: string): Promise<Doc> {
		try {
			return await this.submitDraft(doctype, name);
		} catch (error) {
			if (!/cannot submit this document from workflow state/.test(String(error))) throw error;
			await this.step(doctype, name, "Request Approval");
			return this.step(doctype, name, "Approve");
		}
	}

	// A draft made from a submitted document (an order from a quotation, ...), optionally changed before it is saved.
	async from(
		doctype: string,
		source: string,
		name: string,
		options: Body = {},
		change?: (payload: Body) => Body,
	): Promise<Doc> {
		const made = await this.post<Doc>(this.path(doctype, "from", source, name), options);
		return change ? this.save(doctype, made.name, change(made.payload)) : made;
	}

	async fromSubmitted(
		doctype: string,
		source: string,
		name: string,
		options: Body = {},
		change?: (payload: Body) => Body,
	): Promise<Doc> {
		const made = await this.from(doctype, source, name, options, change);
		return this.submitDraft(doctype, made.name);
	}
}

import { Injectable, Logger } from "@nestjs/common";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { env } from "../../config/env";
import { conditionHolds, type WorkflowOperator } from "../../shared";
import { MailService } from "../mail/mail.service";
import { AuditService } from "../platform/audit.service";
import { DocumentHandler, DocumentLifecycleService } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { DOCUMENT_TABLES } from "../documents/document-tables.registry";
import { SYSTEM_MANAGER } from "../roles/default-roles";
import { Role } from "../roles/entities/role.entity";
import { UserRole } from "../roles/entities/user-role.entity";
import { UserPermissionsService } from "../roles/user-permissions.service";
import { User } from "../users/entities/user.entity";
import {
	Workflow,
	WorkflowAction,
	WorkflowActionMaster,
	WorkflowDocumentState,
	WorkflowState,
	WorkflowTransition,
} from "./entities/workflow.entity";

// Reads a document's body (its typed tables, or its payload) inside the caller's transaction.
export type BodyLoader = (m: EntityManager, doc: Document) => Promise<Record<string, unknown>>;

interface LoadedWorkflow {
	id: string;
	name: string;
	sendEmailAlert: boolean;
	states: WorkflowDocumentState[];
	transitions: WorkflowTransition[];
	stateNames: Map<string, { name: string; style: string | null }>;
	actionNames: Map<string, string>;
}

interface Actor {
	id: string;
	roleIds: Set<string>;
	// System Manager holds every workflow role (decision in docs/modules/workflow.md).
	system: boolean;
}

// Users to tell after a commit: the document, the state it entered and the roles that can act there.
interface Alert {
	companyId: string;
	doctype: string;
	name: string;
	state: string;
	roleIds: string[];
	actions: string[];
}

const invalid = (message: string) => new BusinessRuleException(message);

// The workflow engine: which state a document is in, what a user may do there, and moving it on. The document routes
// call it; the lifecycle (submit, cancel) still does the posting. See docs/modules/workflow.md.
@Injectable()
export class WorkflowService {
	private readonly logger = new Logger(WorkflowService.name);

	constructor(
		private readonly dataSource: DataSource,
		private readonly lifecycle: DocumentLifecycleService,
		private readonly audit: AuditService,
		private readonly mail: MailService,
		private readonly userPermissions: UserPermissionsService,
	) {}

	// The doctype's active workflow, with its rows in order. Null when none governs it.
	async active(m: EntityManager, companyId: string, doctype: string): Promise<LoadedWorkflow | null> {
		const workflow = await m.findOne(Workflow, {
			where: { companyId, documentType: doctype, isActive: true },
		});
		if (!workflow) return null;
		const [states, transitions] = await Promise.all([
			m.find(WorkflowDocumentState, { where: { parentId: workflow.id }, order: { idx: "ASC" } }),
			m.find(WorkflowTransition, { where: { parentId: workflow.id }, order: { idx: "ASC" } }),
		]);
		const stateIds = [
			...new Set([...states.map((row) => row.stateId), ...transitions.map((row) => row.nextStateId)]),
		];
		const [stateRows, actionRows] = await Promise.all([
			m.find(WorkflowState, { where: { id: In(stateIds) } }),
			m.find(WorkflowActionMaster, { where: { id: In(transitions.map((row) => row.actionId)) } }),
		]);
		return {
			id: workflow.id,
			name: workflow.name,
			sendEmailAlert: workflow.sendEmailAlert,
			states,
			transitions,
			stateNames: new Map(stateRows.map((row) => [row.id, { name: row.name, style: row.style }])),
			actionNames: new Map(actionRows.map((row) => [row.id, row.name])),
		};
	}

	// The document's state: its own if the workflow has it, else the first state of its docstatus, else the first.
	stateOf(
		workflow: LoadedWorkflow,
		doc: Pick<Document, "workflowStateId" | "docstatus">,
	): WorkflowDocumentState {
		return (
			workflow.states.find((row) => row.stateId === doc.workflowStateId) ??
			workflow.states.find((row) => row.docStatus === doc.docstatus) ??
			workflow.states[0]
		);
	}

	async actor(m: EntityManager, companyId: string, userId: string): Promise<Actor> {
		const rows = await m
			.createQueryBuilder(UserRole, "ur")
			.innerJoin(Role, "r", "r.id = ur.roleId")
			.select(["ur.roleId AS id", "r.name AS name"])
			.where("ur.companyId = :companyId AND ur.userId = :userId", { companyId, userId })
			.getRawMany<{ id: string; name: string }>();
		return {
			id: userId,
			roleIds: new Set(rows.map((row) => row.id)),
			system: rows.some((row) => row.name === SYSTEM_MANAGER),
		};
	}

	private hasRole(actor: Actor, roleId: string) {
		return actor.system || actor.roleIds.has(roleId);
	}

	// Transitions out of the document's state the actor may take now. `body` null skips conditions (the inbox, which
	// opened its records only where they held).
	private available(
		workflow: LoadedWorkflow,
		doc: Document,
		body: Record<string, unknown> | null,
		actor: Actor,
	): WorkflowTransition[] {
		const state = this.stateOf(workflow, doc);
		return workflow.transitions.filter(
			(row) =>
				row.stateId === state.stateId &&
				this.hasRole(actor, row.allowedRoleId) &&
				(row.allowSelfApproval || doc.createdById !== actor.id) &&
				(!body || conditionHolds(this.condition(row), body)),
		);
	}

	private condition(row: WorkflowTransition) {
		return {
			conditionField: row.conditionField,
			conditionOperator: row.conditionOperator as WorkflowOperator | null,
			conditionValue: row.conditionValue,
		};
	}

	private docStatusOf(workflow: LoadedWorkflow, stateId: string): number {
		return workflow.states.find((row) => row.stateId === stateId)?.docStatus ?? 0;
	}

	private stateName(workflow: LoadedWorkflow, stateId: string): string {
		return workflow.stateNames.get(stateId)?.name ?? stateId;
	}

	// What the form needs: the state, the actions the user can take, whether they may edit, and whether Submit and
	// Cancel go through the workflow.
	async info(companyId: string, userId: string, doctype: string, doc: Document, load: BodyLoader) {
		const m = this.dataSource.manager;
		const workflow = await this.active(m, companyId, doctype);
		if (!workflow) return { state: null };
		const actor = await this.actor(m, companyId, userId);
		const state = this.stateOf(workflow, doc);
		const body = doc.docstatus === 2 ? {} : await load(m, doc);
		const into = (docStatus: number) =>
			workflow.transitions.some((row) => this.docStatusOf(workflow, row.nextStateId) === docStatus);
		return {
			state: {
				id: state.stateId,
				...workflow.stateNames.get(state.stateId),
				docStatus: state.docStatus,
				message: state.message,
			},
			// One per action: several roles' transitions can share it (a System Manager passes them all), and applying
			// it takes the first.
			actions:
				doc.docstatus === 2
					? []
					: [
							...new Map(
								this.available(workflow, doc, body, actor).map((row) => [
									row.actionId,
									{
										action: workflow.actionNames.get(row.actionId),
										nextState: this.stateName(workflow, row.nextStateId),
									},
								]),
							).values(),
						],
			canEdit: doc.docstatus === 0 && this.hasRole(actor, state.allowEditRoleId),
			submitByWorkflow: into(1),
			cancelByWorkflow: into(2),
		};
	}

	// The state name and style of each document, for responses and list rows. Empty when no workflow governs them.
	async statesOf(companyId: string, doctype: string, docs: Document[]) {
		const workflow = await this.active(this.dataSource.manager, companyId, doctype);
		const result = new Map<string, { name: string; style: string | null }>();
		if (!workflow) return result;
		for (const doc of docs) {
			const state = workflow.stateNames.get(this.stateOf(workflow, doc).stateId);
			if (state) result.set(doc.id, state);
		}
		return result;
	}

	// Saving a draft needs the role that may edit in its state.
	async assertCanEdit(companyId: string, userId: string, doctype: string, doc: Document) {
		const m = this.dataSource.manager;
		const workflow = await this.active(m, companyId, doctype);
		if (!workflow || doc.docstatus !== 0) return;
		const state = this.stateOf(workflow, doc);
		if (!this.hasRole(await this.actor(m, companyId, userId), state.allowEditRoleId)) {
			throw invalid(
				`You cannot edit this document in workflow state ${this.stateName(workflow, state.stateId)}`,
			);
		}
	}

	// Applies an action: the user's transition with that action moves the document to its next state, submitting or
	// cancelling it when the next state's docstatus says so. One transaction with the posting.
	async apply(
		companyId: string,
		actorId: string,
		doctype: string,
		name: string,
		actionName: string,
		handler: DocumentHandler,
		load: BodyLoader,
		// Checks the module right the move needs, as Frappe's save, submit and cancel do.
		authorize: (right: "write" | "submit" | "cancel") => Promise<void>,
	): Promise<Document> {
		const workflow = await this.active(this.dataSource.manager, companyId, doctype);
		if (!workflow) throw invalid("No Workflow applies to this document");
		const before = await this.lifecycle.find(companyId, doctype, name);
		const alerts: Alert[] = [];
		const target = this.targetDocStatus(workflow, before, actionName);
		await authorize(target === before.docstatus ? "write" : target === 1 ? "submit" : "cancel");

		// Runs under the lifecycle's row lock, so the check sees the state it changes.
		const move = async (m: EntityManager, doc: Document) => {
			const actor = await this.actor(m, companyId, actorId);
			const body = await load(m, doc);
			const transition = this.available(workflow, doc, body, actor).find(
				(row) => workflow.actionNames.get(row.actionId) === actionName,
			);
			if (!transition) throw invalid("Not a valid Workflow Action");
			const from = this.stateOf(workflow, doc).stateId;
			doc.workflowStateId = transition.nextStateId;
			const alert = await this.enter(m, workflow, doc, body, actorId, { from, action: actionName });
			if (alert) alerts.push(alert);
			return this.docStatusOf(workflow, transition.nextStateId);
		};

		let doc: Document;
		if (before.docstatus === 0 && target === 1) {
			doc = await this.lifecycle.submit(
				companyId,
				doctype,
				name,
				{
					onSubmit: async (m, locked) => {
						if ((await move(m, locked)) !== 1)
							throw invalid("The document changed. Reload it and try again.");
						await handler.onSubmit(m, locked);
					},
					onCancel: (m, locked) => handler.onCancel(m, locked),
				},
				actorId,
			);
		} else if (before.docstatus === 1 && target === 2) {
			doc = await this.lifecycle.cancel(
				companyId,
				doctype,
				name,
				{
					onSubmit: (m, locked) => handler.onSubmit(m, locked),
					onCancel: async (m, locked) => {
						if ((await move(m, locked)) !== 2)
							throw invalid("The document changed. Reload it and try again.");
						await handler.onCancel(m, locked);
					},
				},
				actorId,
			);
		} else if (target === before.docstatus && target !== 2) {
			doc = await this.dataSource.transaction(async (m) => {
				const locked = await m.findOneOrFail(Document, {
					where: { companyId, doctype, name },
					lock: { mode: "pessimistic_write" },
				});
				if (locked.docstatus !== before.docstatus)
					throw invalid("The document changed. Reload it and try again.");
				await move(m, locked);
				return m.save(Document, locked);
			});
		} else {
			throw invalid(
				`Illegal Document Status for ${this.stateName(workflow, this.stateOf(workflow, before).stateId)}`,
			);
		}
		this.sendAlerts(alerts);
		return doc;
	}

	// The docstatus an action leads to from the document's state (any transition of that name; the locked check picks
	// the user's). Unknown actions fail later as "Not a valid Workflow Action".
	private targetDocStatus(workflow: LoadedWorkflow, doc: Document, actionName: string): number {
		const state = this.stateOf(workflow, doc).stateId;
		const row = workflow.transitions.find(
			(transition) =>
				transition.stateId === state && workflow.actionNames.get(transition.actionId) === actionName,
		);
		return row ? this.docStatusOf(workflow, row.nextStateId) : doc.docstatus;
	}

	// Wraps a doctype's handler for the plain Submit and Cancel routes. If the workflow has transitions into submitted
	// (cancelled) states, the user needs one from the document's state, which sets the new state; otherwise the
	// document takes the first submitted (cancelled) state.
	governed(companyId: string, actorId: string, doctype: string, handler: DocumentHandler, load: BodyLoader) {
		const alerts: Alert[] = [];
		const direct = async (m: EntityManager, doc: Document, target: 1 | 2) => {
			const workflow = await this.active(m, companyId, doctype);
			if (!workflow) return;
			const targets = new Set(
				workflow.states.filter((row) => row.docStatus === target).map((row) => row.stateId),
			);
			const from = this.stateOf(workflow, doc);
			if (!workflow.transitions.some((row) => targets.has(row.nextStateId))) {
				const first = workflow.states.find((row) => row.docStatus === target);
				if (first) doc.workflowStateId = first.stateId;
				return;
			}
			const body = await load(m, doc);
			const transition = this.available(workflow, doc, body, await this.actor(m, companyId, actorId)).find(
				(row) => targets.has(row.nextStateId),
			);
			if (!transition) {
				const verb = target === 1 ? "submit" : "cancel";
				throw invalid(
					`You cannot ${verb} this document from workflow state ${this.stateName(workflow, from.stateId)}`,
				);
			}
			doc.workflowStateId = transition.nextStateId;
			const action = workflow.actionNames.get(transition.actionId) ?? verbFor(target);
			const alert = await this.enter(m, workflow, doc, body, actorId, { from: from.stateId, action });
			if (alert) alerts.push(alert);
		};
		const wrapped: DocumentHandler = {
			onSubmit: async (m, doc) => {
				await direct(m, doc, 1);
				await handler.onSubmit(m, doc);
			},
			onCancel: async (m, doc) => {
				await direct(m, doc, 2);
				await handler.onCancel(m, doc);
			},
		};
		return { handler: wrapped, afterCommit: () => this.sendAlerts(alerts) };
	}

	// The document has entered `doc.workflowStateId`: completes its open records, opens one per role that can act in
	// the new state, and writes the audit row. Returns who to email, when the workflow and the state say so.
	private async enter(
		m: EntityManager,
		workflow: LoadedWorkflow,
		doc: Document,
		body: Record<string, unknown>,
		actorId: string,
		change: { from: string; action: string },
	): Promise<Alert | null> {
		const stateId = doc.workflowStateId as string;
		await m.update(
			WorkflowAction,
			{ companyId: doc.companyId, documentId: doc.id, status: "Open" },
			{ status: "Completed", completedById: actorId, completedAt: new Date() },
		);
		const next = workflow.transitions.filter(
			(row) => row.stateId === stateId && conditionHolds(this.condition(row), body),
		);
		const roleIds = [...new Set(next.map((row) => row.allowedRoleId))];
		if (roleIds.length) {
			await m.insert(
				WorkflowAction,
				roleIds.map((roleId) => ({
					companyId: doc.companyId,
					documentId: doc.id,
					doctype: doc.doctype,
					stateId,
					roleId,
				})),
			);
		}
		await this.audit.record(m, {
			companyId: doc.companyId,
			actorId,
			action: "workflow",
			entityType: doc.doctype,
			entityId: doc.name,
			changes: {
				action: change.action,
				from: this.stateName(workflow, change.from),
				to: this.stateName(workflow, stateId),
			},
		});
		const state = workflow.states.find((row) => row.stateId === stateId);
		if (!workflow.sendEmailAlert || !state?.sendEmail || !roleIds.length) return null;
		return {
			companyId: doc.companyId,
			doctype: doc.doctype,
			name: doc.name,
			state: this.stateName(workflow, stateId),
			roleIds,
			actions: [...new Set(next.map((row) => workflow.actionNames.get(row.actionId) ?? ""))],
		};
	}

	// Emails every verified user holding a role that can act. After the commit; a failed send is logged only.
	private sendAlerts(alerts: Alert[]) {
		for (const alert of alerts) {
			void this.mailAlert(alert).catch((error) =>
				this.logger.warn(`Workflow email for ${alert.doctype} ${alert.name} failed: ${String(error)}`),
			);
		}
	}

	private async mailAlert(alert: Alert) {
		const users = await this.dataSource
			.getRepository(User)
			.createQueryBuilder("u")
			.innerJoin(UserRole, "ur", "ur.userId = u.id")
			.where("ur.companyId = :companyId AND ur.roleId IN (:...roleIds)", alert)
			.andWhere("u.emailVerifiedAt IS NOT NULL")
			.distinct(true)
			.getMany();
		// Only those whose user permissions let them see the document.
		const doc = await this.dataSource
			.getRepository(Document)
			.findOneBy({ companyId: alert.companyId, doctype: alert.doctype, name: alert.name });
		const header = DOCUMENT_TABLES[alert.doctype]?.header;
		const sees = async (userId: string) =>
			Boolean(doc) &&
			(await this.userPermissions.visible(alert.companyId, userId, alert.doctype, header, [doc!.id])).size >
				0;
		const link = `${env.FRONTEND_URL}/desk/${slug(alert.doctype)}/${encodeURIComponent(alert.name)}`;
		const subject = `${alert.doctype} ${alert.name} is ${alert.state}`;
		const text = `${subject}.\n\nYou can: ${alert.actions.join(", ")}.\n\nOpen it: ${link}\n`;
		for (const user of users) {
			if (!(await sees(user.id))) continue;
			await this.mail.send({
				to: user.email,
				subject,
				text,
				html: `<p>${escape(text).replace(/\n/g, "<br>")}</p>`,
			});
		}
	}

	// The user's inbox: documents waiting in a state where one of their roles can act, newest first, that their user
	// permissions let them see.
	async inbox(companyId: string, userId: string) {
		const m = this.dataSource.manager;
		const actor = await this.actor(m, companyId, userId);
		const rows = await m
			.createQueryBuilder(WorkflowAction, "a")
			.innerJoinAndSelect("a.document", "d")
			.innerJoinAndSelect("a.state", "s")
			.where("a.companyId = :companyId AND a.status = 'Open'", { companyId })
			.andWhere(actor.system ? "TRUE" : "a.roleId IN (:...roleIds)", { roleIds: [...actor.roleIds, null] })
			.orderBy("a.createdAt", "DESC")
			.getMany();
		const workflows = new Map<string, LoadedWorkflow | null>();
		const seen = new Set<string>();
		const result: {
			id: string;
			doctype: string;
			name: string;
			state: string;
			style: string | null;
			since: Date;
		}[] = [];
		for (const row of rows) {
			const doc = row.document as Document;
			if (seen.has(doc.id)) continue;
			if (!workflows.has(row.doctype))
				workflows.set(row.doctype, await this.active(m, companyId, row.doctype));
			const workflow = workflows.get(row.doctype);
			if (!workflow || !this.available(workflow, doc, null, actor).length) continue;
			seen.add(doc.id);
			result.push({
				id: doc.id,
				doctype: row.doctype,
				name: doc.name,
				state: row.state?.name ?? "",
				style: row.state?.style ?? null,
				since: row.createdAt,
			});
		}
		const visible = new Set<string>();
		for (const doctype of new Set(result.map((row) => row.doctype))) {
			const ids = result.filter((row) => row.doctype === doctype).map((row) => row.id);
			const header = DOCUMENT_TABLES[doctype]?.header;
			for (const id of await this.userPermissions.visible(companyId, userId, doctype, header, ids))
				visible.add(id);
		}
		return result.filter((row) => visible.has(row.id));
	}
}

const verbFor = (target: number) => (target === 1 ? "Submit" : "Cancel");
const slug = (doctype: string) => doctype.toLowerCase().replace(/\s+/g, "-");
const escape = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

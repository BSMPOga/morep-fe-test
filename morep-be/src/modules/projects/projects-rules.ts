import Decimal from "decimal.js";
import { UserRole } from "../roles/entities/user-role.entity";
import { EntityManager, In } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import type { MasterRule, RuleContext } from "../setup/master-rules";
import { addDays } from "../../shared";
import { NamingSeriesService } from "../naming-series/naming-series.service";
import { User } from "../users/entities/user.entity";
import {
	Account,
	ActivityCost,
	ActivityType,
	ExpenseClaimType,
	Project,
	ProjectTemplate,
	ProjectTemplateTask,
	ProjectType,
	ProjectUpdate,
	ProjectUpdateUser,
	ProjectUser,
	Task,
	TaskDependency,
	TaskType,
} from "../setup/entities/masters.entity";

// Projects, tasks, activity types and activity costs: restated from ERPNext's project.py, task.py and
// activity_cost.py. A project's progress and costing are worked out when it is read, never stored.

// Rows and inputs differ per doctype; the zod schemas and entities type them at the edges.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const invalid = (message: string) => new BusinessRuleException(message);
const ZERO = new Decimal(0);
const today = () => new Date().toISOString().slice(0, 10);
const dec = (value: unknown) => new Decimal((value as Decimal.Value | null | undefined) ?? 0);
const DONE = ["Completed", "Cancelled"];

// A project's percent complete by its method, from its tasks.
export function percentComplete(project: Row, tasks: Row[]): Decimal {
	if (project.percentCompleteMethod === "Manual") {
		return project.status === "Completed" ? new Decimal(100) : dec(project.percentComplete);
	}
	if (!tasks.length) return project.status === "Completed" ? new Decimal(100) : ZERO;
	if (project.percentCompleteMethod === "Task Completion") {
		const done = tasks.filter((task) => DONE.includes(task.status)).length;
		return new Decimal(done).div(tasks.length).mul(100).toDecimalPlaces(2);
	}
	let weights = tasks.map((task) => dec(task.taskWeight));
	const total = weights.reduce((sum, weight) => sum.plus(weight), ZERO);
	if (project.percentCompleteMethod !== "Task Weight" || total.isZero())
		weights = tasks.map(() => new Decimal(1));
	const progress = tasks.map((task) => (DONE.includes(task.status) ? new Decimal(100) : dec(task.progress)));
	const sum = weights.reduce((acc, weight) => acc.plus(weight), ZERO);
	return progress
		.reduce((acc, value, n) => acc.plus(value.mul(weights[n])), ZERO)
		.div(sum)
		.toDecimalPlaces(2);
}

// Each project's costing: its submitted timesheets, purchases of non-stock items, stock its entries consumed,
// sales orders and sales invoices.
export async function costing(m: EntityManager, ids: string[]) {
	const by = async (sql: string) => {
		const rows: Row[] = await m.query(sql, [ids]);
		return new Map(rows.map((row) => [row.id as string, row]));
	};
	const [timesheets, purchases, consumed, sales, billed, claims] = await Promise.all([
		by(`SELECT l."projectId" AS id, SUM(l."costingAmount")::text AS costing, SUM(l."billingAmount")::text AS billable,
				SUM(l.hours)::text AS hours, MIN(l."fromTime") AS start, MAX(l."toTime") AS "end"
			 FROM timesheet_logs l JOIN documents d ON d.id = l."parentId"
			 WHERE d.docstatus = 1 AND l."projectId" = ANY($1::uuid[]) GROUP BY l."projectId"`),
		by(`SELECT i."projectId" AS id, SUM(i."baseNetAmount")::text AS amount
			 FROM purchase_invoice_items i JOIN documents d ON d.id = i."parentId" JOIN items it ON it.id = i."itemId"
			 WHERE d.docstatus = 1 AND NOT it."isStockItem" AND i."projectId" = ANY($1::uuid[]) GROUP BY i."projectId"`),
		// What each entry took out of stock, net, plus its additional costs (a manufacture nets to nothing).
		by(`SELECT s."projectId" AS id, SUM(COALESCE(ac.cost, 0) - COALESCE(sv.value, 0))::text AS amount
			 FROM stock_entries s JOIN documents d ON d.id = s.id
			 LEFT JOIN LATERAL (SELECT SUM(e."stockValueDifference") AS value FROM stock_ledger_entries e
				WHERE e."companyId" = d."companyId" AND e."voucherType" = 'Stock Entry' AND e."voucherNo" = d.name) sv ON true
			 LEFT JOIN LATERAL (SELECT SUM(r."additionalCost") AS cost FROM stock_entry_items r WHERE r."parentId" = s.id) ac
				ON true
			 WHERE d.docstatus = 1 AND s.purpose <> 'Material Receipt' AND s."projectId" = ANY($1::uuid[])
			 GROUP BY s."projectId"`),
		by(`SELECT o."projectId" AS id, SUM(o."baseNetTotal")::text AS amount FROM sales_orders o JOIN documents d ON d.id = o.id
			 WHERE d.docstatus = 1 AND o."projectId" = ANY($1::uuid[]) GROUP BY o."projectId"`),
		by(`SELECT i."projectId" AS id, SUM(i."baseNetTotal")::text AS amount FROM sales_invoices i JOIN documents d ON d.id = i.id
			 WHERE d.docstatus = 1 AND i."projectId" = ANY($1::uuid[]) GROUP BY i."projectId"`),
		// Approved expense claims: each row's project, else the claim's.
		by(`SELECT COALESCE(r."projectId", c."projectId") AS id, SUM(r."sanctionedAmount")::text AS amount
			 FROM expense_claim_details r JOIN expense_claims c ON c.id = r."parentId" JOIN documents d ON d.id = c.id
			 WHERE d.docstatus = 1 AND c."approvalStatus" = 'Approved' AND COALESCE(r."projectId", c."projectId") = ANY($1::uuid[])
			 GROUP BY 1`),
	]);
	return (id: string) => {
		const sheet = timesheets.get(id);
		const totalCostingAmount = dec(sheet?.costing);
		const totalPurchaseCost = dec(purchases.get(id)?.amount);
		const totalConsumedMaterialCost = dec(consumed.get(id)?.amount);
		const totalBilledAmount = dec(billed.get(id)?.amount);
		const totalExpenseClaim = dec(claims.get(id)?.amount);
		const grossMargin = totalBilledAmount
			.minus(totalCostingAmount)
			.minus(totalPurchaseCost)
			.minus(totalConsumedMaterialCost)
			.minus(totalExpenseClaim);
		return {
			actualStartDate: sheet?.start ?? null,
			actualEndDate: sheet?.end ?? null,
			actualTime: dec(sheet?.hours),
			totalCostingAmount,
			totalBillableAmount: dec(sheet?.billable),
			totalPurchaseCost,
			totalConsumedMaterialCost,
			totalSalesAmount: dec(sales.get(id)?.amount),
			totalBilledAmount,
			totalExpenseClaim,
			grossMargin,
			perGrossMargin: totalBilledAmount.isZero()
				? ZERO
				: grossMargin.div(totalBilledAmount).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
		};
	};
}

// An Open project its tasks bring to 100% is Completed, a Completed one below 100% Open again.
async function syncProjectStatus(m: EntityManager, projectId: string | null) {
	if (!projectId) return;
	const project = await m.findOneByOrFail(Project, { id: projectId });
	if (project.status === "Cancelled" || project.percentCompleteMethod === "Manual") return;
	const tasks = await m.find(Task, { where: { projectId } });
	if (!tasks.length) return;
	const complete = percentComplete(project, tasks).eq(100);
	const status = complete ? "Completed" : "Open";
	if (status !== project.status) await m.update(Project, { id: project.id }, { status });
}

const checkDates = (input: Row, start: string, end: string, label: string) => {
	if (input[start] && input[end] && input[end] < input[start]) {
		throw invalid(`'Expected Start Date' can not be greater than 'Expected End Date' for ${label}`);
	}
};

// Users of the company, each once (a project's team, an update's reporters).
async function checkUsers(m: EntityManager, companyId: string, rows: Row[]) {
	const seen = new Set<string>();
	for (const [index, row] of rows.entries()) {
		if (!(await m.existsBy(UserRole, { companyId, userId: row.userId })))
			throw invalid(`Row ${index + 1}: User does not exist`);
		if (seen.has(row.userId)) throw invalid(`Row ${index + 1}: User is listed twice`);
		seen.add(row.userId);
	}
}

// A new project's tasks from its template: dated from its expected start, with their dependencies.
async function tasksFromTemplate(m: EntityManager, companyId: string, project: Row) {
	const rows = await m.find(ProjectTemplateTask, {
		where: { parentId: project.projectTemplateId },
		order: { idx: "ASC" },
	});
	const naming = new NamingSeriesService();
	const made: Task[] = [];
	for (const row of rows) {
		const start = project.expectedStartDate ? addDays(project.expectedStartDate, row.start) : null;
		const task = await m.save(
			Task,
			m.create(Task, {
				companyId,
				name: await naming.next(m, companyId, `TASK-${new Date().getUTCFullYear()}`),
				subject: row.subject,
				projectId: project.id,
				status: "Open",
				priority: "Medium",
				expStartDate: start,
				expEndDate: start ? addDays(start, row.duration) : null,
				taskWeight: row.taskWeight,
				taskTypeId: row.taskTypeId,
				description: row.description,
				isGroup: false,
			}),
		);
		made.push(task);
		if (row.dependsOnRow) {
			await m.insert(TaskDependency, {
				companyId,
				parentId: task.id,
				idx: 1,
				taskId: made[row.dependsOnRow - 1].id,
			});
		}
	}
}

export const projectRules: Record<
	| "Project"
	| "Task"
	| "Activity Type"
	| "Activity Cost"
	| "Project Type"
	| "Task Type"
	| "Project Template"
	| "Project Update"
	| "Expense Claim Type",
	MasterRule
> = {
	Project: {
		entity: Project,
		name: (input) => input.projectName,
		nameField: "projectName",
		links: {
			customerId: "Customer",
			costCenterId: "Cost Center",
			projectTypeId: "Project Type",
			projectTemplateId: "Project Template",
		},
		children: { users: { entity: ProjectUser } },
		// A template only matters when the project is made.
		fixed: ["projectTemplateId"],
		async afterSave({ m, company, existing }: RuleContext, row) {
			if (!existing && row.projectTemplateId) await tasksFromTemplate(m, company.id, row);
		},
		async validate({ m, company, existing }: RuleContext, input) {
			await checkUsers(m, company.id, input.users as Row[]);
			if (input.projectTemplateId && !input.projectTypeId && !existing) {
				input.projectTypeId = (
					await m.findOneByOrFail(ProjectTemplate, { id: input.projectTemplateId })
				).projectTypeId;
			}
			checkDates(input, "expectedStartDate", "expectedEndDate", input.projectName);
			if (input.percentCompleteMethod === "Manual") {
				const percent = dec(input.percentComplete);
				if (percent.lt(0) || percent.gt(100)) throw invalid("% Complete must be between 0 and 100");
			}
			// Completing by hand needs the tasks done.
			if (input.status === "Completed" && existing?.status !== "Completed") {
				const tasks = existing ? await m.find(Task, { where: { projectId: existing.id } }) : [];
				const percent = percentComplete(input, tasks);
				if (percent.lt(100) && !(input.percentCompleteMethod !== "Manual" && !tasks.length)) {
					throw invalid(
						`Project ${input.projectName} is only ${percent.toString()}% complete. Complete or cancel its tasks first.`,
					);
				}
			}
		},
		async computed(m, rows) {
			if (!rows.length) return;
			const ids = rows.map((row) => row.id);
			const tasks = await m.find(Task, { where: { projectId: In(ids) } });
			const costs = await costing(m, ids);
			for (const row of rows) {
				Object.assign(row, costs(row.id), {
					percentComplete: percentComplete(
						row,
						tasks.filter((task) => task.projectId === row.id),
					),
				});
			}
		},
	},

	Task: {
		entity: Task,
		series: "TASK",
		name: (_input, existing) => existing?.name ?? "",
		links: { projectId: "Project", parentTaskId: "Task", taskTypeId: "Task Type" },
		children: { dependsOn: { entity: TaskDependency, links: { taskId: "Task" } } },
		async validate({ m, company, existing }: RuleContext, input) {
			checkDates(input, "expStartDate", "expEndDate", input.subject);
			// A task of a type without its own weight takes the type's.
			if (input.taskTypeId && input.taskWeight == null) {
				const type = await m.findOneByOrFail(TaskType, { id: input.taskTypeId });
				input.taskWeight = type.weight?.toString() ?? null;
			}
			const progress = dec(input.progress);
			if (progress.lt(0) || progress.gt(100))
				throw invalid("Progress % for a task must be between 0 and 100.");
			if (input.projectId) {
				const project = await m.findOneByOrFail(Project, { companyId: company.id, id: input.projectId });
				if (project.status === "Cancelled" && !existing)
					throw invalid(`Project ${project.name} is cancelled`);
			}
			if (input.status === "Completed") {
				input.completedOn ??= today();
				if (input.completedOn > today()) throw invalid("Completed On cannot be greater than Today");
				if (existing?.status !== "Completed") {
					for (const row of input.dependsOn as Row[]) {
						const dependency = await m.findOneByOrFail(Task, { id: row.taskId });
						if (!DONE.includes(dependency.status)) {
							throw invalid(
								`Cannot complete task ${existing?.name ?? input.subject} as its dependent task ${dependency.name} is not completed / cancelled.`,
							);
						}
					}
				}
			} else {
				input.completedOn = null;
			}
			if (input.parentTaskId) {
				const parent = await m.findOneByOrFail(Task, { id: input.parentTaskId });
				if (!parent.isGroup) throw invalid(`Parent Task ${parent.name} must be a Group Task`);
				if (parent.projectId !== input.projectId) {
					throw invalid(
						`Parent Task ${parent.name} is not in this task's project. Pick a group task of the same project.`,
					);
				}
			}
			if (existing && !input.isGroup && (await m.existsBy(Task, { parentTaskId: existing.id }))) {
				throw invalid(`Task ${existing.name} has child tasks and must stay a group`);
			}
			// Neither the dependencies nor the parents may lead back to this task.
			if (existing) {
				const reaches = async (start: string[], next: (id: string) => Promise<string[]>) => {
					const seen = new Set<string>();
					const queue = [...start];
					while (queue.length) {
						const id = queue.shift()!;
						if (id === existing.id) return true;
						if (seen.has(id)) continue;
						seen.add(id);
						queue.push(...(await next(id)));
					}
					return false;
				};
				const dependencies = (input.dependsOn as Row[]).map((row) => row.taskId);
				const viaDependencies = await reaches(dependencies, async (id) =>
					(await m.find(TaskDependency, { where: { parentId: id } })).map((row) => row.taskId),
				);
				const viaParents = input.parentTaskId
					? await reaches([input.parentTaskId], async (id) => {
							const task = await m.findOneByOrFail(Task, { id });
							return task.parentTaskId ? [task.parentTaskId] : [];
						})
					: false;
				if (viaDependencies || viaParents) throw invalid("Circular Reference Error");
			}
		},
		async afterSave({ m, existing }: RuleContext, row) {
			await syncProjectStatus(m, row.projectId);
			if (existing?.projectId && existing.projectId !== row.projectId)
				await syncProjectStatus(m, existing.projectId);
		},
		async computed(m, rows) {
			if (!rows.length) return;
			const totals: Row[] = await m.query(
				`SELECT l."taskId" AS id, SUM(l.hours)::text AS hours, SUM(l."costingAmount")::text AS costing,
					SUM(l."billingAmount")::text AS billing
				 FROM timesheet_logs l JOIN documents d ON d.id = l."parentId"
				 WHERE d.docstatus = 1 AND l."taskId" = ANY($1::uuid[]) GROUP BY l."taskId"`,
				[rows.map((row) => row.id)],
			);
			const byId = new Map(totals.map((total) => [total.id, total]));
			for (const row of rows) {
				const total = byId.get(row.id);
				Object.assign(row, {
					actualTime: dec(total?.hours),
					totalCostingAmount: dec(total?.costing),
					totalBillingAmount: dec(total?.billing),
					overdue: !DONE.includes(row.status) && Boolean(row.expEndDate) && row.expEndDate < today(),
				});
			}
		},
	},

	"Activity Type": {
		entity: ActivityType,
		name: (input) => input.activityType,
		nameField: "activityType",
		async validate(_ctx, input) {
			input.costingRate ??= "0";
			input.billingRate ??= "0";
		},
	},

	"Activity Cost": {
		entity: ActivityCost,
		series: "AC",
		name: (_input, existing) => existing?.name ?? "",
		links: { activityTypeId: "Activity Type", employeeId: "Employee" },
		async validate({ m, company, existing }: RuleContext, input) {
			input.costingRate ??= "0";
			input.billingRate ??= "0";
			const [taken] = await m.query(
				`SELECT c.name FROM activity_costs c WHERE c."companyId" = $1 AND c."activityTypeId" = $2
				 AND c."employeeId" IS NOT DISTINCT FROM $3 AND c.id IS DISTINCT FROM $4 LIMIT 1`,
				[company.id, input.activityTypeId, input.employeeId, existing?.id ?? null],
			);
			if (taken) {
				const type = await m.findOneByOrFail(ActivityType, { id: input.activityTypeId });
				throw invalid(
					input.employeeId
						? `Activity Cost exists for this Employee against Activity Type - ${type.name}`
						: `Default Activity Cost exists for Activity Type - ${type.name}`,
				);
			}
		},
	},

	"Project Type": {
		entity: ProjectType,
		name: (input) => input.projectType,
		nameField: "projectType",
	},

	"Task Type": {
		entity: TaskType,
		name: (input) => input.taskType,
		nameField: "taskType",
	},

	"Project Template": {
		entity: ProjectTemplate,
		name: (input) => input.templateName,
		nameField: "templateName",
		links: { projectTypeId: "Project Type" },
		children: { tasks: { entity: ProjectTemplateTask, links: { taskTypeId: "Task Type" } } },
		async validate(_ctx, input) {
			for (const [index, row] of (input.tasks as Row[]).entries()) {
				if (row.dependsOnRow && row.dependsOnRow >= index + 1) {
					throw invalid(`Row ${index + 1}: a task can only depend on an earlier row`);
				}
			}
		},
	},

	"Project Update": {
		entity: ProjectUpdate,
		series: "PROJ-UPD",
		name: (_input, existing) => existing?.name ?? "",
		links: { projectId: "Project" },
		children: { users: { entity: ProjectUpdateUser } },
		fixed: ["projectId", "date"],
		// Each user reports only their own progress.
		async validate({ m, company, existing, actorId }: RuleContext, input) {
			await checkUsers(m, company.id, input.users as Row[]);
			if (!existing) return;
			const saved = await m.find(ProjectUpdateUser, { where: { parentId: existing.id } });
			const before = new Map(saved.map((row) => [row.userId, row.progress ?? null]));
			for (const row of input.users as Row[]) {
				if (row.userId === actorId) continue;
				if ((before.get(row.userId) ?? null) !== (row.progress ?? null)) {
					const user = await m.findOneByOrFail(User, { id: row.userId });
					throw invalid(`Only ${user.email} can change their own progress`);
				}
			}
		},
	},

	"Expense Claim Type": {
		entity: ExpenseClaimType,
		name: (input) => input.expenseType,
		nameField: "expenseType",
		links: { defaultAccountId: "Account" },
		async validate({ m, company }, input) {
			const account = await m.findOneByOrFail(Account, { companyId: company.id, id: input.defaultAccountId });
			if (account.isGroup || account.disabled)
				throw invalid(`${account.name} must be an enabled ledger account`);
		},
	},
};

import { addDays, addMonths } from "../../shared";
import { EntityManager, In } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { NamingSeriesService } from "../naming-series/naming-series.service";
import { Document } from "../platform/entities/document.entity";
import { AssetMaintenanceTeamMember } from "../setup/entities/masters.entity";
import type { MasterRule } from "../setup/master-rules";
import { today, type Row } from "../transactions/document-tables";
import { Asset, AssetMaintenanceLog, AssetMaintenanceTask } from "./entities/assets.entity";

// Asset maintenance, restated from ERPNext: a plan of recurring tasks per asset, each assigned to a member of the
// maintenance team. Every active task with a due date has one open (draft) maintenance log; submitting the log as
// Completed moves the task's next due date on by its periodicity.

const invalid = (message: string) => new BusinessRuleException(message);

const PERIOD_MONTHS: Record<string, number> = {
	Monthly: 1,
	Quarterly: 3,
	"Half-yearly": 6,
	Yearly: 12,
	"2 Yearly": 24,
	"3 Yearly": 36,
};

// The next due date: one period after the start, or after the last completion when that is later. None once past
// the task's end date.
export function nextDueDate(
	periodicity: string,
	startDate: string | null,
	endDate: string | null,
	lastCompletionDate: string | null,
): string | null {
	let from = startDate ?? today();
	if (lastCompletionDate && (!startDate || lastCompletionDate > startDate)) from = lastCompletionDate;
	const next =
		periodicity === "Daily"
			? addDays(from, 1)
			: periodicity === "Weekly"
				? addDays(from, 7)
				: addMonths(from, PERIOD_MONTHS[periodicity]);
	if (
		endDate &&
		((startDate && startDate >= endDate) ||
			(lastCompletionDate && lastCompletionDate >= endDate) ||
			next > endDate)
	) {
		return null;
	}
	return next;
}

const LOG_SERIES = "ACC-AML";

// The validation and log upkeep of an Asset Maintenance plan (a master: see MASTER_RULES).
export const maintenancePlanRules: Pick<MasterRule, "validate" | "afterSave"> = {
	async validate({ m, company, existing }, input) {
		const asset = await m.findOneBy(Asset, { companyId: company.id, id: input.assetId });
		const doc = asset ? await m.findOneBy(Document, { id: asset.id }) : null;
		if (!asset || !doc) throw invalid("Asset does not exist");
		if (doc.docstatus !== 1) throw invalid(`Asset ${doc.name} must be submitted`);
		input.assetName = doc.name;

		const members = new Set(
			(
				await m.find(AssetMaintenanceTeamMember, {
					where: { companyId: company.id, parentId: input.assetMaintenanceTeamId },
				})
			).map((row) => row.userId),
		);
		const saved = existing
			? await m.find(AssetMaintenanceTask, { where: { companyId: company.id, parentId: existing.id } })
			: [];
		const savedIds = new Set(saved.map((task) => task.id));
		for (const [index, task] of (input.tasks as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			if (task.id && !savedIds.has(task.id)) task.id = undefined;
			// Completions come from submitted logs; a form that leaves the date out keeps it.
			if (task.id) task.lastCompletionDate ??= saved.find((row) => row.id === task.id)!.lastCompletionDate;
			if (task.endDate && task.startDate >= task.endDate) {
				throw invalid(`Start date should be less than end date for task ${task.maintenanceTask}`);
			}
			task.nextDueDate ??= nextDueDate(
				task.periodicity,
				task.startDate,
				task.endDate,
				task.lastCompletionDate,
			);
			if (task.nextDueDate && task.nextDueDate < task.startDate) {
				throw invalid(`${label}: Next Due Date cannot be before the Start Date`);
			}
			if (task.maintenanceStatus === "Cancelled") continue;
			task.maintenanceStatus = task.nextDueDate && task.nextDueDate < today() ? "Overdue" : "Planned";
			if (!task.assignToId) throw invalid(`${label}: assign the task to a member of the team`);
			if (!members.has(task.assignToId)) {
				throw invalid(`${label}: the assignee is not a member of the maintenance team`);
			}
		}

		// A removed task takes its open logs with it; one with submitted logs must be cancelled instead.
		const kept = new Set((input.tasks as Row[]).map((task) => task.id).filter(Boolean));
		const removed = saved.filter((task) => !kept.has(task.id));
		if (!removed.length) return;
		const logs = await m.find(AssetMaintenanceLog, { where: { taskId: In(removed.map((task) => task.id)) } });
		const docs = logs.length ? await m.find(Document, { where: { id: In(logs.map((log) => log.id)) } }) : [];
		const submitted = docs.find((row) => row.docstatus !== 0);
		if (submitted) {
			throw invalid(
				`A removed task has Asset Maintenance Log ${submitted.name}; set the task's status to Cancelled instead`,
			);
		}
		if (docs.length) await m.delete(Document, { id: In(docs.map((row) => row.id)) });
	},

	async afterSave({ m, company }, row) {
		await syncMaintenanceLogs(m, company.id, row);
	},
};

// Each active task with a due date gets one open log (created, or updated to the task's due date); open logs of
// cancelled tasks are cancelled.
export async function syncMaintenanceLogs(m: EntityManager, companyId: string, plan: Row) {
	const tasks = await m.find(AssetMaintenanceTask, { where: { companyId, parentId: plan.id } });
	const logs = await m.find(AssetMaintenanceLog, { where: { companyId, assetMaintenanceId: plan.id } });
	const drafts = logs.length
		? new Set(
				(await m.find(Document, { where: { id: In(logs.map((log) => log.id)), docstatus: 0 } })).map(
					(doc) => doc.id,
				),
			)
		: new Set<string>();
	const naming = new NamingSeriesService();
	for (const task of tasks) {
		const open = logs.find(
			(log) =>
				log.taskId === task.id &&
				drafts.has(log.id) &&
				["Planned", "Overdue"].includes(log.maintenanceStatus),
		);
		if (task.maintenanceStatus === "Cancelled") {
			if (open) await m.update(AssetMaintenanceLog, { id: open.id }, { maintenanceStatus: "Cancelled" });
			continue;
		}
		if (open) {
			await m.update(
				AssetMaintenanceLog,
				{ id: open.id },
				{ dueDate: task.nextDueDate, periodicity: task.periodicity },
			);
			continue;
		}
		if (!task.nextDueDate) continue;
		const name = await naming.next(m, companyId, `${LOG_SERIES}-${new Date().getUTCFullYear()}`);
		const doc = await m.save(
			Document,
			m.create(Document, { companyId, doctype: "Asset Maintenance Log", name }),
		);
		await m.insert(AssetMaintenanceLog, {
			id: doc.id,
			companyId,
			assetMaintenanceId: plan.id,
			taskId: task.id,
			assetId: plan.assetId,
			dueDate: task.nextDueDate,
			maintenanceStatus: "Planned",
			periodicity: task.periodicity,
			completionDate: null,
			actionsPerformed: null,
		});
	}
}

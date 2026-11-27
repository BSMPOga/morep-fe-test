import { Injectable } from "@nestjs/common";
import Decimal from "decimal.js";
import { DataSource } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { Project, Task } from "../setup/entities/masters.entity";
import { today } from "../transactions/document-tables";
import { costing, percentComplete } from "./projects-rules";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const DONE = ["Completed", "Cancelled"];
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86400000;
const money = (value: Decimal) => value.toFixed(2);
// Numbers read as text from SQL, without trailing zeros.
const plain = (rows: Row[], fields: string[]) =>
	rows.map((row) => ({
		...row,
		...Object.fromEntries(
			fields.map((field) => [field, row[field] == null ? null : new Decimal(row[field]).toString()]),
		),
	}));

export interface ProjectsFilters {
	fromDate?: string;
	toDate?: string;
	projectId?: string;
}

// The project reports (ERPNext's project_summary, daily_timesheet_summary, timesheet_billing_summary and
// delayed_tasks_summary), scoped to the company.
@Injectable()
export class ProjectsReportsService {
	constructor(private readonly dataSource: DataSource) {}

	private date(value: string | undefined, fallback: string, field: string) {
		if (!value) return fallback;
		if (!isoDate.test(value)) throw new BusinessRuleException(`${field} must be a date (YYYY-MM-DD)`);
		return value;
	}

	// Per project: its tasks (total, completed, overdue), percent complete, costing, billed and margin.
	async projectSummary(companyId: string) {
		const m = this.dataSource.manager;
		const projects = await m.find(Project, { where: { companyId }, order: { name: "ASC" } });
		if (!projects.length) return [];
		const tasks = await m.find(Task, { where: { companyId } });
		const costs = await costing(
			m,
			projects.map((project) => project.id),
		);
		return projects.map((project) => {
			const own = tasks.filter((task) => task.projectId === project.id);
			const cost = costs(project.id);
			return {
				projectId: project.id,
				project: project.name,
				status: project.status,
				totalTasks: own.length,
				completedTasks: own.filter((task) => task.status === "Completed").length,
				overdueTasks: own.filter(
					(task) => !DONE.includes(task.status) && task.expEndDate && task.expEndDate < today(),
				).length,
				percentComplete: percentComplete(project, own).toString(),
				totalCostingAmount: money(cost.totalCostingAmount),
				totalExpenseClaim: money(cost.totalExpenseClaim),
				totalBilledAmount: money(cost.totalBilledAmount),
				grossMargin: money(cost.grossMargin),
			};
		});
	}

	// The logs of submitted timesheets in a period.
	async dailyTimesheetSummary(companyId: string, filters: ProjectsFilters) {
		const from = this.date(filters.fromDate, today(), "fromDate");
		const to = this.date(filters.toDate, today(), "toDate");
		const rows: Row[] = await this.dataSource.query(
			`SELECT d.name AS timesheet, COALESCE(e.name, u.email) AS employee, l."fromTime", l."toTime",
				l.hours::text AS hours, a.name AS "activityType", p.name AS project, k.name AS task, l."isBillable",
				l."billingAmount"::text AS "billingAmount"
			 FROM timesheet_logs l JOIN timesheets t ON t.id = l."parentId" JOIN documents d ON d.id = t.id
			 JOIN activity_types a ON a.id = l."activityTypeId"
			 LEFT JOIN employees e ON e.id = t."employeeId" LEFT JOIN users u ON u.id = t."userId"
			 LEFT JOIN projects p ON p.id = l."projectId" LEFT JOIN tasks k ON k.id = l."taskId"
			 WHERE t."companyId" = $1 AND d.docstatus = 1 AND l."fromTime"::date BETWEEN $2 AND $3
			 ORDER BY l."fromTime"`,
			[companyId, from, to],
		);
		return plain(rows, ["hours", "billingAmount"]);
	}

	// Per employee (or user) and project in a period: hours, billable hours, billing amount and what is billed.
	async timesheetBillingSummary(companyId: string, filters: ProjectsFilters) {
		const from = this.date(filters.fromDate, "1900-01-01", "fromDate");
		const to = this.date(filters.toDate, today(), "toDate");
		const rows: Row[] = await this.dataSource.query(
			`SELECT COALESCE(e.name, u.email) AS employee, p.name AS project,
				SUM(l.hours)::text AS hours, SUM(l."billingHours")::text AS "billingHours",
				SUM(l."billingAmount")::text AS "billingAmount",
				SUM(GREATEST(l."billedAmount", ROUND(l."billingAmount" * t."perBilled" / 100, 2)))::text AS "billedAmount"
			 FROM timesheet_logs l JOIN timesheets t ON t.id = l."parentId" JOIN documents d ON d.id = t.id
			 LEFT JOIN employees e ON e.id = t."employeeId" LEFT JOIN users u ON u.id = t."userId"
			 LEFT JOIN projects p ON p.id = l."projectId"
			 WHERE t."companyId" = $1 AND d.docstatus = 1 AND l."fromTime"::date BETWEEN $2 AND $3
			 GROUP BY 1, 2 ORDER BY 1, 2`,
			[companyId, from, to],
		);
		return plain(rows, ["hours", "billingHours", "billingAmount", "billedAmount"]);
	}

	// Open tasks past their expected end, and tasks completed after it, with the delay in days.
	async delayedTasksSummary(companyId: string, filters: ProjectsFilters) {
		const rows: Row[] = await this.dataSource.query(
			`SELECT k.name AS task, k.subject, p.name AS project, k.status, k."expEndDate"::text AS "expEndDate",
				k."completedOn"::text AS "completedOn"
			 FROM tasks k LEFT JOIN projects p ON p.id = k."projectId"
			 WHERE k."companyId" = $1 AND k."expEndDate" IS NOT NULL AND k.status <> 'Cancelled'
				AND ($2::uuid IS NULL OR k."projectId" = $2)`,
			[companyId, filters.projectId || null],
		);
		const now = today();
		return rows
			.map((row) => {
				const end = row.completedOn ?? (DONE.includes(row.status) ? row.expEndDate : now);
				return { ...row, delay: day(end) - day(row.expEndDate) };
			})
			.filter((row) => row.delay > 0)
			.sort((a, b) => b.delay - a.delay);
	}
}

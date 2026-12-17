import { Injectable } from "@nestjs/common";
import { UserRole } from "../roles/entities/user-role.entity";
import { timesheetSchema } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { Company } from "../company/entities/company.entity";
import { DocumentHandler, DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { ActivityCost, ActivityType, Employee, Item, Project, Task } from "../setup/entities/masters.entity";
import {
	bodyOf,
	copyDocument,
	dec,
	DoctypeTables,
	documentRows,
	Row,
	today,
	writeDocument,
	ZERO,
} from "../transactions/document-tables";
import { User } from "../users/entities/user.entity";
import { Timesheet, TimesheetLog } from "./entities/projects.entity";

const invalid = (message: string) => new BusinessRuleException(message);
const money2 = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export const TIMESHEET_TABLES: DoctypeTables = {
	header: Timesheet,
	children: { timeLogs: TimesheetLog },
	series: "TS",
};

// Timesheets (validation, rates, storage, statuses, submit and cancel), the sales invoice made from one, and what
// sales invoices billing them do to them.
@Injectable()
export class ProjectsService {
	constructor(private readonly dataSource: DataSource) {}

	store(): DocumentStore {
		return {
			save: (m, doc, body) => this.save(m, doc, body),
			load: (m, doc) => this.load(m, doc),
			copy: (m, from, to) =>
				copyDocument(m, "Timesheet", TIMESHEET_TABLES, from, to, {
					header: { totalBilledAmount: ZERO, perBilled: ZERO },
				}),
		};
	}

	handler(): DocumentHandler {
		return {
			onSubmit: (m, doc) => documentRows(m, "Timesheet", TIMESHEET_TABLES, doc.id).then(() => undefined),
			onCancel: async (m, doc) => {
				const [invoice] = await m.query(
					`SELECT d.name FROM sales_invoice_items i JOIN documents d ON d.id = i."parentId"
					 WHERE i."timesheetId" = $1 AND d.docstatus = 1
					 UNION ALL
					 SELECT d.name FROM sales_invoice_timesheets t JOIN documents d ON d.id = t."parentId"
					 WHERE t."timesheetId" = $1 AND d.docstatus = 1 LIMIT 1`,
					[doc.id],
				);
				if (invoice)
					throw invalid(`Cannot cancel Timesheet ${doc.name}: Sales Invoice ${invoice.name} bills it`);
				const [slip] = await m.query(
					`SELECT d.name FROM salary_slip_timesheets t JOIN documents d ON d.id = t."parentId"
					 WHERE t."timesheetId" = $1 AND d.docstatus = 1 LIMIT 1`,
					[doc.id],
				);
				if (slip) throw invalid(`Cannot cancel Timesheet ${doc.name}: Salary Slip ${slip.name} pays it`);
			},
		};
	}

	status(docstatus: number, header: Row | null) {
		if (docstatus === 2) return "Cancelled";
		if (docstatus === 0 || !header) return "Draft";
		const billed = dec(header.perBilled);
		return billed.gte(100) ? "Billed" : billed.gt(0) ? "Partially Billed" : "Submitted";
	}

	async summaries(docs: Document[]): Promise<Row[]> {
		const m = this.dataSource.manager;
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length ? await m.find(Timesheet, { where: { id: In(ids) } }) : [];
		const employees = headers.length
			? await m.find(Employee, {
					where: { id: In(headers.map((row) => row.employeeId).filter((id): id is string => Boolean(id))) },
				})
			: [];
		const users = headers.length
			? await m.find(User, {
					where: { id: In(headers.map((row) => row.userId).filter((id): id is string => Boolean(id))) },
				})
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		const employeeName = new Map<string, string>([
			...employees.map((row): [string, string] => [row.id, row.name]),
			...users.map((row): [string, string] => [row.id, row.email]),
		]);
		return docs.map((doc) => {
			const header = byId.get(doc.id) ?? null;
			return {
				...doc,
				status: this.status(doc.docstatus, header),
				employee: header ? employeeName.get(header.employeeId ?? header.userId ?? "") : null,
				totalHours: header?.totalHours ?? null,
				totalBillableAmount: header?.totalBillableAmount ?? null,
			};
		});
	}

	private async load(m: EntityManager, doc: Document): Promise<Row | null> {
		const header = await m.findOne(Timesheet, { where: { id: doc.id } });
		if (!header) return null;
		const { children } = await documentRows(m, "Timesheet", TIMESHEET_TABLES, doc.id);
		return { ...bodyOf(header, children), status: this.status(doc.docstatus, header) };
	}

	private async save(m: EntityManager, doc: Document, body: unknown) {
		const parsed = timesheetSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		// The employee's time, or (for someone who is not an employee) a user's.
		if (!input.employeeId && !input.userId) throw invalid("Set the Employee or the User whose time this is");
		const employee = input.employeeId
			? await m.findOneBy(Employee, { companyId: company.id, id: input.employeeId })
			: null;
		if (input.employeeId && !employee) throw invalid("Employee does not exist");
		if (employee && employee.status !== "Active") throw invalid(`Employee ${employee.name} is not active`);
		if (input.userId && !(await m.existsBy(UserRole, { companyId: company.id, userId: input.userId }))) {
			throw invalid("User does not exist");
		}

		const logs: Row[] = [];
		for (const [index, row] of (input.timeLogs as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const type = await m.findOneBy(ActivityType, { companyId: company.id, id: row.activityTypeId });
			if (!type) throw invalid(`${label}: Activity Type is mandatory.`);
			if (type.disabled) throw invalid(`${label}: Activity Type ${type.name} is disabled`);
			const fromTime = new Date(row.fromTime);
			const toTime = new Date(row.toTime);
			if (!(toTime > fromTime)) throw invalid(`${label}: To Time must be after From Time`);
			const hours = row.hours
				? dec(row.hours)
				: new Decimal(toTime.getTime() - fromTime.getTime()).div(3600000).toDecimalPlaces(4);
			if (!hours.gt(0)) throw invalid(`${label}: Hours value must be greater than zero.`);

			let projectId: string | null = row.projectId;
			if (row.taskId) {
				const task = await m.findOneBy(Task, { companyId: company.id, id: row.taskId });
				if (!task) throw invalid(`${label}: Task does not exist`);
				if (task.status === "Cancelled")
					throw invalid(`Cannot log time against cancelled Tasks: ${task.name}`);
				if (task.projectId && projectId && task.projectId !== projectId) {
					throw invalid(`${label}: Task ${task.name} does not belong to this project`);
				}
				projectId ??= task.projectId;
			}
			if (projectId) {
				const project = await m.findOneBy(Project, { companyId: company.id, id: projectId });
				if (!project) throw invalid(`${label}: Project does not exist`);
				if (project.status === "Cancelled") throw invalid(`${label}: Project ${project.name} is cancelled`);
			}

			// The employee's time may not overlap their other rows here or on other timesheets.
			for (const [other, earlier] of logs.entries()) {
				if (earlier.fromTime < toTime && earlier.toTime > fromTime) {
					throw invalid(`${label}: overlaps with row ${other + 1}`);
				}
			}
			// Overlaps are per employee, else per user.
			const [overlap] = await m.query(
				`SELECT d.name FROM timesheet_logs l JOIN timesheets t ON t.id = l."parentId" JOIN documents d ON d.id = t.id
				 WHERE ${employee ? `t."employeeId" = $1` : `t."userId" = $1 AND t."employeeId" IS NULL`}
				 AND t.id <> $2 AND d.docstatus <> 2 AND l."fromTime" < $4 AND l."toTime" > $3 LIMIT 1`,
				[employee?.id ?? input.userId, doc.id, fromTime, toTime],
			);
			if (overlap) {
				throw invalid(`${label}: From Time and To Time of ${doc.name} is overlapping with ${overlap.name}`);
			}

			const rates = await this.rates(m, company.id, employee?.id ?? null, type);
			const costingRate = row.costingRate ? dec(row.costingRate) : rates.costingRate;
			const billingRate = row.billingRate ? dec(row.billingRate) : rates.billingRate;
			const billingHours = row.isBillable ? (row.billingHours ? dec(row.billingHours) : hours) : ZERO;
			logs.push({
				activityTypeId: type.id,
				fromTime,
				toTime,
				hours,
				projectId,
				taskId: row.taskId,
				isBillable: row.isBillable,
				billingHours,
				billingRate,
				billingAmount: money2(billingHours.mul(billingRate)),
				costingRate,
				costingAmount: money2(hours.mul(costingRate)),
				billedAmount: ZERO,
				salarySlipId: null,
			});
		}
		const sum = (field: string) => logs.reduce((total, row) => total.plus(row[field]), ZERO);
		await writeDocument(
			m,
			TIMESHEET_TABLES,
			doc,
			{
				employeeId: employee?.id ?? null,
				userId: input.userId,
				note: input.note,
				totalHours: sum("hours"),
				totalBillableHours: sum("billingHours"),
				totalBillableAmount: sum("billingAmount"),
				totalCostingAmount: sum("costingAmount"),
				totalBilledAmount: ZERO,
				perBilled: ZERO,
			},
			{ timeLogs: logs },
		);
	}

	// The employee's activity cost, else the activity type's default cost, else the activity type's own rates.
	private async rates(m: EntityManager, companyId: string, employeeId: string | null, type: ActivityType) {
		const own = employeeId
			? await m.findOneBy(ActivityCost, { companyId, activityTypeId: type.id, employeeId })
			: null;
		if (own) return own;
		const [fallback] = await m
			.find(ActivityCost, {
				where: { companyId, activityTypeId: type.id },
				order: { name: "ASC" },
			})
			.then((rows) => rows.filter((row) => row.employeeId === null));
		return fallback ?? type;
	}

	// A sales invoice for what a submitted timesheet has not yet billed: one row of the service item, its customer the
	// one given or the project's.
	async invoiceFromTimesheet(
		m: EntityManager,
		source: Document,
		options: { itemId?: string; customerId?: string },
	): Promise<{ body: Row }> {
		if (source.docstatus !== 1) throw invalid(`Timesheet ${source.name} is not submitted`);
		const sheet = await m.findOneByOrFail(Timesheet, { id: source.id });
		if (!sheet.totalBillableHours.gt(0)) throw invalid("Invoice can't be made for zero billing hour");
		const unbilled = sheet.totalBillableAmount.minus(sheet.totalBilledAmount);
		if (!unbilled.gt(0)) throw invalid("Invoice already created for all billing hours");
		if (!options.itemId) throw invalid("Choose the service item to bill");
		const item = await m.findOneBy(Item, { companyId: source.companyId, id: options.itemId });
		if (!item) throw invalid("Item does not exist");
		const logs = await m.find(TimesheetLog, { where: { parentId: sheet.id } });
		const projects = [...new Set(logs.filter((row) => row.isBillable).map((row) => row.projectId))];
		const projectId = projects.length === 1 ? projects[0] : null;
		const project = projectId ? await m.findOneByOrFail(Project, { id: projectId }) : null;
		const customerId = options.customerId ?? project?.customerId;
		if (!customerId) throw invalid("Choose a customer: the timesheet's project has none");
		const hours = sheet.totalBillableHours.mul(unbilled).div(sheet.totalBillableAmount).toDecimalPlaces(4);
		return {
			body: {
				customerId,
				postingDate: today(),
				projectId,
				ignorePricingRule: true,
				items: [
					{
						itemId: item.id,
						qty: hours.toString(),
						rate: unbilled.div(hours).toDecimalPlaces(4).toString(),
						timesheetId: sheet.id,
					},
				],
			},
		};
	}

	// A sales invoice row billing a submitted timesheet of the company.
	async checkTimesheetRow(m: EntityManager, companyId: string, timesheetId: string, label: string) {
		const sheet = await m.findOneBy(Timesheet, { companyId, id: timesheetId });
		const doc = sheet ? await m.findOneByOrFail(Document, { id: sheet.id }) : null;
		if (!sheet || !doc) throw invalid(`${label}: Timesheet does not exist`);
		if (doc.docstatus !== 1) throw invalid(`${label}: Timesheet ${doc.name} is not submitted`);
	}

	// Submitting an invoice adds its rows' amounts to their timesheets' billed amount (never beyond what they bill;
	// a cent of rounding is absorbed); cancelling takes it back.
	async bill(
		m: EntityManager,
		rows: { timesheetId: string | null; baseNetAmount: Decimal }[],
		direction: 1 | -1,
	) {
		for (const row of rows) {
			if (!row.timesheetId) continue;
			const sheet = await m.findOneOrFail(Timesheet, {
				where: { id: row.timesheetId },
				lock: { mode: "pessimistic_write" },
			});
			const doc = await m.findOneByOrFail(Document, { id: sheet.id });
			let billed = sheet.totalBilledAmount.plus(row.baseNetAmount.mul(direction));
			if (direction === 1) {
				if (doc.docstatus !== 1) throw invalid(`Timesheet ${doc.name} is not submitted`);
				if (billed.minus(sheet.totalBillableAmount).gt("0.01")) {
					throw invalid("Invoice already created for all billing hours");
				}
				billed = Decimal.min(billed, sheet.totalBillableAmount);
			} else if (billed.lt("0.01")) {
				billed = ZERO;
			}
			sheet.totalBilledAmount = billed;
			sheet.perBilled = sheet.totalBillableAmount.isZero()
				? ZERO
				: billed.div(sheet.totalBillableAmount).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
			await m.save(Timesheet, sheet);
		}
	}

	// Billable logs of submitted timesheets not yet billed (of a customer's projects, or one project).
	async billableTimesheets(companyId: string, filters: { customerId?: string; projectId?: string }) {
		const rows: Row[] = await this.dataSource.query(
			`SELECT l.id AS "timesheetLogId", t.id AS "timesheetId", d.name AS timesheet, l.idx, l."projectId",
				p.name AS project, l."fromTime", l."toTime", l."billingHours"::text AS "billingHours",
				(l."billingAmount" - l."billedAmount")::text AS "billingAmount"
			 FROM timesheet_logs l JOIN timesheets t ON t.id = l."parentId" JOIN documents d ON d.id = t.id
			 LEFT JOIN projects p ON p.id = l."projectId"
			 WHERE t."companyId" = $1 AND d.docstatus = 1 AND l."isBillable" AND l."billingAmount" > l."billedAmount"
				AND t."perBilled" < 100
				AND ($2::uuid IS NULL OR p."customerId" = $2) AND ($3::uuid IS NULL OR l."projectId" = $3)
			 ORDER BY l."fromTime"`,
			[companyId, filters.customerId || null, filters.projectId || null],
		);
		return rows.map((row) => ({
			...row,
			billingHours: new Decimal(row.billingHours).toString(),
			billingAmount: new Decimal(row.billingAmount).toString(),
		}));
	}

	// An invoice's timesheet rows as stored: each a billable log of a submitted timesheet of the company, billing
	// (by default) what is left of it.
	async invoiceTimesheets(m: EntityManager, companyId: string, rows: Row[]) {
		const out: Row[] = [];
		const seen = new Set<string>();
		for (const [index, row] of rows.entries()) {
			const label = `Timesheets row ${index + 1}`;
			const log = await m.findOneBy(TimesheetLog, { companyId, id: row.timesheetLogId });
			const doc = log ? await m.findOneByOrFail(Document, { id: log.parentId }) : null;
			if (!log || !doc) throw invalid(`${label}: Timesheet row does not exist`);
			if (doc.docstatus !== 1) throw invalid(`${label}: Timesheet ${doc.name} is not submitted`);
			if (!log.isBillable) throw invalid(`${label}: Timesheet ${doc.name} row ${log.idx} is not billable`);
			if (seen.has(log.id)) throw invalid(`${label}: Timesheet ${doc.name} row ${log.idx} is listed twice`);
			seen.add(log.id);
			const left = log.billingAmount.minus(log.billedAmount);
			if (!left.gt(0)) throw invalid(`Timesheet ${doc.name} row ${log.idx} is already billed`);
			out.push({
				timesheetId: log.parentId,
				timesheetLogId: log.id,
				projectId: log.projectId,
				billingHours: row.billingHours ? dec(row.billingHours) : log.billingHours,
				billingAmount: row.billingAmount ? dec(row.billingAmount) : left,
			});
		}
		return out;
	}

	// Submitting an invoice adds its timesheet rows' amounts to their logs (never past what the log bills) and to
	// their timesheets' billed totals; cancelling takes them back.
	async billLogs(
		m: EntityManager,
		rows: { timesheetLogId: string; billingAmount: Decimal }[],
		direction: 1 | -1,
	) {
		for (const row of rows) {
			const log = await m.findOneOrFail(TimesheetLog, {
				where: { id: row.timesheetLogId },
				lock: { mode: "pessimistic_write" },
			});
			const doc = await m.findOneByOrFail(Document, { id: log.parentId });
			log.billedAmount = log.billedAmount.plus(row.billingAmount.mul(direction));
			if (direction === 1) {
				if (doc.docstatus !== 1) throw invalid(`Timesheet ${doc.name} is not submitted`);
				if (log.billedAmount.minus(log.billingAmount).gt("0.01")) {
					throw invalid(`Timesheet ${doc.name} row ${log.idx} is already billed`);
				}
			}
			log.billedAmount = Decimal.max(Decimal.min(log.billedAmount, log.billingAmount), 0);
			await m.save(TimesheetLog, log);
			await this.bill(m, [{ timesheetId: log.parentId, baseNetAmount: row.billingAmount }], direction);
		}
	}
}

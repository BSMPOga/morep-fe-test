import { Injectable, NotFoundException } from "@nestjs/common";
import { UserRole } from "../roles/entities/user-role.entity";
import { expenseClaimPaymentSchema, expenseClaimSchema, salarySlipSchema } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { roundMoney } from "../../core/money";
import { writePostedJournal } from "../accounts/journal-tables";
import { Company } from "../company/entities/company.entity";
import { MailService } from "../mail/mail.service";
import { NamingSeriesService } from "../naming-series/naming-series.service";
import { AuditService } from "../platform/audit.service";
import { DocumentHandler, DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { GlLedgerService } from "../platform/gl-ledger.service";
import {
	Account,
	CostCenter,
	Employee,
	ExpenseClaimType,
	Project,
	ProjectUpdate,
	ProjectUpdateUser,
	ProjectUser,
} from "../setup/entities/masters.entity";
import { LedgerChecksService } from "../setup/ledger-checks.service";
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
import { GlLines } from "../transactions/gl-lines";
import { User } from "../users/entities/user.entity";
import {
	ExpenseClaim,
	ExpenseClaimDetail,
	SalarySlip,
	SalarySlipDeduction,
	SalarySlipTimesheet,
	TimesheetLog,
} from "./entities/projects.entity";

const invalid = (message: string) => new BusinessRuleException(message);

export const EXPENSE_CLAIM_TABLES: DoctypeTables = {
	header: ExpenseClaim,
	children: { expenses: ExpenseClaimDetail },
	series: "HR-EXP",
};

export const SALARY_SLIP_TABLES: DoctypeTables = {
	header: SalarySlip,
	children: { timesheets: SalarySlipTimesheet, deductions: SalarySlipDeduction },
	series: "Sal Slip",
};

// The HR documents projects need (an employee's expense claims, salary slips paid by their timesheets) and project
// updates. Restated from HRMS's expense_claim.py and timesheet-based salary_slip.py, and ERPNext's project.py.
@Injectable()
export class ProjectHrService {
	private readonly naming = new NamingSeriesService();

	constructor(
		private readonly dataSource: DataSource,
		private readonly gl: GlLedgerService,
		private readonly checks: LedgerChecksService,
		private readonly audit: AuditService,
		private readonly mail: MailService,
	) {}

	// Shared checks

	private async employee(m: EntityManager, companyId: string, id: string) {
		const employee = await m.findOneBy(Employee, { companyId, id });
		if (!employee) throw invalid("Employee does not exist");
		if (employee.status !== "Active") throw invalid(`Employee ${employee.name} is not active`);
		return employee;
	}

	private async ledger(m: EntityManager, companyId: string, id: string | null, what: string) {
		const account = id ? await m.findOneBy(Account, { companyId, id }) : null;
		if (!account) throw invalid(`Set the ${what}`);
		if (account.isGroup || account.disabled)
			throw invalid(`${what}: ${account.name} must be an enabled ledger account`);
		return account;
	}

	private async project(m: EntityManager, companyId: string, id: string | null, label: string) {
		if (!id) return null;
		const project = await m.findOneBy(Project, { companyId, id });
		if (!project) throw invalid(`${label}: Project does not exist`);
		if (project.status === "Cancelled") throw invalid(`${label}: Project ${project.name} is cancelled`);
		return project.id;
	}

	private async costCenter(m: EntityManager, companyId: string, id: string | null, label: string) {
		if (!id) return null;
		const center = await m.findOneBy(CostCenter, { companyId, id });
		if (!center) throw invalid(`${label}: Cost Center does not exist`);
		if (center.isGroup) throw invalid(`${label}: Cost Center ${center.name} is a group`);
		return center.id;
	}

	private async post(m: EntityManager, company: Company, doc: Document, postingDate: string, lines: GlLines) {
		await this.gl.post(
			{
				companyId: company.id,
				voucherNo: doc.name,
				voucherType: doc.doctype,
				postingDate,
				currency: company.currency,
				lines: await lines.toGl(m, company),
			},
			m,
		);
	}

	// Expense Claim

	claimStore(): DocumentStore {
		return {
			save: (m, doc, body) => this.saveClaim(m, doc, body),
			load: async (m, doc) => {
				const header = await m.findOne(ExpenseClaim, { where: { id: doc.id } });
				if (!header) return null;
				const { children } = await documentRows(m, "Expense Claim", EXPENSE_CLAIM_TABLES, doc.id);
				return { ...bodyOf(header, children), status: this.claimStatus(doc.docstatus, header) };
			},
			copy: (m, from, to) =>
				copyDocument(m, "Expense Claim", EXPENSE_CLAIM_TABLES, from, to, {
					header: { totalAmountReimbursed: ZERO, paymentVoucherNo: null },
				}),
		};
	}

	claimStatus(docstatus: number, header?: Row) {
		if (docstatus === 2) return "Cancelled";
		if (docstatus === 0 || !header) return "Draft";
		if (header.approvalStatus === "Rejected") return "Rejected";
		return dec(header.totalAmountReimbursed).gte(dec(header.totalSanctionedAmount)) ? "Paid" : "Unpaid";
	}

	async claimSummaries(docs: Document[]): Promise<Row[]> {
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length
			? await this.dataSource.manager.find(ExpenseClaim, { where: { id: In(ids) } })
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		return docs.map((doc) => ({
			...doc,
			status: this.claimStatus(doc.docstatus, byId.get(doc.id)),
			date: byId.get(doc.id)?.postingDate ?? null,
			amount: byId.get(doc.id)?.totalSanctionedAmount ?? null,
		}));
	}

	private async saveClaim(m: EntityManager, doc: Document, body: unknown) {
		const parsed = expenseClaimSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		await this.employee(m, company.id, input.employeeId);
		if (
			input.expenseApproverId &&
			!(await m.existsBy(UserRole, { companyId: company.id, userId: input.expenseApproverId }))
		) {
			throw invalid("Expense Approver does not exist");
		}
		const payable = await this.ledger(
			m,
			company.id,
			input.payableAccountId ?? company.defaultPayableAccountId,
			"Payable Account (or the company's default payable account)",
		);
		if (payable.accountType !== "Payable") throw invalid(`${payable.name} must be a Payable account`);
		const rejected = input.approvalStatus === "Rejected";
		const rows: Row[] = [];
		for (const [index, row] of (input.expenses as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const type = await m.findOneBy(ExpenseClaimType, { companyId: company.id, id: row.expenseTypeId });
			if (!type) throw invalid(`${label}: Expense Claim Type does not exist`);
			const amount = dec(row.amount);
			if (!amount.gt(0)) throw invalid(`${label}: Amount must be greater than zero`);
			const sanctioned = rejected ? ZERO : row.sanctionedAmount ? dec(row.sanctionedAmount) : amount;
			if (sanctioned.gt(amount)) {
				throw invalid(`Sanctioned Amount cannot be greater than Claim Amount in Row ${index + 1}.`);
			}
			rows.push({
				expenseDate: row.expenseDate,
				expenseTypeId: type.id,
				description: row.description,
				amount,
				sanctionedAmount: sanctioned,
				accountId: (await this.ledger(m, company.id, type.defaultAccountId, `${label}: expense account`)).id,
				costCenterId: await this.costCenter(m, company.id, row.costCenterId, label),
				projectId: await this.project(m, company.id, row.projectId, label),
			});
		}
		const sum = (field: string) => rows.reduce((total, row) => total.plus(row[field]), ZERO);
		await writeDocument(
			m,
			EXPENSE_CLAIM_TABLES,
			doc,
			{
				employeeId: input.employeeId,
				postingDate: input.postingDate,
				expenseApproverId: input.expenseApproverId,
				approvalStatus: input.approvalStatus,
				payableAccountId: payable.id,
				costCenterId: await this.costCenter(m, company.id, input.costCenterId, "Cost Center"),
				projectId: await this.project(m, company.id, input.projectId, "Project"),
				remark: input.remark,
				totalClaimedAmount: sum("amount"),
				totalSanctionedAmount: sum("sanctionedAmount"),
				totalAmountReimbursed: ZERO,
				paymentVoucherNo: null,
			},
			{ expenses: rows },
		);
	}

	claimHandler(): DocumentHandler {
		return {
			// An approved claim: each row's expense account (its cost center and project, else the claim's) against
			// the payable account. A rejected one posts nothing.
			onSubmit: async (m, doc) => {
				const { header, children } = await documentRows(
					m,
					"Expense Claim",
					EXPENSE_CLAIM_TABLES,
					doc.id,
					true,
				);
				if (header.approvalStatus === "Draft")
					throw invalid("Approval Status must be 'Approved' or 'Rejected'");
				if (header.approvalStatus === "Rejected") return;
				const company = await m.findOneByOrFail(Company, { id: doc.companyId });
				await this.checks.fiscalYear(m, company.id, header.postingDate);
				const lines = new GlLines(header.projectId);
				for (const row of children.expenses as ExpenseClaimDetail[]) {
					lines.add(row.accountId, row.sanctionedAmount, row.costCenterId ?? header.costCenterId, {
						projectId: row.projectId,
					});
				}
				lines.add(header.payableAccountId, header.totalSanctionedAmount.neg(), null);
				await this.post(m, company, doc, header.postingDate, lines);
			},
			onCancel: async (m, doc) => {
				const header = await m.findOneByOrFail(ExpenseClaim, { id: doc.id });
				if (header.totalAmountReimbursed.gt(0)) {
					throw invalid(
						`Cannot cancel Expense Claim ${doc.name}: it has been paid (${header.paymentVoucherNo})`,
					);
				}
				await this.gl.reverse(doc.companyId, doc.name, m);
			},
		};
	}

	// Pays an approved claim: a submitted Bank Entry from a bank or cash account for what is left to pay.
	payClaim(companyId: string, name: string, actorId: string, body: unknown) {
		const parsed = expenseClaimPaymentSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		return this.dataSource.transaction(async (m) => {
			const doc = await m.findOne(Document, {
				where: { companyId, doctype: "Expense Claim", name },
				lock: { mode: "pessimistic_write" },
			});
			if (!doc) throw new NotFoundException(`Expense Claim ${name} not found`);
			if (doc.docstatus !== 1) throw invalid(`Expense Claim ${name} is not submitted`);
			const claim = await m.findOneByOrFail(ExpenseClaim, { id: doc.id });
			if (claim.approvalStatus !== "Approved") throw invalid(`Expense Claim ${name} is not approved`);
			const left = claim.totalSanctionedAmount.minus(claim.totalAmountReimbursed);
			if (!left.gt(0)) throw invalid(`Expense Claim ${name} is already paid`);
			const company = await m.findOneByOrFail(Company, { id: companyId });
			const bank = await this.ledger(m, companyId, parsed.data.paidFromId, "Paid From account");
			if (bank.accountType !== "Bank" && bank.accountType !== "Cash") {
				throw invalid(`${bank.name} must be a Bank or Cash account`);
			}
			if (parsed.data.postingDate < claim.postingDate)
				throw invalid("Payment date cannot be before the claim's date");
			await this.checks.fiscalYear(m, companyId, parsed.data.postingDate);
			const lines = new GlLines(claim.projectId);
			lines.add(claim.payableAccountId, left, null);
			lines.add(bank.id, left.neg(), null);
			const gl = await lines.toGl(m, company);
			const voucherNo = await this.naming.next(
				m,
				companyId,
				`Journal Entry-${parsed.data.postingDate.slice(0, 4)}`,
			);
			const journal = await m.save(
				Document,
				m.create(Document, { companyId, doctype: "Journal Entry", name: voucherNo, docstatus: 1 }),
			);
			await writePostedJournal(
				m,
				journal,
				{
					postingDate: parsed.data.postingDate,
					voucherType: "Bank Entry",
					userRemark: `Payment of Expense Claim ${name}`,
				},
				gl,
			);
			await this.gl.post(
				{
					companyId,
					voucherNo,
					voucherType: "Journal Entry",
					postingDate: parsed.data.postingDate,
					currency: company.currency,
					lines: gl,
				},
				m,
			);
			claim.totalAmountReimbursed = claim.totalSanctionedAmount;
			claim.paymentVoucherNo = voucherNo;
			await m.save(ExpenseClaim, claim);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "update",
				entityType: "Expense Claim",
				entityId: name,
				changes: { paidBy: voucherNo },
			});
			return { journalEntry: voucherNo };
		});
	}

	// Salary Slip

	slipStore(): DocumentStore {
		return {
			save: (m, doc, body) => this.saveSlip(m, doc, body),
			load: async (m, doc) => {
				const header = await m.findOne(SalarySlip, { where: { id: doc.id } });
				if (!header) return null;
				const { children } = await documentRows(m, "Salary Slip", SALARY_SLIP_TABLES, doc.id);
				return { ...bodyOf(header, children), status: this.slipStatus(doc.docstatus) };
			},
			copy: (m, from, to) => copyDocument(m, "Salary Slip", SALARY_SLIP_TABLES, from, to),
		};
	}

	slipStatus(docstatus: number) {
		return docstatus === 2 ? "Cancelled" : docstatus === 1 ? "Submitted" : "Draft";
	}

	async slipSummaries(docs: Document[]): Promise<Row[]> {
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length
			? await this.dataSource.manager.find(SalarySlip, { where: { id: In(ids) } })
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		return docs.map((doc) => ({
			...doc,
			status: this.slipStatus(doc.docstatus),
			date: byId.get(doc.id)?.postingDate ?? null,
			amount: byId.get(doc.id)?.netPay ?? null,
		}));
	}

	// The employee's submitted timesheets with time in the period that no other live slip has, and their hours there.
	private async payableTimesheets(
		m: EntityManager,
		doc: Document,
		employeeId: string,
		start: string,
		end: string,
	) {
		const rows: Row[] = await m.query(
			`SELECT t.id AS "timesheetId", SUM(l.hours)::text AS hours
			 FROM timesheets t JOIN documents d ON d.id = t.id JOIN timesheet_logs l ON l."parentId" = t.id
			 WHERE t."companyId" = $1 AND t."employeeId" = $2 AND d.docstatus = 1
				AND l."fromTime"::date BETWEEN $3 AND $4
				AND NOT EXISTS (SELECT 1 FROM salary_slip_timesheets s JOIN documents sd ON sd.id = s."parentId"
					WHERE s."timesheetId" = t.id AND sd.docstatus < 2 AND s."parentId" <> $5)
			 GROUP BY t.id ORDER BY MIN(l."fromTime")`,
			[doc.companyId, employeeId, start, end, doc.id],
		);
		return new Map(rows.map((row) => [row.timesheetId as string, new Decimal(row.hours)]));
	}

	private async saveSlip(m: EntityManager, doc: Document, body: unknown) {
		const parsed = salarySlipSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const employee = await this.employee(m, doc.companyId, input.employeeId);
		if (input.endDate < input.startDate) throw invalid("End Date cannot be before Start Date");
		const rate = dec(input.hourRate);
		if (!rate.gt(0)) throw invalid("Hour Rate must be greater than zero");
		const salary = await this.ledger(m, doc.companyId, input.salaryAccountId, "Salary Account");
		if (salary.reportType !== "Profit and Loss")
			throw invalid(`Salary Account ${salary.name} must be an expense account`);
		const payable = await this.ledger(m, doc.companyId, input.payableAccountId, "Payroll Payable Account");
		if (payable.rootType !== "Liability")
			throw invalid(`Payroll Payable Account ${payable.name} must be a liability`);
		const open = await this.payableTimesheets(m, doc, employee.id, input.startDate, input.endDate);
		const chosen = (input.timesheets as Row[]).length
			? (input.timesheets as Row[]).map((row) => row.timesheetId)
			: [...open.keys()];
		if (!chosen.length) {
			throw invalid(
				`No timesheets of ${employee.name} to pay between ${input.startDate} and ${input.endDate}`,
			);
		}
		const timesheets = chosen.map((id: string, index: number) => {
			const hours = open.get(id);
			if (!hours)
				throw invalid(
					`Timesheets row ${index + 1}: the timesheet is not one of ${employee.name}'s to pay in the period`,
				);
			return { timesheetId: id, workingHours: hours };
		});
		const deductions = (input.deductions as Row[]).map((row, index) => {
			const amount = dec(row.amount);
			if (!amount.gt(0)) throw invalid(`Deductions row ${index + 1}: Amount must be greater than zero`);
			return { description: row.description, amount };
		});
		const totalWorkingHours = timesheets.reduce((sum, row) => sum.plus(row.workingHours), ZERO);
		const grossPay = roundMoney(totalWorkingHours.mul(rate));
		const totalDeduction = deductions.reduce((sum, row) => sum.plus(row.amount), ZERO);
		if (totalDeduction.gt(grossPay)) throw invalid("Deductions cannot be more than the gross pay");
		await writeDocument(
			m,
			SALARY_SLIP_TABLES,
			doc,
			{
				employeeId: employee.id,
				postingDate: input.postingDate,
				startDate: input.startDate,
				endDate: input.endDate,
				hourRate: rate,
				salaryAccountId: salary.id,
				payableAccountId: payable.id,
				totalWorkingHours,
				grossPay,
				totalDeduction,
				netPay: grossPay.minus(totalDeduction),
			},
			{ timesheets, deductions },
		);
	}

	slipHandler(): DocumentHandler {
		const mark = async (m: EntityManager, doc: Document, slipId: string | null) => {
			const header = await m.findOneByOrFail(SalarySlip, { id: doc.id });
			const rows = await m.find(SalarySlipTimesheet, { where: { parentId: doc.id } });
			if (!rows.length) return;
			await m
				.createQueryBuilder()
				.update(TimesheetLog)
				.set({ salarySlipId: slipId })
				.where(`"parentId" IN (:...ids) AND "fromTime"::date BETWEEN :start AND :end`, {
					ids: rows.map((row) => row.timesheetId),
					start: header.startDate,
					end: header.endDate,
				})
				.execute();
		};
		return {
			// Gross pay to the salary account, against the payroll payable account (deductions are withheld there too).
			onSubmit: async (m, doc) => {
				const header = await m.findOneByOrFail(SalarySlip, { id: doc.id });
				const company = await m.findOneByOrFail(Company, { id: doc.companyId });
				await this.checks.fiscalYear(m, company.id, header.postingDate);
				const open = await this.payableTimesheets(
					m,
					doc,
					header.employeeId,
					header.startDate,
					header.endDate,
				);
				const rows = await m.find(SalarySlipTimesheet, { where: { parentId: doc.id } });
				for (const row of rows) {
					if (!open.has(row.timesheetId))
						throw invalid("A timesheet of this slip is no longer free to pay; save it again");
				}
				const lines = new GlLines();
				lines.add(header.salaryAccountId, header.grossPay, null);
				lines.add(header.payableAccountId, header.grossPay.neg(), null);
				await this.post(m, company, doc, header.postingDate, lines);
				await mark(m, doc, doc.id);
			},
			onCancel: async (m, doc) => {
				await this.gl.reverse(doc.companyId, doc.name, m);
				await mark(m, doc, null);
			},
		};
	}

	// Project updates

	// A Project Update for today with a row per project user, who are emailed to report their progress.
	async requestUpdate(companyId: string, projectId: string, actorId: string | null) {
		return this.dataSource.transaction(async (m) => {
			const project = await m.findOneBy(Project, { companyId, id: projectId });
			if (!project) throw new NotFoundException("Project not found");
			const members = await m.find(ProjectUser, { where: { parentId: project.id }, order: { idx: "ASC" } });
			if (!members.length) throw invalid(`Project ${project.name} has no users to ask for an update`);
			const update = await m.save(
				ProjectUpdate,
				m.create(ProjectUpdate, {
					companyId,
					name: await this.naming.next(m, companyId, `PROJ-UPD-${new Date().getUTCFullYear()}`),
					projectId: project.id,
					date: today(),
					sent: true,
				}),
			);
			await m.insert(
				ProjectUpdateUser,
				members.map((member, index) => ({
					companyId,
					parentId: update.id,
					idx: index + 1,
					userId: member.userId,
					progress: null,
				})),
			);
			const users = await m.find(User, { where: { id: In(members.map((member) => member.userId)) } });
			for (const user of users) {
				const text = `Please update Project ${project.name} (Project Update ${update.name}).${project.message ? `\n\n${project.message}` : ""}`;
				await this.mail.send({
					to: user.email,
					subject: `Please update Project ${project.name}`,
					text,
					html: `<p>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`,
				});
			}
			await this.audit.record(m, {
				companyId,
				actorId: actorId ?? undefined,
				action: "create",
				entityType: "Project Update",
				entityId: update.name,
			});
			return update;
		});
	}

	// Projects that collect progress and are due an update today (daily, or weekly on Mondays), with none yet today.
	async dueUpdates(date: string) {
		const monday = new Date(`${date}T00:00:00Z`).getUTCDay() === 1;
		return (await this.dataSource.query(
			`SELECT p."companyId", p.id FROM projects p
			 WHERE p."collectProgress" AND p.status = 'Open' AND (p.frequency = 'Daily' OR $2)
				AND EXISTS (SELECT 1 FROM project_users u WHERE u."parentId" = p.id)
				AND NOT EXISTS (SELECT 1 FROM project_updates x WHERE x."projectId" = p.id AND x.date = $1)`,
			[date, monday],
		)) as { companyId: string; id: string }[];
	}
}

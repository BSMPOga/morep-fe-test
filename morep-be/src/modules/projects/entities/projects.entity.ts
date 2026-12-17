import { User } from "../../users/entities/user.entity";
import Decimal from "decimal.js";
import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import {
	Account,
	ActivityType,
	Child,
	CostCenter,
	Employee,
	ExpenseClaimType,
	Project,
	Task,
} from "../../setup/entities/masters.entity";
import {
	DocumentHeader,
	linkId,
	money,
	restrict,
	text,
} from "../../transactions/entities/transaction.entity";

// Timesheets: an employee's time, costed and (when billable) billed.

@Entity("timesheets")
@Index("IDX_timesheets_company_employee", ["companyId", "employeeId"])
export class Timesheet extends DocumentHeader {
	// The employee, or (time of a user who is not an employee) the user.
	@Column(linkId)
	employeeId!: string | null;

	@ManyToOne(() => Employee, restrict)
	@JoinColumn({ name: "employeeId" })
	employee?: Employee;

	@Column(linkId)
	userId!: string | null;

	@ManyToOne(() => User, restrict)
	@JoinColumn({ name: "userId" })
	user?: User;

	@Column(text) note!: string | null;

	@Column(money) totalHours!: Decimal;
	@Column(money) totalBillableHours!: Decimal;
	@Column(money) totalBillableAmount!: Decimal;
	@Column(money) totalCostingAmount!: Decimal;
	@Column(money) totalBilledAmount!: Decimal;
	@Column(money) perBilled!: Decimal;
}

@Entity("timesheet_logs")
@Index("IDX_timesheet_logs_company_parent", ["companyId", "parentId"])
@Index("IDX_timesheet_logs_company_project", ["companyId", "projectId"])
export class TimesheetLog extends Child {
	@ManyToOne(() => Timesheet, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Timesheet;

	@Column({ type: "uuid" })
	activityTypeId!: string;

	@ManyToOne(() => ActivityType, restrict)
	@JoinColumn({ name: "activityTypeId" })
	activityType?: ActivityType;

	@Column({ type: "timestamptz" })
	fromTime!: Date;

	@Column({ type: "timestamptz" })
	toTime!: Date;

	@Column(money) hours!: Decimal;

	@Column(linkId)
	projectId!: string | null;

	@ManyToOne(() => Project, restrict)
	@JoinColumn({ name: "projectId" })
	project?: Project;

	@Column(linkId)
	taskId!: string | null;

	@ManyToOne(() => Task, restrict)
	@JoinColumn({ name: "taskId" })
	task?: Task;

	@Column({ default: false })
	isBillable!: boolean;

	@Column(money) billingHours!: Decimal;
	@Column(money) billingRate!: Decimal;
	@Column(money) billingAmount!: Decimal;
	@Column(money) costingRate!: Decimal;
	@Column(money) costingAmount!: Decimal;
	// What invoices billing this log (an invoice's timesheets table) have billed of it.
	@Column(money) billedAmount!: Decimal;

	// The salary slip that paid this log's hours.
	@Column(linkId)
	salarySlipId!: string | null;
}

// Expense Claim

@Entity("expense_claims")
@Index("IDX_expense_claims_company_employee", ["companyId", "employeeId"])
export class ExpenseClaim extends DocumentHeader {
	@Column({ type: "uuid" })
	employeeId!: string;

	@ManyToOne(() => Employee, restrict)
	@JoinColumn({ name: "employeeId" })
	employee?: Employee;

	@Column({ type: "date" })
	postingDate!: string;

	@Column(linkId)
	expenseApproverId!: string | null;

	@ManyToOne(() => User, restrict)
	@JoinColumn({ name: "expenseApproverId" })
	expenseApprover?: User;

	// Draft, Approved or Rejected.
	@Column({ default: "Draft" })
	approvalStatus!: string;

	@Column({ type: "uuid" })
	payableAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "payableAccountId" })
	payableAccount?: Account;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column(linkId)
	projectId!: string | null;

	@ManyToOne(() => Project, restrict)
	@JoinColumn({ name: "projectId" })
	project?: Project;

	@Column(text) remark!: string | null;

	@Column(money) totalClaimedAmount!: Decimal;
	@Column(money) totalSanctionedAmount!: Decimal;
	@Column(money) totalAmountReimbursed!: Decimal;

	// The Bank Entry that paid it.
	@Column({ type: "varchar", nullable: true })
	paymentVoucherNo!: string | null;
}

@Entity("expense_claim_details")
@Index("IDX_expense_claim_details_company_parent", ["companyId", "parentId"])
@Index("IDX_expense_claim_details_company_project", ["companyId", "projectId"])
export class ExpenseClaimDetail extends Child {
	@ManyToOne(() => ExpenseClaim, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: ExpenseClaim;

	@Column({ type: "date" })
	expenseDate!: string;

	@Column({ type: "uuid" })
	expenseTypeId!: string;

	@ManyToOne(() => ExpenseClaimType, restrict)
	@JoinColumn({ name: "expenseTypeId" })
	expenseType?: ExpenseClaimType;

	@Column(text) description!: string | null;

	@Column(money) amount!: Decimal;
	@Column(money) sanctionedAmount!: Decimal;

	@Column({ type: "uuid" })
	accountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "accountId" })
	account?: Account;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column(linkId)
	projectId!: string | null;

	@ManyToOne(() => Project, restrict)
	@JoinColumn({ name: "projectId" })
	project?: Project;
}

// Salary Slip (based on timesheets)

@Entity("salary_slips")
@Index("IDX_salary_slips_company_employee", ["companyId", "employeeId"])
export class SalarySlip extends DocumentHeader {
	@Column({ type: "uuid" })
	employeeId!: string;

	@ManyToOne(() => Employee, restrict)
	@JoinColumn({ name: "employeeId" })
	employee?: Employee;

	@Column({ type: "date" }) postingDate!: string;
	@Column({ type: "date" }) startDate!: string;
	@Column({ type: "date" }) endDate!: string;

	@Column(money) hourRate!: Decimal;

	@Column({ type: "uuid" })
	salaryAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "salaryAccountId" })
	salaryAccount?: Account;

	@Column({ type: "uuid" })
	payableAccountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "payableAccountId" })
	payableAccount?: Account;

	@Column(money) totalWorkingHours!: Decimal;
	@Column(money) grossPay!: Decimal;
	@Column(money) totalDeduction!: Decimal;
	@Column(money) netPay!: Decimal;
}

@Entity("salary_slip_timesheets")
@Index("IDX_salary_slip_timesheets_company_parent", ["companyId", "parentId"])
export class SalarySlipTimesheet extends Child {
	@ManyToOne(() => SalarySlip, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SalarySlip;

	@Column({ type: "uuid" })
	timesheetId!: string;

	@ManyToOne(() => Timesheet, restrict)
	@JoinColumn({ name: "timesheetId" })
	timesheet?: Timesheet;

	@Column(money) workingHours!: Decimal;
}

@Entity("salary_slip_deductions")
@Index("IDX_salary_slip_deductions_company_parent", ["companyId", "parentId"])
export class SalarySlipDeduction extends Child {
	@ManyToOne(() => SalarySlip, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: SalarySlip;

	@Column(text) description!: string | null;
	@Column(money) amount!: Decimal;
}

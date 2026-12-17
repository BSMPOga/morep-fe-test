import { z } from "zod";

// The timesheet's body, as a draft is saved. Amounts and totals are worked out by the API.

const id = z.uuid();
const link = id
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
const optionalDecimal = z
	.string()
	.regex(/^\d+(\.\d{1,4})?$/, "Enter a number with up to 4 decimal places")
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
const dateTime = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/, "Enter a date and time");

export const PROJECT_DOCTYPES = ["Timesheet", "Expense Claim", "Salary Slip"] as const;

export const timesheetSchema = z.object({
	// One of the two: the employee, or (for time of a user who is not an employee) the user.
	employeeId: link,
	userId: link,
	note: z
		.string()
		.trim()
		.max(2000)
		.nullish()
		.transform((value) => value || null),
	timeLogs: z
		.array(
			z.object({
				activityTypeId: id,
				fromTime: dateTime,
				toTime: dateTime,
				// Blank: the time between From and To.
				hours: optionalDecimal,
				projectId: link,
				taskId: link,
				isBillable: z.boolean().default(false),
				// Blank: the hours.
				billingHours: optionalDecimal,
				// Blank: from the activity cost.
				billingRate: optionalDecimal,
				costingRate: optionalDecimal,
			}),
		)
		.min(1, "Add at least one time log"),
});

const date = z.iso.date();
const text = (max = 500) =>
	z
		.string()
		.trim()
		.max(max)
		.nullish()
		.transform((value) => value || null);
const amount = z.string().regex(/^\d+(\.\d{1,2})?$/, "Enter an amount with up to 2 decimal places");
const optionalAmount = amount
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);

export const EXPENSE_APPROVAL_STATUSES = ["Draft", "Approved", "Rejected"] as const;

// An employee's expenses, approved and posted to their expense accounts (and projects).
export const expenseClaimSchema = z.object({
	employeeId: id,
	postingDate: date,
	expenseApproverId: link,
	approvalStatus: z.enum(EXPENSE_APPROVAL_STATUSES).default("Draft"),
	// Blank: the company's default payable account.
	payableAccountId: link,
	costCenterId: link,
	projectId: link,
	remark: text(2000),
	expenses: z
		.array(
			z.object({
				expenseDate: date,
				expenseTypeId: id,
				description: text(),
				amount,
				// Blank: the amount claimed.
				sanctionedAmount: optionalAmount,
				costCenterId: link,
				projectId: link,
			}),
		)
		.min(1, "Add at least one expense"),
});

// Paying an approved claim: a Bank Entry from a bank or cash account.
export const expenseClaimPaymentSchema = z.object({ postingDate: date, paidFromId: id });

// Pay for the hours of an employee's timesheets in a period.
export const salarySlipSchema = z.object({
	employeeId: id,
	postingDate: date,
	startDate: date,
	endDate: date,
	hourRate: amount,
	salaryAccountId: id,
	payableAccountId: id,
	// Blank: the employee's submitted timesheets in the period that no other slip has.
	timesheets: z.array(z.object({ timesheetId: id })).default([]),
	deductions: z.array(z.object({ description: text(), amount })).default([]),
});

export const projectSchemas = {
	Timesheet: timesheetSchema,
	"Expense Claim": expenseClaimSchema,
	"Salary Slip": salarySlipSchema,
} as const;

// New drafts made from a submitted document: target <- source.
export const PROJECT_MAPPINGS = [{ target: "Sales Invoice", source: "Timesheet" }] as const;

import { EXPENSE_APPROVAL_STATUSES } from "../../shared";
import type { BuyingForm } from "../buying/buying";
import { enabled, leaf, today } from "../buying/buying";
import type { Field } from "../masters/definitions";

// The timesheet form: an employee's time logs. Rates come from the activity cost when left blank; amounts and totals
// are worked out by the API.
export const PROJECT_FORMS: Record<string, BuyingForm> = {
	Timesheet: {
		header: [
			{ key: "employeeId", label: "Employee", type: "link", link: "Employee", pick: enabled },
			// Time of someone who is not an employee.
			{ key: "userId", label: "User", type: "link", link: "User" },
			{ key: "note", label: "Note", type: "text" },
			{ key: "totalHours", label: "Total Working Hours", type: "decimal", readOnly: true, section: "Totals" },
			{
				key: "totalBillableAmount",
				label: "Total Billable Amount",
				type: "decimal",
				readOnly: true,
				section: "Totals",
			},
			{
				key: "totalBilledAmount",
				label: "Total Billed Amount",
				type: "decimal",
				readOnly: true,
				section: "Totals",
			},
			{
				key: "totalCostingAmount",
				label: "Total Costing Amount",
				type: "decimal",
				readOnly: true,
				section: "Totals",
			},
		],
		tables: [
			{
				key: "timeLogs",
				label: "Time Sheets",
				columns: [
					{
						key: "activityTypeId",
						label: "Activity Type",
						type: "link",
						link: "Activity Type",
						pick: enabled,
						required: true,
					},
					{ key: "fromTime", label: "From Time", type: "datetime", required: true },
					{ key: "toTime", label: "To Time", type: "datetime", required: true },
					{ key: "hours", label: "Hours", type: "decimal" },
					{ key: "projectId", label: "Project", type: "link", link: "Project" },
					{ key: "taskId", label: "Task", type: "link", link: "Task" },
					{ key: "isBillable", label: "Is Billable", type: "check" },
					{ key: "billingRate", label: "Billing Rate", type: "decimal" },
					{ key: "billingAmount", label: "Billing Amount", type: "decimal", readOnly: true },
					{ key: "costingAmount", label: "Costing Amount", type: "decimal", readOnly: true },
				],
			},
		],
		priced: false,
		defaults: () => ({ timeLogs: [] }),
	},
	"Expense Claim": {
		header: [
			{ key: "employeeId", label: "Employee", type: "link", link: "Employee", pick: enabled, required: true },
			{ key: "postingDate", label: "Posting Date", type: "date", required: true },
			{ key: "expenseApproverId", label: "Expense Approver", type: "link", link: "User" },
			{
				key: "approvalStatus",
				label: "Approval Status",
				type: "select",
				options: EXPENSE_APPROVAL_STATUSES,
				default: "Draft",
			},
			{
				key: "payableAccountId",
				label: "Payable Account",
				type: "link",
				link: "Account",
				pick: (option) => leaf(option) && option.accountType === "Payable",
				section: "Accounting",
			},
			{
				key: "costCenterId",
				label: "Cost Center",
				type: "link",
				link: "Cost Center",
				pick: leaf,
				section: "Accounting",
			},
			{ key: "projectId", label: "Project", type: "link", link: "Project", section: "Accounting" },
			{ key: "remark", label: "Remark", type: "text", section: "More Info" },
			total("totalClaimedAmount", "Total Claimed Amount"),
			total("totalSanctionedAmount", "Total Sanctioned Amount"),
			total("totalAmountReimbursed", "Total Amount Reimbursed"),
		],
		tables: [
			{
				key: "expenses",
				label: "Expenses",
				columns: [
					{ key: "expenseDate", label: "Expense Date", type: "date", required: true },
					{
						key: "expenseTypeId",
						label: "Expense Claim Type",
						type: "link",
						link: "Expense Claim Type",
						required: true,
					},
					{ key: "description", label: "Description", type: "data" },
					{ key: "amount", label: "Amount", type: "decimal", required: true },
					{ key: "sanctionedAmount", label: "Sanctioned Amount", type: "decimal" },
					{ key: "costCenterId", label: "Cost Center", type: "link", link: "Cost Center", pick: leaf },
					{ key: "projectId", label: "Project", type: "link", link: "Project" },
				],
			},
		],
		priced: false,
		defaults: () => ({ postingDate: today(), approvalStatus: "Draft", expenses: [] }),
	},
	"Salary Slip": {
		header: [
			{ key: "employeeId", label: "Employee", type: "link", link: "Employee", pick: enabled, required: true },
			{ key: "postingDate", label: "Posting Date", type: "date", required: true },
			{ key: "startDate", label: "Start Date", type: "date", required: true },
			{ key: "endDate", label: "End Date", type: "date", required: true },
			{ key: "hourRate", label: "Hour Rate", type: "decimal", required: true },
			{
				key: "salaryAccountId",
				label: "Salary Account",
				type: "link",
				link: "Account",
				pick: (option) => leaf(option) && option.rootType === "Expense",
				required: true,
				section: "Accounting",
			},
			{
				key: "payableAccountId",
				label: "Payroll Payable Account",
				type: "link",
				link: "Account",
				pick: (option) => leaf(option) && option.rootType === "Liability",
				required: true,
				section: "Accounting",
			},
			total("totalWorkingHours", "Total Working Hours"),
			total("grossPay", "Gross Pay"),
			total("totalDeduction", "Total Deduction"),
			total("netPay", "Net Pay"),
		],
		tables: [
			{
				key: "timesheets",
				label: "Timesheets",
				columns: [
					{ key: "timesheetId", label: "Timesheet", type: "data", readOnly: true },
					{ key: "workingHours", label: "Working Hours", type: "decimal", readOnly: true },
				],
			},
			{
				key: "deductions",
				label: "Deductions",
				columns: [
					{ key: "description", label: "Description", type: "data" },
					{ key: "amount", label: "Amount", type: "decimal", required: true },
				],
			},
		],
		priced: false,
		defaults: () => ({
			postingDate: today(),
			startDate: today(),
			endDate: today(),
			timesheets: [],
			deductions: [],
		}),
	},
};

function total(key: string, label: string): Field {
	return { key, label, type: "decimal", readOnly: true, section: "Totals" };
}

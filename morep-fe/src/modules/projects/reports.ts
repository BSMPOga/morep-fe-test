import type { Field } from "../masters/definitions";

// The project reports: the route each reads, its filters and its columns.
export interface ProjectsReport {
	key: string;
	title: string;
	slug: string;
	// Where the rows come from (the projects reports when blank).
	endpoint?: string;
	filters: Field[];
	columns: { key: string; label: string; numeric?: boolean }[];
}

const today = () => new Date().toISOString().slice(0, 10);
const range: Field[] = [
	{ key: "fromDate", label: "From Date", type: "date" },
	{ key: "toDate", label: "To Date", type: "date" },
];
const amount = (key: string, label: string) => ({ key, label, numeric: true });

export const PROJECTS_REPORTS: ProjectsReport[] = [
	{
		key: "project-summary",
		title: "Project Summary",
		slug: "project-summary",
		filters: [],
		columns: [
			{ key: "project", label: "Project" },
			{ key: "status", label: "Status" },
			amount("totalTasks", "Total Tasks"),
			amount("completedTasks", "Completed Tasks"),
			amount("overdueTasks", "Overdue Tasks"),
			amount("percentComplete", "% Complete"),
			amount("totalCostingAmount", "Costing"),
			amount("totalExpenseClaim", "Expense Claims"),
			amount("totalBilledAmount", "Billed"),
			amount("grossMargin", "Gross Margin"),
		],
	},
	{
		key: "daily-timesheet-summary",
		title: "Daily Timesheet Summary",
		slug: "daily-timesheet-summary",
		filters: range,
		columns: [
			{ key: "timesheet", label: "Timesheet" },
			{ key: "employee", label: "Employee" },
			{ key: "fromTime", label: "From Time" },
			{ key: "toTime", label: "To Time" },
			amount("hours", "Hours"),
			{ key: "activityType", label: "Activity Type" },
			{ key: "project", label: "Project" },
			{ key: "task", label: "Task" },
			amount("billingAmount", "Billing Amount"),
		],
	},
	{
		key: "timesheet-billing-summary",
		title: "Timesheet Billing Summary",
		slug: "timesheet-billing-summary",
		filters: range,
		columns: [
			{ key: "employee", label: "Employee" },
			{ key: "project", label: "Project" },
			amount("hours", "Working Hours"),
			amount("billingHours", "Billing Hours"),
			amount("billingAmount", "Billing Amount"),
			amount("billedAmount", "Billed Amount"),
		],
	},
	{
		key: "delayed-tasks-summary",
		title: "Delayed Tasks Summary",
		slug: "delayed-tasks-summary",
		filters: [{ key: "projectId", label: "Project", type: "link", link: "Project" }],
		columns: [
			{ key: "task", label: "Task" },
			{ key: "subject", label: "Subject" },
			{ key: "project", label: "Project" },
			{ key: "status", label: "Status" },
			{ key: "expEndDate", label: "Expected End Date" },
			{ key: "completedOn", label: "Completed On" },
			amount("delay", "Delay (Days)"),
		],
	},
];

// The query string: filters with a value.
export function projectsQuery(filters: Record<string, unknown>) {
	const entries = Object.entries(filters)
		.filter(([, value]) => value !== undefined && value !== null && value !== "")
		.map(([key, value]): [string, string] => [key, String(value)]);
	const text = new URLSearchParams(entries).toString();
	return text ? `?${text}` : "";
}

export const reportStart = () => ({ fromDate: today(), toDate: today() });

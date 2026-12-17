// A Gantt chart's bars: each dated task as a share of the span from the earliest start to the latest end.
export interface GanttTask {
	id: string;
	subject: string;
	status: string;
	expStartDate: string | null;
	expEndDate: string | null;
	overdue?: boolean;
}

const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86400000;

export interface GanttBar {
	id: string;
	subject: string;
	start: string;
	end: string;
	left: number;
	width: number;
	overdue: boolean;
	done: boolean;
}

export function ganttBars(tasks: GanttTask[]): { from: string | null; to: string | null; bars: GanttBar[] } {
	const dated = tasks
		.filter((task) => task.expStartDate || task.expEndDate)
		.map((task) => ({
			...task,
			start: task.expStartDate ?? task.expEndDate!,
			end: task.expEndDate ?? task.expStartDate!,
		}))
		.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
	if (!dated.length) return { from: null, to: null, bars: [] };
	const from = dated.reduce((min, task) => (task.start < min ? task.start : min), dated[0].start);
	const to = dated.reduce((max, task) => (task.end > max ? task.end : max), dated[0].end);
	// A day at least, so a one-day task still shows.
	const span = Math.max(day(to) - day(from) + 1, 1);
	return {
		from,
		to,
		bars: dated.map((task) => ({
			id: task.id,
			subject: task.subject,
			start: task.start,
			end: task.end,
			left: ((day(task.start) - day(from)) / span) * 100,
			width: (Math.max(day(task.end) - day(task.start) + 1, 1) / span) * 100,
			overdue: Boolean(task.overdue),
			done: task.status === "Completed",
		})),
	};
}

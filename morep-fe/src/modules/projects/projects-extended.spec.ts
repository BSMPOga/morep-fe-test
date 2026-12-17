import { describe, expect, it } from "vitest";
import { moduleForPath } from "../../desk/registry";
import { ganttBars } from "./board";
import { projectsQuery, PROJECTS_REPORTS } from "./reports";

describe("projects (extended)", () => {
	it("Gantt bars span the project from the earliest start to the latest end", () => {
		const chart = ganttBars([
			{ id: "b", subject: "Build", status: "Open", expStartDate: "2026-01-06", expEndDate: "2026-01-15" },
			{
				id: "a",
				subject: "Design",
				status: "Completed",
				expStartDate: "2026-01-01",
				expEndDate: "2026-01-05",
			},
			{ id: "x", subject: "Undated", status: "Open", expStartDate: null, expEndDate: null },
		]);
		expect(chart.from).toBe("2026-01-01");
		expect(chart.to).toBe("2026-01-15");
		expect(
			chart.bars.map((bar) => [bar.subject, Math.round(bar.left), Math.round(bar.width), bar.done]),
		).toEqual([
			["Design", 0, 33, true],
			["Build", 33, 67, false],
		]);
		expect(ganttBars([]).bars).toEqual([]);
	});

	it("the reports, Gantt and Kanban live under Projects", () => {
		for (const report of PROJECTS_REPORTS)
			expect(moduleForPath(`/desk/${report.slug}`)?.key).toBe("projects");
		expect(moduleForPath("/desk/task-kanban")?.key).toBe("projects");
		expect(moduleForPath("/desk/expense-claim")?.key).toBe("projects");
		expect(projectsQuery({ fromDate: "2026-11-01", projectId: "" })).toBe("?fromDate=2026-11-01");
	});
});

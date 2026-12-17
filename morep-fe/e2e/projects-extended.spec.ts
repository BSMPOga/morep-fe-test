import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

async function choose(page: Page, label: string, option: string, scope = page.locator("body")) {
	await scope.getByRole("combobox", { name: label, exact: true }).first().click();
	await page.getByRole("option", { name: option, exact: true }).click();
}

async function createMaster(page: Page, path: string, fill: (page: Page) => Promise<void>) {
	await page.goto(`${path}/new`);
	await fill(page);
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`));
}

test("a project made from a template shows its tasks on the Gantt chart and moves them on the Kanban board", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	await createMaster(page, "/desk/project-template", async (p) => {
		await p.getByLabel("Template Name", { exact: true }).fill("Launch");
		const tasks = p.getByRole("table", { name: "Tasks" });
		await p.getByRole("button", { name: "Add Row" }).click();
		await tasks.getByLabel("Subject").nth(0).fill("Design");
		await tasks.getByLabel("Duration (Days)").nth(0).fill("5");
		await p.getByRole("button", { name: "Add Row" }).click();
		await tasks.getByLabel("Subject").nth(1).fill("Build");
		await tasks.getByLabel("Begin On (Days)").nth(1).fill("5");
		await tasks.getByLabel("Duration (Days)").nth(1).fill("10");
		await tasks.getByLabel("Depends On Row").nth(1).fill("1");
	});
	await createMaster(page, "/desk/project", async (p) => {
		await p.getByLabel("Project Name", { exact: true }).fill("Website");
		await p.getByRole("combobox", { name: "Expected Start Date" }).fill("2026-01-01");
		await p.keyboard.press("Enter");
		await choose(p, "From Template", "Launch");
	});

	await page.getByRole("button", { name: "Gantt" }).click();
	await expect(page).toHaveURL(/\/desk\/project-gantt\?project=/);
	const gantt = page.getByRole("list", { name: "Gantt" });
	await expect(gantt.getByRole("listitem", { name: "Design" })).toBeVisible();
	await expect(gantt.getByRole("listitem", { name: "Build" })).toBeVisible();
	await expect(gantt).toContainText("2026-01-01");
	await expect(gantt).toContainText("2026-01-16");

	await page.goto(page.url().replace("project-gantt", "task-kanban"));
	const open = page.getByRole("region", { name: "Open" });
	await expect(open.getByRole("article", { name: "Design" })).toBeVisible();
	await page.getByLabel("Status of Design").selectOption("Working");
	await expect(
		page.getByRole("region", { name: "Working" }).getByRole("article", { name: "Design" }),
	).toBeVisible();
	await expect(open.getByRole("article", { name: "Build" })).toBeVisible();
});

import { MANUFACTURING_REPORTS } from "./modules/manufacturing/reports";
import { PROJECTS_REPORTS } from "./modules/projects/reports";
import { createRouter, createWebHistory, type RouteComponent, type RouteRecordRaw } from "vue-router";
import { DOCTYPES } from "./modules/documents/doctypes";
import { MASTERS } from "./modules/masters/definitions";
import { ACCOUNTS_REPORTS } from "./modules/accounts/reports";
import { STOCK_REPORTS } from "./modules/stock/reports";
import { accessToken } from "./session";

type RouteComponentLoader = () => Promise<RouteComponent | { default: RouteComponent }>;

const desk = (
	path: string,
	component: RouteComponentLoader,
	meta: Record<string, unknown> = {},
): RouteRecordRaw => ({
	path,
	component,
	meta,
});

const routes: RouteRecordRaw[] = [
	{
		path: "/",
		component: () => import("./desk/AuthLayout.vue"),
		meta: { guest: true },
		children: [
			{ path: "", redirect: "/login" },
			{ path: "login", component: () => import("./modules/auth/LoginView.vue") },
			{ path: "register", component: () => import("./modules/auth/RegisterView.vue") },
			{
				path: "verify-email",
				component: () => import("./modules/auth/VerifyEmailView.vue"),
				props: (route) => ({ token: String(route.query.token ?? "") }),
				meta: { open: true },
			},
		],
	},
	{
		path: "/desk",
		component: () => import("./desk/DeskLayout.vue"),
		meta: { auth: true },
		children: [
			{ path: "", redirect: "/desk/setup" },
			desk("setup", () => import("./pages/setup/HomePage.vue")),
			desk("company", () => import("./pages/setup/CompanyPage.vue")),
			desk("companies", () => import("./pages/setup/CompaniesPage.vue")),
			desk("preferences", () => import("./pages/setup/PreferencesPage.vue")),
			desk("user", () => import("./pages/users/UserList.vue")),
			desk("user/new", () => import("./pages/users/UserForm.vue")),
			desk("user/:id", () => import("./pages/users/UserForm.vue")),
			desk("role", () => import("./pages/roles/RoleList.vue")),
			desk("role/new", () => import("./pages/roles/RoleForm.vue")),
			desk("role/:id", () => import("./pages/roles/RoleForm.vue")),
			desk("role-permissions", () => import("./pages/roles/RolePermissionsPage.vue")),
			...STOCK_REPORTS.map(({ key, slug }) =>
				desk(slug, () => import("./pages/stock/StockReportPage.vue"), { report: key }),
			),
			...ACCOUNTS_REPORTS.map(({ key, slug }) =>
				desk(slug, () => import("./pages/accounts/AccountsReportPage.vue"), { report: key }),
			),
			...[...PROJECTS_REPORTS, ...MANUFACTURING_REPORTS].map(({ key, slug }) =>
				desk(slug, () => import("./pages/projects/ProjectsReportPage.vue"), { report: key }),
			),
			desk("project-gantt", () => import("./pages/projects/ProjectBoardPage.vue"), { view: "gantt" }),
			desk("task-kanban", () => import("./pages/projects/ProjectBoardPage.vue"), { view: "kanban" }),
			desk("bank-statement-import", () => import("./pages/accounts/BankingToolsPage.vue"), {
				tool: "import",
			}),
			desk("approvals", () => import("./pages/workflow/ApprovalsPage.vue")),
			desk("data-import", () => import("./pages/data-import/DataImportPage.vue")),
			desk("report-builder", () => import("./pages/reports/ReportBuilderPage.vue")),
			desk("reports", () => import("./pages/reports/SavedReportsPage.vue")),
			desk("customize-form", () => import("./pages/customization/CustomizeForm.vue")),
			desk("custom", () => import("./pages/customization/CustomDocuments.vue")),
			desk("custom/:slug", () => import("./pages/customization/CustomDocuments.vue")),
			desk("custom/:slug/:name", () => import("./pages/customization/CustomDocuments.vue")),
			desk("bom-update-tool", () => import("./pages/manufacturing/BomUpdatePage.vue")),
			desk("bank-clearance", () => import("./pages/accounts/BankingToolsPage.vue"), { tool: "clearance" }),
			// Every document doctype: its list, and one document by name.
			...DOCTYPES.flatMap(({ doctype, path }) => {
				const slug = path.replace("/desk/", "");
				return [
					desk(slug, () => import("./pages/documents/DocumentList.vue"), { doctype }),
					desk(`${slug}/:name`, () => import("./pages/documents/DocumentForm.vue"), { doctype }),
				];
			}),
			// Every setup master: list, new, and one row by id (names can change).
			...MASTERS.flatMap(({ doctype, path }) => {
				const slug = path.replace("/desk/", "");
				return [
					desk(slug, () => import("./pages/masters/MasterList.vue"), { doctype }),
					desk(`${slug}/new`, () => import("./pages/masters/MasterForm.vue"), { doctype }),
					desk(`${slug}/:id`, () => import("./pages/masters/MasterForm.vue"), { doctype }),
				];
			}),
		],
	},
	{ path: "/:pathMatch(.*)*", redirect: "/desk/setup" },
];

export const router = createRouter({ history: createWebHistory(), routes });

// Signed-out users go to sign in. Signed-in users skip the sign-in and register pages.
router.beforeEach((to) => {
	const signedIn = accessToken.value !== null;
	if (to.matched.some((record) => record.meta.auth) && !signedIn) {
		return { path: "/login", query: { next: to.fullPath } };
	}
	if (to.matched.some((record) => record.meta.guest) && !to.meta.open && signedIn) {
		return "/desk/setup";
	}
	return true;
});

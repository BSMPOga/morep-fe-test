import { parseEnv } from "node:util";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

// The API and its settings live in the morep-be repo. The API runs on DB_NAME + "_test", so these tests never touch
// the dev database.
const apiRoot = fileURLToPath(new URL("../morep-be", import.meta.url));
// Real environment variables take precedence over the API's .env, as they do in the API.
const apiEnv = {
	...(existsSync(resolve(apiRoot, ".env")) ? parseEnv(readFileSync(resolve(apiRoot, ".env"), "utf8")) : {}),
	...process.env,
};
// Ports default to the dev ones; set E2E_API_PORT and E2E_WEB_PORT to run beside running dev servers.
const apiPort = process.env.E2E_API_PORT ?? "3000";
const webPort = process.env.E2E_WEB_PORT ?? "5173";

export default defineConfig({
	testDir: "e2e",
	fullyParallel: false,
	workers: 1,
	use: {
		baseURL: `http://localhost:${webPort}`,
		trace: "retain-on-failure",
	},
	projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
	webServer: [
		{
			// Run `pnpm build` in morep-be first, so dist/ exists.
			command: `node ${resolve(apiRoot, "dist/main.js")}`,
			url: `http://localhost:${apiPort}/health`,
			// Never reuse: a server already on the port may point at the dev database.
			reuseExistingServer: false,
			env: {
				PORT: apiPort,
				CORS_ORIGINS: `http://localhost:${webPort}`,
				FRONTEND_URL: `http://localhost:${webPort}`,
				DB_NAME: `${apiEnv.DB_NAME}_test`,
				JWT_SECRET: apiEnv.JWT_SECRET ?? "",
				// Keep test mail in the API instead of sending it through ZeptoMail.
				MAIL_TRANSPORT: "memory",
				// Depreciation is posted by the flows themselves, never by the hourly run.
				DEPRECIATION_SCHEDULER: "false",
			},
		},
		{
			command: `pnpm dev --port ${webPort} --strictPort`,
			url: `http://localhost:${webPort}`,
			reuseExistingServer: false,
			env: { VITE_API_BASE_URL: `http://localhost:${apiPort}` },
		},
	],
});

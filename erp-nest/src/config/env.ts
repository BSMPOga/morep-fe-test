import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";

// Every setting comes from the root .env file (see .env.example). Nothing else reads process.env directly.
// Real environment variables win over the file. Jest gives each test its own process.env copy, so the file
// is merged here rather than loaded into process.env.
const envFile = resolve(__dirname, "../../.env");
const fileValues = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};

const schema = z.object({
	NODE_ENV: z.string().default("development"),
	PORT: z.coerce.number().default(3000),
	// Comma-separated origins allowed to call the API from a browser, e.g. http://localhost:5173
	CORS_ORIGINS: z.string().default("http://localhost:5173"),
	DATABASE_URL: z.string().min(1),
	MIGRATION_DATABASE_URL: z.string().min(1),
	TEST_DATABASE_URL: z.string().min(1),
	TEST_MIGRATION_DATABASE_URL: z.string().min(1),
	JWT_SECRET: z.string().min(32),
	// "zeptomail" sends real email. "memory" keeps messages in the app (tests and local runs without a token).
	MAIL_TRANSPORT: z.enum(["zeptomail", "memory"]).default("zeptomail"),
	ZEPTOMAIL_API_URL: z.string().default("https://api.zeptomail.com/v1.1/email"),
	ZEPTOMAIL_TOKEN: z.string().default(""),
	MAIL_FROM_ADDRESS: z.string().default(""),
	MAIL_FROM_NAME: z.string().default("ERP"),
	// Base URL of the frontend. Email links point here.
	FRONTEND_URL: z.string().default("http://localhost:5173"),
	REDIS_URL: z.string().default("redis://localhost:6379"),
	CLOUDINARY_CLOUD_NAME: z.string().default(""),
	CLOUDINARY_API_KEY: z.string().default(""),
	CLOUDINARY_API_SECRET: z.string().default(""),
	// Set false to run the API without the background worker (for example, a separate worker process).
	JOBS_WORKER: z.enum(["true", "false"]).default("true"),
	// Posts due asset depreciation every hour (on a worker). Tests turn it off and post explicitly.
	DEPRECIATION_SCHEDULER: z.enum(["true", "false"]).default("true"),
	// Daily or weekly Project Updates for projects that collect progress.
	PROJECT_UPDATE_SCHEDULER: z.enum(["true", "false"]).default("true"),
	// Chromium used for PDFs. Point it at any Chrome or Chromium binary.
	PDF_CHROME_PATH: z.string().default(""),
});

const raw: Record<string, string | undefined> = { ...fileValues, ...process.env };

// DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD and DB_NAME can stand in for DATABASE_URL. That one login then also
// runs migrations, unless MIGRATION_DATABASE_URL is set.
if (raw.DB_HOST) {
	const user = encodeURIComponent(raw.DB_USERNAME ?? "");
	const password = encodeURIComponent(raw.DB_PASSWORD ?? "");
	const url = `postgres://${user}:${password}@${raw.DB_HOST}:${raw.DB_PORT ?? 5432}/${raw.DB_NAME ?? ""}`;
	raw.DATABASE_URL ||= url;
	raw.MIGRATION_DATABASE_URL ||= url;
}

// A plain object, so the test setup can point DATABASE_URL at the test database before modules load.
export const env = schema.parse(raw);

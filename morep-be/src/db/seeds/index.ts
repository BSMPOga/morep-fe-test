import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { AddressInfo } from "node:net";
import { env } from "../../config/env";
import { seedAccounts } from "./accounts";
import { seedAssets } from "./assets";
import { seedBuying } from "./buying";
import { Seed } from "./client";
import { seedHistory } from "./history";
import { seedManufacturing } from "./manufacturing";
import { seedOpening } from "./opening";
import { seedProjects } from "./projects";
import { seedSelling } from "./selling";
import { seedSetup } from "./setup";
import { seedStock } from "./stock";
import { seedStockOperations } from "./stock-operations";

// Seeds the test company Serenity with realistic data in every module: pnpm seed (or, in Docker,
// docker compose run --rm api node dist/db/seeds/index.js). It runs the API in-process and creates everything
// through its HTTP routes, so the ledgers, statuses and links are what real use would make.
//
// Safe to run again: masters are matched by name and a module whose documents exist is skipped. It only adds data
// to Serenity; it never updates or deletes anything else.
const ADMIN = {
	firstName: "Serenity",
	lastName: "Admin",
	email: "tec@usemorney.com",
	password: "great@kali",
	companyName: "Serenity",
	country: "NG",
	currency: "NGN",
};

// Dependency order: masters first, stock before it is sold or used, payments once the invoices exist. Opening
// balances come before the history: the history closes its years, and no Opening Entry is accepted once any period is
// closed. The history reopens and recloses the books it posts into, and keeps its stock in its own warehouse.
const MODULES: [string, (s: Seed) => Promise<void>][] = [
	["opening balances", seedOpening],
	["history (eleven earlier years)", seedHistory],
	["buying", seedBuying],
	["stock", seedStock],
	["selling", seedSelling],
	["manufacturing", seedManufacturing],
	["stock operations", seedStockOperations],
	["projects", seedProjects],
	// After the stock modules: repairs and capitalizations consume stock, which cannot be backdated.
	["assets", seedAssets],
	["accounts and banking", seedAccounts],
];

async function main() {
	// Mail stays in the process (verification links are read from it), and no background jobs run.
	env.MAIL_TRANSPORT = "memory";
	env.JOBS_WORKER = "false";
	const { AppModule } = await import("../../app.module");
	const { MailService } = await import("../../modules/mail/mail.service");
	const app = await NestFactory.create(AppModule, { logger: ["error", "warn"] });
	await app.listen(0, "127.0.0.1");
	const { port } = app.getHttpServer().address() as AddressInfo;
	const anonymous = new Seed(`http://127.0.0.1:${port}`);
	const mail = app.get(MailService);

	const verify = async (email: string) => {
		const message = [...mail.sent].reverse().find((sent) => sent.to === email);
		const link = message?.text.match(/https?:\/\/\S+/)?.[0];
		if (!link) throw new Error(`No verification email for ${email}`);
		await anonymous.post("/auth/verify-email", { token: new URL(link).searchParams.get("token") });
	};
	const login = () =>
		anonymous.post<{ accessToken: string }>("/auth/login", { email: ADMIN.email, password: ADMIN.password });

	try {
		let session = await login().catch((error: Error) => error);
		if (session instanceof Error) {
			if (!/401/.test(session.message)) throw session;
			console.log(`Registering ${ADMIN.companyName} (${ADMIN.email})`);
			await anonymous.post("/auth/register", ADMIN);
			await verify(ADMIN.email);
			session = await login();
		}
		const s = anonymous.signedIn(session.accessToken, async () => (await login()).accessToken);
		const company = await s.get<{ name: string }>("/company");
		if (company.name !== ADMIN.companyName) {
			throw new Error(
				`${ADMIN.email} belongs to ${company.name}, not ${ADMIN.companyName}; nothing was seeded`,
			);
		}

		console.log("Seeding setup (company, people, masters)");
		await seedSetup({ s, password: ADMIN.password, verify });
		for (const [name, seed] of MODULES) {
			console.log(`Seeding ${name}`);
			await seed(s);
		}
		console.log(`Done. Sign in as ${ADMIN.email}.`);
	} finally {
		await app.close();
	}
}

main().catch((error) => {
	console.error(error instanceof Error ? error.message : error);
	process.exit(1);
});

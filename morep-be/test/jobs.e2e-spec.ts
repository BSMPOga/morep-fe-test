import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
import IORedis from "ioredis";
import { ClsService } from "nestjs-cls";
import { AppModule } from "../src/app.module";
import { env } from "../src/config/env";
import { JobsService } from "../src/modules/jobs/jobs.service";
import { companyRedisPrefix } from "../src/modules/jobs/redis-keys";

// Runs against the real Redis in REDIS_URL. Each company's jobs must live under its own key prefix.
describe("jobs, per-company Redis keys (e2e)", () => {
	let app: INestApplication;
	let jobs: JobsService;
	let cls: ClsService;
	let redis: IORedis;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		jobs = app.get(JobsService);
		cls = app.get(ClsService);
		redis = new IORedis(env.REDIS_URL);
	});

	afterAll(async () => {
		redis.disconnect();
		await app.close();
	});

	async function keysFor(companyId: string): Promise<string[]> {
		const found: string[] = [];
		let cursor = "0";
		do {
			const [next, keys] = await redis.scan(
				cursor,
				"MATCH",
				`${companyRedisPrefix(companyId)}:*`,
				"COUNT",
				500,
			);
			cursor = next;
			found.push(...keys);
		} while (cursor !== "0");
		return found;
	}

	it("stores each company's jobs under its own prefix, and runs them inside that company", async () => {
		const companyA = randomUUID();
		const companyB = randomUUID();
		const seen: { company: string; marker: string }[] = [];
		jobs.register("test.record-company", async (data) => {
			seen.push({ company: cls.get<string>("companyId"), marker: (data as { marker: string }).marker });
		});

		await jobs.enqueue("test.record-company", companyA, { marker: "a" });
		await jobs.enqueue("test.record-company", companyB, { marker: "b" });

		const deadline = Date.now() + 15000;
		while (seen.length < 2 && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		expect(seen).toEqual(
			expect.arrayContaining([
				{ company: companyA, marker: "a" },
				{ company: companyB, marker: "b" },
			]),
		);

		const keysA = await keysFor(companyA);
		const keysB = await keysFor(companyB);
		expect(keysA.length).toBeGreaterThan(0);
		expect(keysB.length).toBeGreaterThan(0);
		expect(keysA.every((key) => key.startsWith(`${companyRedisPrefix(companyA)}:jobs:`))).toBe(true);
		expect(keysA.some((key) => key.includes(companyB))).toBe(false);
	});

	it("leaves no job key outside a company prefix", async () => {
		const shared: string[] = [];
		let cursor = "0";
		do {
			const [next, keys] = await redis.scan(cursor, "MATCH", `${env.REDIS_PREFIX}:*`, "COUNT", 1000);
			cursor = next;
			shared.push(...keys.filter((key) => !key.startsWith(`${env.REDIS_PREFIX}:company:`)));
		} while (cursor !== "0");
		expect(shared).toEqual([]);
	});
});

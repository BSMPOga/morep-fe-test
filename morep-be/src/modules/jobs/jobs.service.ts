import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Job, Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import { ClsService } from "nestjs-cls";
import { DataSource } from "typeorm";
import { env } from "../../config/env";
import { companyRedisPrefix } from "./redis-keys";

const QUEUE = "jobs";
const DISCOVERY_MS = 30_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type JobHandler = (data: unknown) => Promise<void>;

// One queue per company, under <REDIS_PREFIX>:company:<id>:jobs:*, so no Redis key is shared between companies.
// A worker serves one company's queue and restores that company before every job, so the handler's queries
// and writes stay inside it.
// ponytail: one worker per company with queued work, per process. Add idle-worker shutdown when the number of
// active companies per process gets large.
@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
	private readonly logger = new Logger(JobsService.name);
	private readonly handlers = new Map<string, JobHandler>();
	private readonly queues = new Map<string, Queue>();
	private readonly workers = new Map<string, Worker>();
	private redis?: IORedis;
	private discovery?: NodeJS.Timeout;

	constructor(
		private readonly cls: ClsService,
		private readonly dataSource: DataSource,
	) {}

	async onModuleInit(): Promise<void> {
		if (env.JOBS_WORKER !== "true") {
			return;
		}
		// Picks up companies that queued work before this process started, or from another process.
		this.redis = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
		await this.discoverQueues();
		this.discovery = setInterval(() => void this.discoverQueues(), DISCOVERY_MS);
		this.discovery.unref();
	}

	async onModuleDestroy(): Promise<void> {
		clearInterval(this.discovery);
		await Promise.all([...this.workers.values()].map((worker) => worker.close()));
		await Promise.all([...this.queues.values()].map((queue) => queue.close()));
		this.redis?.disconnect();
	}

	register(name: string, handler: JobHandler): void {
		this.handlers.set(name, handler);
	}

	// Retries with backoff. A job that still fails is kept in Redis, under its company, for inspection.
	async enqueue(name: string, companyId: string, data: unknown): Promise<void> {
		await this.queueFor(companyId).add(name, data, {
			attempts: 5,
			backoff: { type: "exponential", delay: 1000 },
			removeOnComplete: 500,
			removeOnFail: 1000,
		});
		if (env.JOBS_WORKER === "true") {
			this.workerFor(companyId);
		}
	}

	private queueFor(companyId: string): Queue {
		let queue = this.queues.get(companyId);
		if (!queue) {
			queue = new Queue(QUEUE, { connection: redisConnection(), prefix: companyRedisPrefix(companyId) });
			this.queues.set(companyId, queue);
		}
		return queue;
	}

	private workerFor(companyId: string): Worker {
		let worker = this.workers.get(companyId);
		if (!worker) {
			worker = new Worker(QUEUE, (job) => this.run(companyId, job), {
				connection: redisConnection(),
				prefix: companyRedisPrefix(companyId),
			});
			worker.on("failed", (job, error) =>
				this.logger.error(`Job ${job?.name} for company ${companyId} failed: ${error.message}`),
			);
			this.workers.set(companyId, worker);
		}
		return worker;
	}

	private async discoverQueues(): Promise<void> {
		if (!this.redis) return;
		let cursor = "0";
		do {
			const [next, keys] = await this.redis.scan(
				cursor,
				"MATCH",
				`${companyRedisPrefix("*")}:${QUEUE}:meta`,
				"COUNT",
				500,
			);
			cursor = next;
			const ids = keys.map((key) => key.split(":")[2]).filter((id) => UUID.test(id));
			if (!ids.length) continue;
			// Only this database's companies: a queue left by the tests or another database gets no worker.
			const rows: { id: string }[] = await this.dataSource.query(
				`SELECT id::text FROM companies WHERE id = ANY($1::uuid[])`,
				[ids],
			);
			for (const { id } of rows) this.workerFor(id);
		} while (cursor !== "0");
	}

	private async run(companyId: string, job: Job): Promise<void> {
		const handler = this.handlers.get(job.name);
		if (!handler) {
			throw new Error(`No handler registered for job ${job.name}`);
		}
		await this.cls.run(async () => {
			this.cls.set("companyId", companyId);
			await handler(job.data);
		});
	}
}

function redisConnection() {
	const url = new URL(env.REDIS_URL);
	return {
		host: url.hostname,
		port: Number(url.port || 6379),
		username: url.username || undefined,
		password: url.password ? decodeURIComponent(url.password) : undefined,
		maxRetriesPerRequest: null,
	};
}

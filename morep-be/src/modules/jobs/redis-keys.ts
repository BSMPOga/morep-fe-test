import { env } from "../../config/env";

// Every Redis key the app writes lives under its company, so one company's data can be listed, moved or
// deleted on its own: <REDIS_PREFIX>:company:<companyId>:<...parts>.
export const companyRedisPrefix = (companyId: string) => `${env.REDIS_PREFIX}:company:${companyId}`;

export const companyRedisKey = (companyId: string, ...parts: string[]) =>
	[companyRedisPrefix(companyId), ...parts].join(":");

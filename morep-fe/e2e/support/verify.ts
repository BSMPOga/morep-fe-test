import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { Client } from "pg";
import type { APIRequestContext } from "@playwright/test";

// The API's .env, with real environment variables taking precedence (as they do in the API).
const apiEnv = {
	...parseEnv(readFileSync(fileURLToPath(new URL("../../../morep-be/.env", import.meta.url)), "utf8")),
	...process.env,
};

export const uniqueEmail = () => `e2e-${randomUUID().slice(0, 8)}@acme.test`;

// The API only sends verification by email, which is a logging stub in development. The test reads the user
// from the test database and signs the same token the API would have sent, with the project's JWT secret.
export async function verifyEmail(request: APIRequestContext, email: string): Promise<void> {
	const client = new Client({
		host: apiEnv.DB_HOST,
		port: Number(apiEnv.DB_PORT ?? 5432),
		user: apiEnv.DB_USERNAME,
		password: apiEnv.DB_PASSWORD,
		database: `${apiEnv.DB_NAME}_test`,
	});
	await client.connect();
	try {
		const { rows } = await client.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email]);
		if (rows.length === 0) {
			throw new Error(`No user ${email} in the test database`);
		}
		const token = signJwt({ sub: rows[0].id, purpose: "verify" }, apiEnv.JWT_SECRET);
		const response = await request.post(
			`http://localhost:${process.env.E2E_API_PORT ?? "3000"}/auth/verify-email`,
			{
				data: { token },
			},
		);
		if (!response.ok()) {
			throw new Error(`verify-email failed: ${response.status()}`);
		}
	} finally {
		await client.end();
	}
}

function signJwt(payload: Record<string, unknown>, secret: string): string {
	const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ ...payload, iat: Math.floor(Date.now() / 1000) })}`;
	return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

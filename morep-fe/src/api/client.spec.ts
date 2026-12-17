import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearSession, session, setSession } from "../session";
import { apiRequest, ApiError } from "./client";

const json = (status: number, body: unknown = {}) =>
	new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
	localStorage.clear();
	clearSession();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

it("sends the stored access token as a Bearer token on auth requests", async () => {
	setSession({ accessToken: "access-1", refreshToken: "refresh-1" });
	const fetchMock = vi.fn().mockResolvedValue(json(200, { ok: true }));
	vi.stubGlobal("fetch", fetchMock);

	await apiRequest("/company", { auth: true });

	const init = fetchMock.mock.calls[0][1] as RequestInit;
	expect((init.headers as Record<string, string>).Authorization).toBe("Bearer access-1");
});

it("does not send a token on public requests", async () => {
	setSession({ accessToken: "access-1", refreshToken: "refresh-1" });
	const fetchMock = vi.fn().mockResolvedValue(json(200, {}));
	vi.stubGlobal("fetch", fetchMock);

	await apiRequest("/auth/login", { body: { email: "a@b.test" } });

	const init = fetchMock.mock.calls[0][1] as RequestInit;
	expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
});

it("on 401, refreshes the session once, stores the new pair, and retries", async () => {
	setSession({ accessToken: "old-access", refreshToken: "refresh-1" });
	const fetchMock = vi
		.fn()
		.mockResolvedValueOnce(json(401, { message: "expired" }))
		.mockResolvedValueOnce(json(201, { accessToken: "new-access", refreshToken: "refresh-2" }))
		.mockResolvedValueOnce(json(200, { name: "Acme" }));
	vi.stubGlobal("fetch", fetchMock);

	const result = await apiRequest<{ name: string }>("/company", { auth: true });

	expect(result).toEqual({ name: "Acme" });
	const [refreshUrl, refreshInit] = fetchMock.mock.calls[1];
	expect(refreshUrl).toBe(`${import.meta.env.VITE_API_BASE_URL}/auth/refresh`);
	expect(JSON.parse((refreshInit as RequestInit).body as string)).toEqual({ token: "refresh-1" });
	const retryInit = fetchMock.mock.calls[2][1] as RequestInit;
	expect((retryInit.headers as Record<string, string>).Authorization).toBe("Bearer new-access");
	expect(session.value).toEqual({ accessToken: "new-access", refreshToken: "refresh-2" });
	expect(JSON.parse(localStorage.getItem("morep.session") as string)).toEqual({
		accessToken: "new-access",
		refreshToken: "refresh-2",
	});
});

it("when the refresh fails, clears the session and reports an expired session", async () => {
	setSession({ accessToken: "old-access", refreshToken: "refresh-1" });
	vi.stubGlobal(
		"fetch",
		vi
			.fn()
			.mockResolvedValueOnce(json(401))
			.mockResolvedValueOnce(json(401, { message: "revoked" })),
	);

	await expect(apiRequest("/company", { auth: true })).rejects.toBeInstanceOf(ApiError);
	expect(session.value).toBeNull();
	expect(localStorage.getItem("morep.session")).toBeNull();
});

it("refuses an auth request when nobody is signed in, without calling the API", async () => {
	const fetchMock = vi.fn();
	vi.stubGlobal("fetch", fetchMock);

	await expect(apiRequest("/company", { auth: true })).rejects.toMatchObject({ status: 401 });
	expect(fetchMock).not.toHaveBeenCalled();
});

it("treats an empty 200 or a 204 as success with no body", async () => {
	setSession({ accessToken: "access-1", refreshToken: "refresh-1" });
	vi.stubGlobal(
		"fetch",
		vi
			.fn()
			.mockResolvedValueOnce(new Response("", { status: 200 }))
			.mockResolvedValueOnce(new Response(null, { status: 204 })),
	);

	await expect(apiRequest("/users/u1", { auth: true, method: "PUT", body: {} })).resolves.toBeUndefined();
	await expect(
		apiRequest("/users/u1/roles", { auth: true, method: "PUT", body: {} }),
	).resolves.toBeUndefined();
});

it("reads the API's error shape: field errors for 422, the message otherwise", async () => {
	setSession({ accessToken: "access-1", refreshToken: "refresh-1" });
	vi.stubGlobal(
		"fetch",
		vi
			.fn()
			.mockResolvedValueOnce(
				json(422, {
					statusCode: 422,
					error: "Validation Error",
					message: "Some fields are not valid. Check each one.",
					errors: [
						{ field: "firstName", message: "This field is required" },
						{ field: "email", message: "Invalid email address" },
					],
				}),
			)
			.mockResolvedValueOnce(
				json(400, { statusCode: 400, error: "Bad Request", message: "Supplier X is on hold" }),
			)
			.mockResolvedValueOnce(new Response("<html>gateway</html>", { status: 502 })),
	);

	const invalid = await apiRequest("/users", { auth: true, body: {} }).catch((error: ApiError) => error);
	expect(invalid).toMatchObject({
		status: 422,
		message: "firstName: This field is required; email: Invalid email address",
	});
	expect((invalid as ApiError).fieldErrors).toHaveLength(2);
	await expect(apiRequest("/documents/x", { auth: true })).rejects.toMatchObject({
		status: 400,
		message: "Supplier X is on hold",
	});
	await expect(apiRequest("/documents/x", { auth: true })).rejects.toMatchObject({
		status: 502,
		message: "Something went wrong. Try again.",
	});
});

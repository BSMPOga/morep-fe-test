import { clearSession, session, setSession, type TokenPair } from "../session";

export interface FieldError {
	field: string;
	message: string;
}

// The API's error response: { statusCode, error, message, errors? }. A 422 lists one error per field.
export class ApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
		readonly fieldErrors: FieldError[] = [],
	) {
		super(message);
	}
}

interface RequestOptions {
	method?: "GET" | "POST" | "PUT" | "DELETE";
	body?: unknown;
	// Send the stored access token as a Bearer token. A 401 refreshes the session once and retries.
	auth?: boolean;
}

function baseUrl(): string {
	const url = import.meta.env.VITE_API_BASE_URL;
	if (!url) {
		throw new Error("VITE_API_BASE_URL is not set. Copy .env.example to .env and set the API base URL.");
	}
	return url.replace(/\/$/, "");
}

async function fetchWithToken(
	path: string,
	options: RequestOptions,
	accessToken?: string,
): Promise<Response> {
	return fetch(`${baseUrl()}${path}`, {
		method: options.method ?? (options.body === undefined ? "GET" : "POST"),
		headers: {
			"Content-Type": "application/json",
			...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
		},
		body: options.body === undefined ? undefined : JSON.stringify(options.body),
	});
}

async function failIfNotOk(response: Response): Promise<void> {
	if (!response.ok) {
		const payload = await response.json().catch(() => ({}));
		const errors: FieldError[] = Array.isArray(payload.errors) ? payload.errors : [];
		// Field errors read better than the summary: "firstName: This field is required; email: Invalid email".
		const message = errors.length
			? errors.map((error) => `${error.field}: ${error.message}`).join("; ")
			: typeof payload.message === "string" && payload.message
				? payload.message
				: "Something went wrong. Try again.";
		throw new ApiError(response.status, message, errors);
	}
}

// One refresh at a time: parallel 401s share the same refresh instead of rotating the token several times.
let refreshing: Promise<boolean> | null = null;

function refreshSession(): Promise<boolean> {
	refreshing ??= (async () => {
		const current = session.value;
		if (!current) {
			return false;
		}
		try {
			const response = await fetchWithToken("/auth/refresh", { body: { token: current.refreshToken } });
			await failIfNotOk(response);
			setSession((await response.json()) as TokenPair);
			return true;
		} catch {
			clearSession();
			return false;
		} finally {
			refreshing = null;
		}
	})();
	return refreshing;
}

// Sends a request. For auth requests, a 401 refreshes the session once and retries. Returns the response when ok.
async function send(path: string, options: RequestOptions): Promise<Response> {
	if (!options.auth) {
		const response = await fetchWithToken(path, options);
		await failIfNotOk(response);
		return response;
	}
	const accessToken = session.value?.accessToken;
	if (!accessToken) {
		throw new ApiError(401, "You are not signed in.");
	}
	let response = await fetchWithToken(path, options, accessToken);
	if (response.status === 401) {
		if (!(await refreshSession())) {
			throw new ApiError(401, "Your session has expired. Sign in again.");
		}
		response = await fetchWithToken(path, options, session.value?.accessToken);
	}
	await failIfNotOk(response);
	return response;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
	const response = await send(path, options);
	// A route that returns nothing may answer 204 or an empty 200; neither has JSON to parse.
	const text = await response.text();
	return (text ? JSON.parse(text) : undefined) as T;
}

// For files such as PDFs. Returns the bytes as a Blob.
export async function apiDownload(path: string): Promise<Blob> {
	const response = await send(path, { auth: true });
	return response.blob();
}

// Uploads a file as multipart form data. Used by the files API.
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
	const accessToken = session.value?.accessToken;
	if (!accessToken) {
		throw new ApiError(401, "You are not signed in.");
	}
	const send = () =>
		fetch(`${baseUrl()}${path}`, {
			method: "POST",
			headers: { Authorization: `Bearer ${session.value?.accessToken ?? accessToken}` },
			body: form,
		});
	let response = await send();
	if (response.status === 401 && (await refreshSession())) {
		response = await send();
	}
	await failIfNotOk(response);
	return (await response.json()) as T;
}

// The query string of a list page or search. `filters` become keys of their own; blank values are left out.
export function listParams(
	query: { filters?: Record<string, string> } & Record<string, unknown>,
): URLSearchParams {
	const params = new URLSearchParams();
	const { filters = {}, ...fixed } = query;
	for (const [key, value] of Object.entries({ ...filters, ...fixed })) {
		if (value !== undefined && value !== null && String(value).trim() !== "")
			params.set(key, String(value).trim());
	}
	return params;
}

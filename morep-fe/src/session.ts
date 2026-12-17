import { computed, ref } from "vue";

// Both tokens are kept in localStorage, so a reload keeps the user signed in. Anything on the page can read them,
// so the page must load no third-party scripts, and the API keeps token lifetimes short.
const STORAGE_KEY = "morep.session";

export interface TokenPair {
	accessToken: string;
	refreshToken: string;
}

function readStored(): TokenPair | null {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		return raw ? (JSON.parse(raw) as TokenPair) : null;
	} catch {
		// Storage can be blocked (private mode, disabled site data). The user then signs in again.
		return null;
	}
}

function writeStored(tokens: TokenPair | null): void {
	try {
		if (tokens) {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(tokens));
		} else {
			localStorage.removeItem(STORAGE_KEY);
		}
	} catch {
		// Keep the session in memory for this page view if storage is unavailable.
	}
}

export const session = ref<TokenPair | null>(readStored());
export const accessToken = computed(() => session.value?.accessToken ?? null);

export function setSession(tokens: TokenPair): void {
	session.value = tokens;
	writeStored(tokens);
}

export function clearSession(): void {
	session.value = null;
	writeStored(null);
}

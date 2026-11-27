<script setup lang="ts">
import { FrappeUIProvider } from "frappe-ui";
import { watch } from "vue";
import { useRouter } from "vue-router";
import { clearGrants, loadGrants } from "./modules/access/access";
import { accessToken } from "./session";

const router = useRouter();

// Loads what the user may do whenever a session starts, including one restored after a reload. A session that
// ends (sign out, or a refresh that failed) sends the user back to sign in.
watch(
	accessToken,
	async (token, previous) => {
		if (token) {
			try {
				await loadGrants();
			} catch {
				// The API still enforces every rule. The UI shows fewer controls until the next load.
			}
		} else {
			clearGrants();
			if (previous) await router.push("/login");
		}
	},
	{ immediate: true },
);
</script>

<template>
	<FrappeUIProvider>
		<router-view />
	</FrappeUIProvider>
</template>

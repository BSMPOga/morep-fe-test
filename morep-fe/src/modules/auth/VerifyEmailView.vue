<script setup lang="ts">
import { Alert } from "frappe-ui";
import { onMounted, ref } from "vue";
import AppCard from "../../components/ui/AppCard.vue";
import { ApiError } from "../../api/client";
import { verifyEmail } from "./auth.api";

// Opened from the link in the verification email. Verifies the account once, then the user signs in.
const props = defineProps<{ token: string }>();
const state = ref<"pending" | "verified" | "failed">("pending");
const message = ref("");

onMounted(async () => {
	try {
		await verifyEmail(props.token);
		state.value = "verified";
	} catch (cause) {
		state.value = "failed";
		message.value =
			cause instanceof ApiError && cause.status === 401
				? "This link is invalid or has expired. Register again or ask for a new link."
				: "Could not verify your email. Try again.";
	}
});
</script>

<template>
	<AppCard class="w-full max-w-sm">
		<h2 class="text-xl font-semibold text-ink-gray-8">Verify your email</h2>
		<p v-if="state === 'pending'" class="text-base text-ink-gray-5">Verifying…</p>
		<Alert
			v-else-if="state === 'verified'"
			theme="green"
			description="Your email is verified. You can sign in now."
		/>
		<Alert v-else theme="red" :description="message" />
	</AppCard>
</template>

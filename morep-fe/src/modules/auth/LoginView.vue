<script setup lang="ts">
import { loginSchema } from "../../shared";
import { Alert, Button, FormControl } from "frappe-ui";
import { reactive, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import AppCard from "../../components/ui/AppCard.vue";
import { ApiError } from "../../api/client";
import { setSession } from "../../session";
import { login } from "./auth.api";

const route = useRoute();
const router = useRouter();
const form = reactive({ email: "", password: "" });
const error = ref<string | null>(null);
const pending = ref(false);

async function submit() {
	error.value = null;
	const parsed = loginSchema.safeParse(form);
	if (!parsed.success) {
		error.value = parsed.error.issues[0]?.message ?? "Check the form";
		return;
	}
	pending.value = true;
	try {
		setSession(await login(parsed.data));
		const next =
			typeof route.query.next === "string" && route.query.next.startsWith("/desk")
				? route.query.next
				: "/desk/setup";
		await router.push(next);
	} catch (cause) {
		if (cause instanceof ApiError && cause.status === 403) {
			error.value = "Verify your email before signing in.";
		} else if (cause instanceof ApiError && cause.status === 401) {
			error.value = "Email or password is incorrect.";
		} else {
			error.value = "Could not sign in. Try again.";
		}
	} finally {
		pending.value = false;
	}
}
</script>

<template>
	<AppCard class="w-full max-w-sm">
		<div class="flex flex-col gap-1">
			<h2 class="text-xl font-semibold text-ink-gray-8">Sign in</h2>
			<p class="text-base text-ink-gray-5">Use your company email and password.</p>
		</div>

		<form class="flex flex-col gap-4" novalidate @submit.prevent="submit">
			<FormControl v-model="form.email" type="email" label="Email" name="email" autocomplete="username" />
			<FormControl
				v-model="form.password"
				type="password"
				label="Password"
				name="password"
				autocomplete="current-password"
			/>

			<Alert v-if="error" theme="red" :description="error" />

			<Button type="submit" variant="solid" :loading="pending" class="w-full">Sign in</Button>
		</form>
	</AppCard>
</template>

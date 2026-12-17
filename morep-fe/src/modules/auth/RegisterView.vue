<script setup lang="ts">
import { registerSchema } from "../../shared";
import { Alert, Button, FormControl } from "frappe-ui";
import { computed, reactive, ref, watch } from "vue";
import AppCard from "../../components/ui/AppCard.vue";
import { ApiError } from "../../api/client";
import { countries, countryByCode } from "../../data/countries";
import { register } from "./auth.api";

const form = reactive({
	firstName: "",
	lastName: "",
	companyName: "",
	country: "",
	currency: "",
	email: "",
	password: "",
});
const error = ref<string | null>(null);
const done = ref(false);
const pending = ref(false);

const countryOptions = computed(() =>
	countries.map((country) => ({ label: country.name, value: country.code })),
);

// Picking a country fills in its currency. The user can still change the currency afterwards.
watch(
	() => form.country,
	(code) => {
		const country = countryByCode(code);
		if (country) {
			form.currency = country.currency.code;
		}
	},
);

async function submit() {
	error.value = null;
	const parsed = registerSchema.safeParse({ ...form, currency: form.currency.toUpperCase() });
	if (!parsed.success) {
		error.value = parsed.error.issues[0]?.message ?? "Check the form";
		return;
	}
	pending.value = true;
	try {
		await register(parsed.data);
		done.value = true;
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not register. Try again.";
	} finally {
		pending.value = false;
	}
}
</script>

<template>
	<AppCard class="w-full max-w-md">
		<div class="flex flex-col gap-1">
			<h2 class="text-xl font-semibold text-ink-gray-8">Register your company</h2>
			<p class="text-base text-ink-gray-5">Creates the company and its admin account.</p>
		</div>

		<Alert
			v-if="done"
			theme="green"
			description="Registration received. Check your email to verify the admin account, then sign in."
		/>

		<form v-else class="flex flex-col gap-4" novalidate @submit.prevent="submit">
			<FormControl v-model="form.companyName" type="text" label="Company name" name="companyName" />
			<FormControl
				v-model="form.country"
				type="select"
				label="Country"
				name="country"
				placeholder="Select a country"
				:options="countryOptions"
			/>
			<FormControl
				v-model="form.currency"
				type="text"
				label="Currency (ISO code)"
				name="currency"
				:maxlength="3"
			/>
			<div class="grid grid-cols-2 gap-4">
				<FormControl
					v-model="form.firstName"
					type="text"
					label="First name"
					name="firstName"
					autocomplete="given-name"
				/>
				<FormControl
					v-model="form.lastName"
					type="text"
					label="Last name"
					name="lastName"
					autocomplete="family-name"
				/>
			</div>
			<FormControl v-model="form.email" type="email" label="Admin email" name="email" autocomplete="email" />
			<FormControl
				v-model="form.password"
				type="password"
				label="Password (at least 8 characters)"
				name="password"
				autocomplete="new-password"
			/>

			<Alert v-if="error" theme="red" :description="error" />

			<Button type="submit" variant="solid" :loading="pending" class="w-full">Register</Button>
		</form>
	</AppCard>
</template>

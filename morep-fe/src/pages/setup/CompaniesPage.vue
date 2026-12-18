<script setup lang="ts">
import { Alert, Button, FormControl } from "frappe-ui";
import { onMounted, reactive, ref, watch } from "vue";
import AppCheckboxGroup from "../../components/ui/AppCheckboxGroup.vue";
import FormSection from "../../desk/FormSection.vue";
import FormView from "../../desk/FormView.vue";
import { ApiError } from "../../api/client";
import { countries, countryByCode } from "../../data/countries";
import {
	childCompanies,
	createChildCompany,
	getCompany,
	loadMyCompanies,
	setCompanyModules,
	switchCompany,
} from "../../modules/company/company.api";
import { MODULE_TOGGLES, type CompanySummary, type ModuleToggle } from "../../shared";

// The companies below the current one: add a child company, open one, and switch its modules on or off. A top-level
// company also sets its own modules here (docs/modules/multi-company.md in morep-be).
const label = (module: ModuleToggle) => module[0].toUpperCase() + module.slice(1);
const moduleOptions = MODULE_TOGGLES.map((module) => ({ value: module, label: label(module) }));

const rows = ref<CompanySummary[]>([]);
// Per company: the modules switched on, as the checkboxes show them.
const enabled = ref<Record<string, string[]>>({});
const error = ref<string | null>(null);
const message = ref<string | null>(null);
const busy = ref<string | null>(null);
const form = reactive({ companyName: "", country: "", currency: "" });
const countryOptions = countries.map((country) => ({ label: country.name, value: country.code }));
watch(
	() => form.country,
	(code) => {
		const country = countryByCode(code);
		if (country) form.currency = country.currency.code;
	},
);

const disabledOf = (id: string) => MODULE_TOGGLES.filter((module) => !enabled.value[id]?.includes(module));
const key = (list: readonly string[]) => [...list].sort().join();
const changed = (row: CompanySummary) => key(disabledOf(row.id)) !== key(row.disabledModules);

const fail = (cause: unknown, fallback: string) =>
	(error.value = cause instanceof ApiError ? cause.message : fallback);

async function load() {
	try {
		const current = await getCompany();
		const children = await childCompanies();
		rows.value = [
			...(current.parentCompanyId === null
				? [
						{
							id: current.id,
							name: `${current.name} (this company)`,
							parentCompanyId: null,
							disabledModules: current.disabledModules,
						},
					]
				: []),
			...children,
		];
		enabled.value = Object.fromEntries(
			rows.value.map((row) => [
				row.id,
				MODULE_TOGGLES.filter((module) => !row.disabledModules.includes(module)),
			]),
		);
	} catch (cause) {
		fail(cause, "Could not load the companies.");
	}
}

async function saveModules(row: CompanySummary) {
	busy.value = row.id;
	error.value = message.value = null;
	try {
		const saved = await setCompanyModules(row.id, disabledOf(row.id));
		rows.value = rows.value.map((r) =>
			r.id === row.id ? { ...r, disabledModules: saved.disabledModules } : r,
		);
		message.value = `Modules saved for ${row.name}.`;
	} catch (cause) {
		fail(cause, "Could not save. Try again.");
	} finally {
		busy.value = null;
	}
}

async function addCompany() {
	busy.value = "new";
	error.value = message.value = null;
	try {
		const created = await createChildCompany({ ...form, currency: form.currency.toUpperCase() });
		Object.assign(form, { companyName: "", country: "", currency: "" });
		message.value = `${created.name} created.`;
		await Promise.all([load(), loadMyCompanies()]);
	} catch (cause) {
		fail(cause, "Could not create the company.");
	} finally {
		busy.value = null;
	}
}

onMounted(load);
</script>

<template>
	<FormView list-label="Setup" list-to="/desk/setup" title="Companies">
		<div v-if="error || message" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert v-if="error" theme="red" :description="error" />
			<Alert v-if="message" theme="green" :description="message" />
		</div>

		<FormSection title="Add Company">
			<FormControl v-model="form.companyName" type="text" label="Company Name" name="companyName" required />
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
			<div class="flex items-end">
				<Button
					variant="solid"
					:loading="busy === 'new'"
					:disabled="!form.companyName || !form.country || form.currency.length !== 3"
					@click="addCompany"
					>Add Company</Button
				>
			</div>
		</FormSection>

		<p v-if="rows.length === 0" class="mx-auto w-full max-w-4xl px-5 py-4 text-base text-ink-gray-6">
			No companies below this one yet.
		</p>
		<FormSection v-for="row in rows" :key="row.id" :title="row.name" wide>
			<AppCheckboxGroup v-model="enabled[row.id]" legend="Modules" :options="moduleOptions" />
			<div class="flex gap-2">
				<Button v-if="changed(row)" variant="solid" :loading="busy === row.id" @click="saveModules(row)"
					>Save Modules</Button
				>
				<Button v-if="row.parentCompanyId !== null" @click="switchCompany(row.id)">Open</Button>
			</div>
		</FormSection>
	</FormView>
</template>

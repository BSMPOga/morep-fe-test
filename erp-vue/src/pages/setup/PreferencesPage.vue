<script setup lang="ts">
import { EXCHANGE_RATE_SOURCES, SALES_ORDER_APPROVAL } from "../../shared";
import { Alert, Button } from "frappe-ui";
import { computed, onMounted, ref } from "vue";
import FormSection from "../../desk/FormSection.vue";
import FormView from "../../desk/FormView.vue";
import { ApiError, apiRequest } from "../../api/client";
import { can } from "../../modules/access/access";
import type { Field } from "../../modules/masters/definitions";
import MasterField from "../masters/MasterField.vue";

// The company's preferences: sales order approval, where exchange rates come from, and credit limits. A manager of
// the module a preference governs may change it (System Manager may change all of them).
type Preferences = Record<string, unknown>;

const SECTIONS: { title: string; resource: "selling" | "accounts"; fields: Field[] }[] = [
	{
		title: "Sales Order Approval",
		resource: "selling",
		fields: [
			{
				key: "salesOrderApproval",
				label: "Sales orders need approval",
				type: "select",
				options: SALES_ORDER_APPROVAL,
				required: true,
			},
			{ key: "salesOrderApprovalAmount", label: "Approval needed above (base grand total)", type: "decimal" },
		],
	},
	{
		title: "Credit Limits",
		resource: "selling",
		fields: [{ key: "enforceCreditLimit", label: "Enforce customer credit limits", type: "check" }],
	},
	{
		title: "Exchange Rates",
		resource: "accounts",
		fields: [
			{
				key: "exchangeRateSource",
				label: "Exchange rates on foreign-currency documents",
				type: "select",
				options: EXCHANGE_RATE_SOURCES,
				required: true,
			},
		],
	},
];

const saved = ref<Preferences | null>(null);
const values = ref<Preferences>({});
const error = ref<string | null>(null);
const message = ref<string | null>(null);
const busy = ref(false);

const editable = (resource: "selling" | "accounts") => can(resource, "approve");
const changed = computed(() =>
	Object.fromEntries(
		SECTIONS.flatMap((section) => section.fields)
			.filter((field) => String(values.value[field.key] ?? "") !== String(saved.value?.[field.key] ?? ""))
			.map((field) => [field.key, values.value[field.key] === "" ? null : values.value[field.key]]),
	),
);
const dirty = computed(() => Object.keys(changed.value).length > 0);
const shown = (field: Field) =>
	field.key !== "salesOrderApprovalAmount" || values.value.salesOrderApproval === "Above Amount";

const asValues = (row: Preferences) =>
	Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value ?? ""]));

async function save() {
	busy.value = true;
	error.value = null;
	message.value = null;
	try {
		saved.value = await apiRequest<Preferences>("/preferences", {
			auth: true,
			method: "PUT",
			body: changed.value,
		});
		values.value = asValues(saved.value);
		message.value = "Saved.";
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not save. Try again.";
	} finally {
		busy.value = false;
	}
}

onMounted(async () => {
	try {
		saved.value = await apiRequest<Preferences>("/preferences", { auth: true });
		values.value = asValues(saved.value);
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load the preferences.";
	}
});
</script>

<template>
	<FormView
		list-label="Setup"
		list-to="/desk/setup"
		title="Preferences"
		:status="dirty ? { label: 'Not Saved', theme: 'amber' } : undefined"
	>
		<template #actions>
			<Button v-if="dirty" variant="solid" :loading="busy" @click="save">Save</Button>
		</template>
		<div v-if="error || message" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert v-if="error" theme="red" :description="error" />
			<Alert v-if="message" theme="green" :description="message" />
		</div>
		<template v-if="saved">
			<FormSection v-for="section in SECTIONS" :key="section.title" :title="section.title">
				<template v-for="field in section.fields" :key="field.key">
					<MasterField
						v-if="shown(field)"
						v-model="values[field.key]"
						:field="field"
						:disabled="!editable(section.resource)"
					/>
				</template>
			</FormSection>
		</template>
	</FormView>
</template>

<script setup lang="ts">
import { Alert, Button, FormControl } from "frappe-ui";
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import DeskHeader from "../../desk/DeskHeader.vue";
import FormSection from "../../desk/FormSection.vue";
import { ApiError } from "../../api/client";
import { can } from "../../modules/access/access";
import { getMeta, saveForm } from "../../modules/customization/customization";
import { MASTERS } from "../../modules/masters/definitions";
import type { CustomizationMeta } from "../../shared";

// Frappe's Customize Form, for master forms: each standard field's label, mandatory, hidden and default. Saving
// replaces the doctype's property setters. Custom fields are added under Custom Field.
interface Row {
	fieldname: string;
	standard: string;
	label: string;
	reqd: boolean;
	hidden: boolean;
	default: string;
}

const route = useRoute();
const router = useRouter();
const doctypes = MASTERS.filter((master) => master.resource !== "core").map((master) => master.doctype);
const doctype = computed(() => String(route.query.doctype ?? ""));
const meta = ref<CustomizationMeta | null>(null);
const rows = ref<Row[]>([]);
const error = ref<string | null>(null);
const message = ref<string | null>(null);
const busy = ref(false);
const canSave = computed(() => can("core", "write"));

function toRows(next: CustomizationMeta) {
	const fields = MASTERS.find((master) => master.doctype === doctype.value)?.fields ?? [];
	const value = (fieldname: string, property: string) =>
		next.properties.find((row) => row.fieldname === fieldname && row.property === property)?.value;
	rows.value = fields
		.filter((field) => field.type !== "table")
		.map((field) => ({
			fieldname: field.key,
			standard: field.label,
			label: value(field.key, "label") ?? "",
			reqd: value(field.key, "reqd") === "1",
			hidden: value(field.key, "hidden") === "1",
			default: value(field.key, "default") ?? "",
		}));
}

async function load() {
	error.value = null;
	message.value = null;
	meta.value = null;
	rows.value = [];
	if (!doctype.value) return;
	try {
		meta.value = await getMeta(doctype.value);
		toRows(meta.value);
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load the form.";
	}
}

async function save() {
	busy.value = true;
	error.value = null;
	message.value = null;
	try {
		meta.value = await saveForm(doctype.value, {
			fields: rows.value.map((row) => ({
				fieldname: row.fieldname,
				label: row.label || null,
				reqd: row.reqd,
				hidden: row.hidden,
				default: row.default || null,
			})),
		});
		toRows(meta.value);
		message.value = "Saved.";
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not save. Try again.";
	} finally {
		busy.value = false;
	}
}

watch(doctype, load);
onMounted(load);
</script>

<template>
	<DeskHeader>
		<template #title><h1 class="text-lg font-medium text-ink-gray-8">Customize Form</h1></template>
		<template #actions>
			<Button v-if="canSave && doctype" variant="solid" :loading="busy" @click="save">Save</Button>
		</template>
	</DeskHeader>
	<div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
		<div v-if="error || message" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert v-if="error" theme="red" :description="error" />
			<Alert v-if="message" theme="green" :description="message" />
		</div>
		<FormSection>
			<FormControl
				type="select"
				label="Form"
				:model-value="doctype"
				:options="[{ label: '', value: '' }, ...doctypes.map((value) => ({ label: value, value }))]"
				@update:model-value="(value: string) => router.replace({ query: { doctype: value || undefined } })"
			/>
		</FormSection>
		<FormSection v-if="rows.length" title="Fields" wide>
			<table class="w-full text-sm" aria-label="Fields">
				<thead>
					<tr class="border-b border-outline-gray-1 text-start text-ink-gray-5">
						<th class="p-2 text-start">Field</th>
						<th class="p-2 text-start">Label</th>
						<th class="p-2 text-start">Mandatory</th>
						<th class="p-2 text-start">Hidden</th>
						<th class="p-2 text-start">Default</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="row in rows" :key="row.fieldname" class="border-b border-outline-gray-1">
						<td class="p-2 text-ink-gray-7">{{ row.standard }}</td>
						<td class="p-2">
							<FormControl
								v-model="row.label"
								:placeholder="row.standard"
								:aria-label="`${row.standard} label`"
							/>
						</td>
						<td class="p-2">
							<FormControl v-model="row.reqd" type="checkbox" :aria-label="`${row.standard} mandatory`" />
						</td>
						<td class="p-2">
							<FormControl v-model="row.hidden" type="checkbox" :aria-label="`${row.standard} hidden`" />
						</td>
						<td class="p-2">
							<FormControl v-model="row.default" :aria-label="`${row.standard} default`" />
						</td>
					</tr>
				</tbody>
			</table>
		</FormSection>
		<FormSection v-if="meta" title="Custom Fields" wide>
			<p v-if="!meta.fields.length" class="text-base text-ink-gray-5">No custom fields yet.</p>
			<ul v-else class="flex flex-col gap-1 text-base text-ink-gray-7">
				<li v-for="field in meta.fields" :key="field.fieldname">
					{{ field.label }}
					<span class="text-ink-gray-5">({{ field.fieldtype }}, {{ field.fieldname }})</span>
				</li>
			</ul>
			<router-link
				to="/desk/custom-field/new"
				class="mt-2 inline-block text-base text-ink-blue-3 hover:underline"
				>Add a custom field</router-link
			>
		</FormSection>
	</div>
</template>

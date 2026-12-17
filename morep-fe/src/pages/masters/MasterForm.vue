<script setup lang="ts">
import { Alert, Button } from "frappe-ui";
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import AppAuditLog from "../../components/ui/AppAuditLog.vue";
import FormSection from "../../desk/FormSection.vue";
import FormView from "../../desk/FormView.vue";
import { ApiError } from "../../api/client";
import { can } from "../../modules/access/access";
import { blank, masterFor, toBody, withLink, type Field } from "../../modules/masters/definitions";
import { getMeta, isHidden, toFields, withProperties } from "../../modules/customization/customization";
import type { CustomizationMeta } from "../../shared";
import {
	createMaster,
	deleteMaster,
	getMaster,
	updateMaster,
	type MasterRow,
} from "../../modules/masters/masters.api";
import ChildTable from "./ChildTable.vue";
import MasterField from "./MasterField.vue";

// A setup master's form: fields in sections, Save, and Delete. A new row starts from the fields' defaults; the
// API names it, and the page moves to its id. Editing the name fields renames the row; links follow by id. Customize
// Form changes standard fields' labels, mandatory, defaults and visibility; custom fields go after their insert-after
// field (else in a Custom Fields section) and save as the body's `custom`.
const route = useRoute();
const router = useRouter();
const definition = computed(() => masterFor(String(route.meta.doctype))!);
const isNew = computed(() => route.params.id === undefined);
const id = computed(() => String(route.params.id ?? ""));

const saved = ref<MasterRow | null>(null);
// A new form starts filled in right away, so nothing typed before mount is reset by the load.
const values = ref<Record<string, unknown>>(isNew.value ? blank(definition.value.fields) : {});
const error = ref<string | null>(null);
const message = ref<string | null>(null);
const busy = ref(false);
const refresh = ref(0);

const meta = ref<CustomizationMeta | null>(null);
const properties = computed(() => meta.value?.properties ?? []);
const standard = computed(() =>
	definition.value.fields.map((field) => withProperties(field, properties.value)),
);
const customFields = computed(() => toFields(meta.value?.fields ?? []));
// A custom field is drawn in place of a standard one with its key under `custom`.
type Placed = Field & { custom?: boolean };
const fields = computed(() => {
	const out: Placed[] = standard.value.filter(
		(field) => !(field.newOnly && !isNew.value) && !isHidden(field, properties.value),
	);
	for (const field of customFields.value) {
		const after = meta.value?.fields.find((def) => def.fieldname === field.key)?.insertAfter;
		const at = out.findIndex((row) => !row.custom && row.key === after);
		if (at < 0) {
			out.push({ ...field, custom: true, section: "Custom Fields" });
			continue;
		}
		// After its field and the custom fields already placed there.
		let next = at + 1;
		while (out[next]?.custom) next += 1;
		out.splice(next, 0, { ...field, custom: true, section: out[at].section });
	}
	return out;
});
const sections = computed(() => {
	const out: { title?: string; fields: Placed[] }[] = [];
	for (const field of fields.value) {
		const last = out[out.length - 1];
		if (last && last.title === field.section) last.fields.push(field);
		else out.push({ title: field.section, fields: [field] });
	}
	return out;
});
const customValues = () => (values.value.custom ??= {}) as Record<string, unknown>;

const body = (row: Record<string, unknown>) => ({
	...toBody(standard.value, row, isNew.value),
	custom: toBody(customFields.value, (row.custom ?? {}) as Record<string, unknown>, true),
});
const snapshot = (row: Record<string, unknown>) => JSON.stringify(body(row));
const dirty = computed(
	() => isNew.value || (saved.value !== null && snapshot(values.value) !== snapshot(saved.value)),
);
const status = computed(() => {
	if (dirty.value) return { label: "Not Saved", theme: "amber" as const };
	if (saved.value?.disabled === true || saved.value?.enabled === false)
		return { label: "Disabled", theme: "gray" as const };
	return { label: "Enabled", theme: "green" as const };
});
const title = computed(() => {
	if (isNew.value) return `New ${definition.value.doctype}`;
	const field = definition.value.titleField;
	return saved.value ? String((field && saved.value[field]) ?? saved.value.name) : "";
});
const canSave = computed(() => can(definition.value.resource, isNew.value ? "create" : "write"));
const canDelete = computed(() => !isNew.value && can(definition.value.resource, "delete"));

// A saved row as form values: the name field shows the saved name where no column keeps it (an Item's code).
function toValues(row: MasterRow): Record<string, unknown> {
	const out: Record<string, unknown> = { ...blank(standard.value), ...row };
	const custom = { ...blank(customFields.value), ...((row.custom ?? {}) as Record<string, unknown>) };
	for (const field of customFields.value) if (custom[field.key] === null) custom[field.key] = "";
	out.custom = custom;
	const nameField = definition.value.nameField;
	if (nameField && !row[nameField]) out[nameField] = row.name;
	for (const field of definition.value.fields) {
		if (out[field.key] === null) out[field.key] = field.type === "table" ? [] : "";
	}
	return out;
}

async function load() {
	error.value = null;
	message.value = null;
	try {
		meta.value = await getMeta(definition.value.doctype);
	} catch {
		meta.value = null;
	}
	if (isNew.value) {
		saved.value = null;
		// Keeps what was typed while the customizations loaded; fills the rest from the defaults.
		const typed = values.value;
		values.value = {
			...blank(standard.value),
			...typed,
			custom: { ...blank(customFields.value), ...(typed.custom as object) },
		};
		return;
	}
	try {
		saved.value = await getMaster(definition.value.doctype, id.value);
		values.value = toValues(saved.value);
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load.";
	}
}

async function save() {
	busy.value = true;
	error.value = null;
	message.value = null;
	try {
		if (isNew.value) {
			const created = await createMaster(definition.value.doctype, body(values.value));
			await router.push({
				path: `${definition.value.path}/${encodeURIComponent(created.id)}`,
				state: { saved: true },
			});
			return;
		}
		saved.value = await updateMaster(definition.value.doctype, id.value, body(values.value));
		values.value = toValues(saved.value);
		message.value = "Saved.";
		refresh.value += 1;
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not save. Try again.";
	} finally {
		busy.value = false;
	}
}

async function remove() {
	if (!window.confirm(`Permanently delete ${definition.value.doctype} ${title.value}?`)) return;
	busy.value = true;
	error.value = null;
	try {
		await deleteMaster(definition.value.doctype, id.value);
		await router.push(definition.value.path);
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not delete.";
	} finally {
		busy.value = false;
	}
}

// After a create, the page moves to the new row and says it was saved.
async function show() {
	await load();
	if (window.history.state?.saved) message.value = "Saved.";
}

watch(() => route.fullPath, show);
onMounted(show);
</script>

<template>
	<FormView :list-label="definition.label" :list-to="definition.path" :title="title" :status="status">
		<template #actions>
			<component :is="definition.actions" v-if="definition.actions && !isNew" :id="id" />
			<Button v-if="canDelete" variant="subtle" theme="red" :disabled="busy" @click="remove">Delete</Button>
			<Button v-if="canSave && dirty" variant="solid" :loading="busy" @click="save">Save</Button>
		</template>

		<div v-if="error || message" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert v-if="error" theme="red" :description="error" />
			<Alert v-if="message" theme="green" :description="message" />
		</div>

		<template v-if="isNew || saved">
			<FormSection v-for="(section, index) in sections" :key="index" :title="section.title">
				<template v-for="field in section.fields" :key="field.key">
					<div v-if="field.type === 'table'" class="col-span-full">
						<ChildTable
							v-model="values[field.key] as Record<string, unknown>[]"
							:field="field"
							:disabled="!canSave"
						/>
					</div>
					<MasterField
						v-else-if="field.custom"
						v-model="customValues()[field.key]"
						:field="withLink(field, customValues())"
						:disabled="!canSave"
					/>
					<MasterField
						v-else
						v-model="values[field.key]"
						:field="withLink(field, values)"
						:disabled="!canSave || (field.createOnly && !isNew)"
					/>
				</template>
			</FormSection>
			<FormSection v-if="!isNew" wide>
				<AppAuditLog :key="refresh" :doctype="definition.doctype" :doc-name="id" />
			</FormSection>
		</template>
	</FormView>
</template>

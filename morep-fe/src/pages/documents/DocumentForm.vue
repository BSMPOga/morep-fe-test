<script setup lang="ts">
import { documentPayloadSchemas } from "../../shared";
import { Alert, Button } from "frappe-ui";
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import AppAttachments from "../../components/ui/AppAttachments.vue";
import AppAuditLog from "../../components/ui/AppAuditLog.vue";
import PrintPreview from "../../components/ui/PrintPreview.vue";
import FormSection from "../../desk/FormSection.vue";
import FormView from "../../desk/FormView.vue";
import { ApiError } from "../../api/client";
import { can } from "../../modules/access/access";
import {
	amendDocument,
	applyWorkflow,
	cancelDocument,
	getDocument,
	getWorkflow,
	saveDraft,
	submitDocument,
	type DocumentRow,
	type WorkflowInfo,
} from "../../modules/documents/documents.api";
import { doctypeFor, type DoctypeDefinition } from "../../modules/documents/doctypes";
import { getMeta, toFields } from "../../modules/customization/customization";
import { toBody, type Field } from "../../modules/masters/definitions";
import CustomFields from "../customization/CustomFields.vue";
import { statusTheme } from "../../modules/buying/buying";

// One document: its body, the actions the user may take, print, attachments and history. Every doctype uses it.
// Under an active workflow, the workflow decides who edits it and offers its actions in place of Submit and Cancel.
// A standard doctype's custom fields show in their own section and save as the body's `custom`; a custom DocType
// comes with its definition.
const props = defineProps<{ definition?: DoctypeDefinition }>();
const route = useRoute();
const router = useRouter();
const definition = computed(() => props.definition ?? doctypeFor(String(route.meta.doctype))!);
const customFields = ref<Field[]>([]);
const name = computed(() => String(route.params.name));

const doc = ref<DocumentRow | null>(null);
const workflow = ref<WorkflowInfo | null>(null);
const draft = ref<Record<string, unknown>>({});
const error = ref<string | null>(null);
const message = ref<string | null>(null);
const busy = ref(false);
// Bumped after every action, so the history and attachments reload with the new state.
const refresh = ref(0);

const isDraft = computed(() => doc.value?.docstatus === 0);
const dirty = computed(
	() => isDraft.value && JSON.stringify(draft.value) !== JSON.stringify(doc.value?.payload ?? {}),
);
// A doctype with statuses of its own (buying) sends one with the body; the others show the docstatus.
const ownStatus = computed(() => doc.value?.payload?.status as string | undefined);
const state = computed(() => workflow.value?.state ?? null);
const editable = computed(() => isDraft.value && (!state.value || workflow.value?.canEdit === true));
const STYLE_THEMES = {
	Success: "green",
	Warning: "amber",
	Danger: "red",
	Primary: "blue",
	Info: "blue",
} as const;
const status = computed(() => {
	if (!doc.value) return undefined;
	if (dirty.value) return { label: "Not Saved", theme: "amber" as const };
	if (state.value && isDraft.value) {
		const theme = STYLE_THEMES[state.value.style as keyof typeof STYLE_THEMES] ?? ("gray" as const);
		return { label: state.value.name, theme };
	}
	if (ownStatus.value) return { label: ownStatus.value, theme: statusTheme(ownStatus.value) };
	return [
		{ label: "Draft", theme: "gray" as const },
		{ label: "Submitted", theme: "green" as const },
		{ label: "Cancelled", theme: "red" as const },
	][doc.value.docstatus];
});
const actions = computed(() => ({
	save: editable.value && can(definition.value.module, "write"),
	submit:
		isDraft.value &&
		!dirty.value &&
		definition.value.submit !== false &&
		!workflow.value?.submitByWorkflow &&
		can(definition.value.module, "submit"),
	cancel:
		doc.value?.docstatus === 1 && !workflow.value?.cancelByWorkflow && can(definition.value.module, "cancel"),
	amend: doc.value?.docstatus === 2 && can(definition.value.module, "create"),
}));

async function loadWorkflow() {
	try {
		workflow.value = await getWorkflow(definition.value.doctype, name.value);
	} catch {
		workflow.value = null;
	}
}

async function load() {
	try {
		if (!definition.value.fields) {
			const meta = await getMeta(definition.value.doctype);
			customFields.value = toFields(meta.fields);
		}
		doc.value = await getDocument(definition.value.doctype, name.value);
		draft.value = { ...(doc.value.payload ?? {}) };
		await loadWorkflow();
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load the document.";
	}
}

async function run(action: () => Promise<DocumentRow>, success: string) {
	busy.value = true;
	error.value = null;
	message.value = null;
	try {
		const result = await action();
		if (result.name !== name.value) {
			await router.push(`${definition.value.path}/${encodeURIComponent(result.name)}`);
			return;
		}
		// The workflow first, so the form changes once, when the action is done.
		await loadWorkflow();
		doc.value = result;
		draft.value = { ...(result.payload ?? {}) };
		message.value = success;
		refresh.value += 1;
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Something went wrong. Try again.";
	} finally {
		busy.value = false;
	}
}

// Checks the body against the same schema the API uses, so the user sees the problem before a round trip.
function save() {
	const own = definition.value.fields;
	if (own) {
		void run(() => saveDraft(definition.value.doctype, name.value, toBody(own, draft.value, true)), "Saved.");
		return;
	}
	const schema = documentPayloadSchemas[definition.value.doctype as keyof typeof documentPayloadSchemas];
	const parsed = schema.safeParse(draft.value);
	if (!parsed.success) {
		error.value = parsed.error.issues[0]?.message ?? "Check the document";
		return;
	}
	const custom = (draft.value.custom ?? {}) as Record<string, unknown>;
	const body = { ...parsed.data, custom: toBody(customFields.value, custom, true) };
	void run(() => saveDraft(definition.value.doctype, name.value, body), "Saved.");
}

const submit = () => run(() => submitDocument(definition.value.doctype, name.value), "Submitted.");
// A doctype's own action (approve, hold, ...) came back with the document.
function changed(result: DocumentRow) {
	doc.value = result;
	draft.value = { ...(result.payload ?? {}) };
	error.value = null;
	message.value = "Updated.";
	refresh.value += 1;
	void loadWorkflow();
}
const cancel = () => run(() => cancelDocument(definition.value.doctype, name.value), "Cancelled.");
const amend = () => run(() => amendDocument(definition.value.doctype, name.value), "Amended.");
const step = (action: string) =>
	run(() => applyWorkflow(definition.value.doctype, name.value, action), `${action}: done.`);

onMounted(load);
</script>

<template>
	<FormView :list-label="definition.label" :list-to="definition.path" :title="name" :status="status">
		<template #actions>
			<Button v-if="actions.cancel" variant="subtle" theme="red" :disabled="busy" @click="cancel"
				>Cancel</Button
			>
			<Button v-if="actions.amend" variant="subtle" :disabled="busy" @click="amend">Amend</Button>
			<component
				:is="definition.actions"
				v-if="definition.actions && doc"
				:doc="doc"
				:dirty="dirty"
				@changed="changed"
				@error="(text: string) => (error = text)"
			/>
			<Button
				v-for="option in workflow?.actions ?? []"
				:key="option.action"
				variant="subtle"
				:disabled="busy || dirty"
				@click="step(option.action)"
				>{{ option.action }}</Button
			>
			<Button v-if="actions.save && dirty" variant="solid" :loading="busy" @click="save">Save</Button>
			<Button v-else-if="actions.submit" variant="solid" :loading="busy" @click="submit">Submit</Button>
		</template>

		<div v-if="error || message" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert v-if="error" theme="red" :description="error" />
			<Alert v-if="message" theme="green" :description="message" />
		</div>
		<div v-if="state?.message" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert theme="blue" :description="state.message" />
		</div>

		<template v-if="doc">
			<component :is="definition.form" v-if="definition.ownSections" v-model="draft" :disabled="!editable" />
			<FormSection v-else wide>
				<component :is="definition.form" v-model="draft" :disabled="!editable" />
			</FormSection>
			<FormSection v-if="customFields.length" title="Custom Fields" wide>
				<CustomFields
					v-model="draft.custom as Record<string, unknown>"
					:fields="customFields"
					:disabled="!editable"
				/>
			</FormSection>
			<FormSection title="Print" wide>
				<PrintPreview :doctype="definition.doctype" :name="name" />
			</FormSection>
			<FormSection wide>
				<AppAttachments :key="refresh" :doctype="definition.doctype" :doc-name="name" />
			</FormSection>
			<FormSection wide>
				<AppAuditLog :key="refresh" :doctype="definition.doctype" :doc-name="name" />
			</FormSection>
		</template>
	</FormView>
</template>

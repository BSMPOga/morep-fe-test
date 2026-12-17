<script setup lang="ts">
import { Button, Dropdown, FormControl } from "frappe-ui";
import { onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ApiError } from "../../api/client";
import { savedReport, saveReport } from "../../modules/reports/reports.api";
import type { CustomReportSettings, SavedReport } from "../../shared";

// A built-in report's Columns menu and Save As (Frappe's Custom Report). `?report=<id>` applies a saved variant:
// its filters (through `apply`) and its hidden columns.
const props = defineProps<{
	slug: string;
	columns: { key: string; label: string }[];
	filters: Record<string, unknown>;
}>();
const emit = defineEmits<{ apply: [filters: Record<string, unknown>] }>();
const hidden = defineModel<string[]>("hidden", { required: true });
const route = useRoute();
const router = useRouter();
const saved = ref<SavedReport | null>(null);
const naming = ref(false);
const name = ref("");
const error = ref<string | null>(null);

const toggle = (key: string) =>
	(hidden.value = hidden.value.includes(key)
		? hidden.value.filter((k) => k !== key)
		: [...hidden.value, key]);

async function save() {
	error.value = null;
	try {
		saved.value = await saveReport({
			reportName: name.value,
			reportType: "Custom Report",
			referenceReport: props.slug,
			settings: { filters: props.filters, hiddenColumns: hidden.value },
			roleIds: [],
		});
		naming.value = false;
		await router.replace({ query: { report: saved.value.id } });
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not save the report.";
	}
}

async function apply(id: unknown) {
	if (!id || id === saved.value?.id) return;
	try {
		saved.value = await savedReport(String(id));
		const settings = saved.value.settings as CustomReportSettings;
		hidden.value = settings.hiddenColumns;
		emit("apply", settings.filters);
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not open the saved report.";
	}
}

watch(() => route.query.report, apply);
onMounted(() => apply(route.query.report));
</script>

<template>
	<span v-if="saved" class="text-sm text-ink-gray-6">{{ saved.name }}</span>
	<span v-if="error" class="text-sm text-ink-red-4" role="alert">{{ error }}</span>
	<Dropdown
		:options="
			columns.map((column) => ({
				label: `${hidden.includes(column.key) ? '☐' : '☑'} ${column.label}`,
				onClick: () => toggle(column.key),
			}))
		"
	>
		<Button variant="subtle">Columns</Button>
	</Dropdown>
	<template v-if="naming">
		<FormControl v-model="name" placeholder="Report name" aria-label="Report name" @keydown.enter="save" />
		<Button variant="solid" :disabled="!name.trim()" @click="save">Save</Button>
	</template>
	<Button v-else variant="subtle" @click="naming = true">Save As</Button>
</template>

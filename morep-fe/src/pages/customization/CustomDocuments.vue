<script setup lang="ts">
import { Alert } from "frappe-ui";
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import ListView from "../../desk/ListView.vue";
import { ApiError } from "../../api/client";
import { customDefinition, getMeta, listCustomDoctypes } from "../../modules/customization/customization";
import type { DoctypeDefinition } from "../../modules/documents/doctypes";
import type { CustomDocTypeSummary } from "../../shared";
import DocumentForm from "../documents/DocumentForm.vue";
import DocumentList from "../documents/DocumentList.vue";

// The company's custom DocTypes (/desk/custom), and one DocType's list and records (/desk/custom/:slug[/:name])
// on the generic document screens.
const route = useRoute();
const router = useRouter();
const slug = computed(() => (route.params.slug ? String(route.params.slug) : null));
const doctypes = ref<CustomDocTypeSummary[]>([]);
const definition = ref<DoctypeDefinition | null>(null);
const loading = ref(true);
const error = ref<string | null>(null);

async function load() {
	loading.value = true;
	error.value = null;
	try {
		doctypes.value = (await listCustomDoctypes()).filter((row) => !row.isChildTable);
		const found = doctypes.value.find((row) => row.slug === slug.value);
		if (slug.value && !found) error.value = "This custom DocType does not exist.";
		if (definition.value?.doctype !== found?.name) {
			definition.value = found ? customDefinition(await getMeta(found.name)) : null;
		}
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load the custom DocTypes.";
	} finally {
		loading.value = false;
	}
}

watch(slug, load);
onMounted(load);
</script>

<template>
	<template v-if="slug">
		<div v-if="error" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert theme="red" :description="error" />
		</div>
		<DocumentForm
			v-else-if="definition && route.params.name"
			:key="route.fullPath"
			:definition="definition"
		/>
		<DocumentList v-else-if="definition" :key="definition.doctype" :definition="definition" />
	</template>
	<ListView
		v-else
		title="Custom Documents"
		doctype-label="Custom DocType"
		:columns="[
			{ key: 'name', label: 'DocType' },
			{ key: 'module', label: 'Module' },
			{ key: 'isSubmittable', label: 'Is Submittable' },
		]"
		:rows="doctypes"
		row-key="name"
		:filters="[{ key: 'name', label: 'DocType' }]"
		:loading="loading"
		:error="error"
		empty-icon="lucide-file-text"
		empty-description="DocTypes your company made. Add one under Custom DocType."
		@refresh="load()"
		@open="(row) => router.push(`/desk/custom/${row.slug}`)"
	/>
</template>

<script setup lang="ts">
import { Button } from "frappe-ui";
import { computed, ref } from "vue";
import { ApiError } from "../../api/client";
import { can } from "../access/access";
import { documentAction, type DocumentRow } from "../documents/documents.api";

// An asset's own actions: post the depreciation due today, scrap it on a date, or restore a scrapped one.
const props = defineProps<{ doc: DocumentRow; dirty: boolean }>();
const emit = defineEmits<{ changed: [doc: DocumentRow]; error: [message: string] }>();
const busy = ref(false);
const scrapping = ref(false);
const scrapDate = ref(new Date().toISOString().slice(0, 10));

const payload = computed(() => props.doc.payload ?? {});
const status = computed(() => String(payload.value.status ?? ""));
const live = computed(
	() => props.doc.docstatus === 1 && !["Sold", "Scrapped"].includes(status.value) && can("assets", "submit"),
);
const show = computed(() => ({
	depreciate:
		live.value && Boolean(payload.value.calculateDepreciation) && status.value !== "Fully Depreciated",
	scrap: live.value,
	restore: status.value === "Scrapped" && can("assets", "submit"),
}));

async function act(action: string, body?: Record<string, unknown>) {
	busy.value = true;
	try {
		emit("changed", await documentAction(props.doc.doctype, props.doc.name, action, body));
		scrapping.value = false;
	} catch (cause) {
		emit("error", cause instanceof ApiError ? cause.message : "Something went wrong. Try again.");
	} finally {
		busy.value = false;
	}
}
</script>

<template>
	<Button v-if="show.depreciate" variant="subtle" :loading="busy" @click="act('depreciate')"
		>Post Depreciation</Button
	>
	<template v-if="show.scrap">
		<template v-if="scrapping">
			<input
				v-model="scrapDate"
				type="date"
				aria-label="Scrap Date"
				class="h-7 rounded border border-outline-gray-2 bg-surface-base px-2 text-base text-ink-gray-8"
			/>
			<Button variant="subtle" :disabled="busy" @click="scrapping = false">Back</Button>
			<Button variant="solid" theme="red" :loading="busy" @click="act('scrap', { date: scrapDate })"
				>Scrap Asset</Button
			>
		</template>
		<Button v-else variant="subtle" theme="red" :disabled="busy" @click="scrapping = true"
			>Scrap Asset</Button
		>
	</template>
	<Button v-if="show.restore" variant="solid" :loading="busy" @click="act('restore')">Restore Asset</Button>
</template>

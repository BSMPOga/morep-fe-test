<script setup lang="ts">
import { Button, Dropdown } from "frappe-ui";
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { ApiError } from "../../api/client";
import { can } from "../access/access";
import { makeFrom, type DocumentRow } from "../documents/documents.api";
import { masterOptions } from "../masters/masters.api";

// A submitted timesheet's Create Sales Invoice: choose the service item that bills its hours (the customer is the
// project's).
const props = defineProps<{ doc: DocumentRow; dirty: boolean }>();
const emit = defineEmits<{ changed: [doc: DocumentRow]; error: [message: string] }>();
const router = useRouter();
const busy = ref(false);
const services = ref<{ id: string; name: string }[]>([]);

const payload = computed(() => props.doc.payload ?? {});
const show = computed(
	() =>
		props.doc.docstatus === 1 &&
		Number(payload.value.totalBilledAmount ?? 0) < Number(payload.value.totalBillableAmount ?? 0) &&
		can("accounts", "create"),
);

async function bill(itemId: string) {
	busy.value = true;
	try {
		const made = await makeFrom("Sales Invoice", "Timesheet", props.doc.name, { itemId });
		await router.push(`/desk/sales-invoice/${encodeURIComponent(made.name)}`);
	} catch (cause) {
		emit("error", cause instanceof ApiError ? cause.message : "Something went wrong. Try again.");
	} finally {
		busy.value = false;
	}
}

const options = computed(() =>
	services.value.map((item) => ({ label: item.name, onClick: () => bill(item.id) })),
);

onMounted(async () => {
	try {
		services.value = (await masterOptions("Item")).filter(
			(item) => !item.disabled && item.isStockItem === false,
		);
	} catch {
		// A convenience; the API still decides.
	}
});
</script>

<template>
	<Dropdown v-if="show" :options="options">
		<Button variant="solid" :loading="busy">Create Sales Invoice</Button>
	</Dropdown>
</template>

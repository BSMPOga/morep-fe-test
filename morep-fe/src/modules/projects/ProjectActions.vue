<script setup lang="ts">
import { Button } from "frappe-ui";
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { ApiError } from "../../api/client";
import { can } from "../access/access";
import { makeFrom, type DocumentRow } from "../documents/documents.api";
import AppLinkField from "../../components/ui/AppLinkField.vue";
import type { MasterOption } from "../masters/masters.api";

// A submitted timesheet's Create Sales Invoice: choose the service item that bills its hours (the customer is the
// project's).
const props = defineProps<{ doc: DocumentRow; dirty: boolean }>();
const emit = defineEmits<{ changed: [doc: DocumentRow]; error: [message: string] }>();
const router = useRouter();
const busy = ref(false);
const choosing = ref(false);
const itemId = ref("");
// Service items: enabled and not kept in stock.
const service = (item: MasterOption) => !item.disabled && item.isStockItem === false;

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
</script>

<template>
	<template v-if="show">
		<template v-if="choosing">
			<AppLinkField
				v-model="itemId"
				doctype="Item"
				:pick="service"
				aria-label="Service Item"
				placeholder="Service Item"
				class="w-56"
			/>
			<Button variant="subtle" :disabled="busy" @click="choosing = false">Back</Button>
			<Button variant="solid" :loading="busy" :disabled="!itemId" @click="bill(itemId)"
				>Create Sales Invoice</Button
			>
		</template>
		<Button v-else variant="solid" @click="choosing = true">Create Sales Invoice</Button>
	</template>
</template>

<script setup lang="ts">
import { allocate, type OutstandingVoucher } from "../../shared";
import { Button } from "frappe-ui";
import { computed, ref } from "vue";
import { ApiError, apiRequest } from "../../api/client";
import { can } from "../access/access";
import { saveDraft, type DocumentRow } from "../documents/documents.api";

// A saved draft reconciliation's Get Unreconciled Entries: the party's open payments, credit notes and invoices,
// allocated oldest first (as ERPNext's Allocate does) into the allocation table, which is then saved.
const props = defineProps<{ doc: DocumentRow; dirty: boolean }>();
const emit = defineEmits<{ changed: [doc: DocumentRow]; error: [message: string] }>();
const busy = ref(false);

const payload = computed(() => props.doc.payload ?? {});
const show = computed(
	() =>
		props.doc.docstatus === 0 && !props.dirty && Boolean(payload.value.partyId) && can("accounts", "write"),
);

async function fetchAndAllocate() {
	busy.value = true;
	try {
		const query = new URLSearchParams({
			partyType: String(payload.value.partyType),
			partyId: String(payload.value.partyId),
		});
		const open = await apiRequest<OutstandingVoucher[]>(`/accounts/outstanding?${query}`, { auth: true });
		const allocations = allocate(open);
		if (!allocations.length) {
			emit("error", "No unreconciled payments and invoices to match for this party.");
			return;
		}
		const { status: _status, ...body } = payload.value;
		emit("changed", await saveDraft(props.doc.doctype, props.doc.name, { ...body, allocations }));
	} catch (cause) {
		emit("error", cause instanceof ApiError ? cause.message : "Something went wrong. Try again.");
	} finally {
		busy.value = false;
	}
}
</script>

<template>
	<Button v-if="show" variant="subtle" :loading="busy" @click="fetchAndAllocate"
		>Get Unreconciled Entries</Button
	>
</template>

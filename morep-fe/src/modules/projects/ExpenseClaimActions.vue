<script setup lang="ts">
import { Button } from "frappe-ui";
import { computed, ref } from "vue";
import { ApiError } from "../../api/client";
import { can } from "../access/access";
import { documentAction, type DocumentRow } from "../documents/documents.api";
import AppLinkField from "../../components/ui/AppLinkField.vue";
import type { MasterOption } from "../masters/masters.api";

// An approved, unpaid expense claim is paid from a bank or cash account: a Bank Entry for what is left.
const props = defineProps<{ doc: DocumentRow; dirty: boolean }>();
const emit = defineEmits<{ changed: [doc: DocumentRow]; error: [message: string] }>();
const busy = ref(false);
const paying = ref(false);
const paidFromId = ref("");
const postingDate = ref(new Date().toISOString().slice(0, 10));

const show = computed(
	() => props.doc.docstatus === 1 && props.doc.payload?.status === "Unpaid" && can("accounts", "submit"),
);

// Bank and cash ledgers only.
const payable = (option: MasterOption) =>
	!option.isGroup && !option.disabled && ["Bank", "Cash"].includes(String(option.accountType));

async function pay() {
	busy.value = true;
	try {
		emit(
			"changed",
			await documentAction(props.doc.doctype, props.doc.name, "pay", {
				postingDate: postingDate.value,
				paidFromId: paidFromId.value,
			}),
		);
		paying.value = false;
	} catch (cause) {
		emit("error", cause instanceof ApiError ? cause.message : "Something went wrong. Try again.");
	} finally {
		busy.value = false;
	}
}

const inputClass = "h-7 rounded border border-outline-gray-2 bg-surface-base px-2 text-base text-ink-gray-8";
</script>

<template>
	<template v-if="show">
		<template v-if="paying">
			<input v-model="postingDate" type="date" aria-label="Payment Date" :class="inputClass" />
			<AppLinkField
				v-model="paidFromId"
				doctype="Account"
				:pick="payable"
				aria-label="Paid From"
				placeholder="Paid From"
				class="w-56"
			/>
			<Button variant="subtle" :disabled="busy" @click="paying = false">Back</Button>
			<Button variant="solid" :loading="busy" :disabled="!paidFromId" @click="pay">Make Payment</Button>
		</template>
		<Button v-else variant="solid" @click="paying = true">Pay</Button>
	</template>
</template>

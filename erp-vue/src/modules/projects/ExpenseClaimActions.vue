<script setup lang="ts">
import { Button } from "frappe-ui";
import { computed, ref } from "vue";
import { ApiError } from "../../api/client";
import { can } from "../access/access";
import { documentAction, type DocumentRow } from "../documents/documents.api";
import { masterOptions, type MasterOption } from "../masters/masters.api";

// An approved, unpaid expense claim is paid from a bank or cash account: a Bank Entry for what is left.
const props = defineProps<{ doc: DocumentRow; dirty: boolean }>();
const emit = defineEmits<{ changed: [doc: DocumentRow]; error: [message: string] }>();
const busy = ref(false);
const paying = ref(false);
const accounts = ref<MasterOption[]>([]);
const paidFromId = ref("");
const postingDate = ref(new Date().toISOString().slice(0, 10));

const show = computed(
	() => props.doc.docstatus === 1 && props.doc.payload?.status === "Unpaid" && can("accounts", "submit"),
);

async function start() {
	paying.value = true;
	try {
		accounts.value = (await masterOptions("Account")).filter(
			(option) =>
				!option.isGroup && !option.disabled && ["Bank", "Cash"].includes(String(option.accountType)),
		);
	} catch {
		accounts.value = [];
	}
}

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
			<select v-model="paidFromId" aria-label="Paid From" :class="inputClass">
				<option value="" disabled>Paid From</option>
				<option v-for="account in accounts" :key="account.id" :value="account.id">{{ account.name }}</option>
			</select>
			<Button variant="subtle" :disabled="busy" @click="paying = false">Back</Button>
			<Button variant="solid" :loading="busy" :disabled="!paidFromId" @click="pay">Make Payment</Button>
		</template>
		<Button v-else variant="solid" @click="start">Pay</Button>
	</template>
</template>

<script setup lang="ts">
import { Button } from "frappe-ui";
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { ApiError, apiRequest } from "../../api/client";
import { can } from "../access/access";
import { documentAction, makeFrom, type DocumentRow } from "../documents/documents.api";
import { doctypeFor } from "../documents/doctypes";
import { masterOptions, type MasterOption } from "../masters/masters.api";

// A bank transaction's reconciliation: find the vouchers that could match it and match them, unmatch one, or make
// the payment or journal entry it needs (with the party, or the account on the other side).
interface Match {
	paymentDocument: string;
	paymentEntryId: string;
	name: string;
	postingDate: string;
	referenceNo: string | null;
	amount: string;
}

const props = defineProps<{ doc: DocumentRow; dirty: boolean }>();
const emit = defineEmits<{ changed: [doc: DocumentRow]; error: [message: string] }>();
const router = useRouter();
const busy = ref(false);
const matches = ref<Match[] | null>(null);
const mode = ref<"" | "payment" | "journal">("");
const options = ref<MasterOption[]>([]);
const chosen = ref("");

const payload = computed(() => props.doc.payload ?? {});
const deposit = computed(() => Number(payload.value.deposit ?? 0) > 0);
const open = computed(() => props.doc.docstatus === 1 && payload.value.status === "Unreconciled");
const writable = computed(() => can("accounts", "write"));
const matched = computed(() =>
	props.doc.docstatus === 1
		? ((payload.value.payments as { paymentEntryId: string; name?: string }[] | undefined) ?? [])
		: [],
);

async function run(action: () => Promise<void>) {
	busy.value = true;
	try {
		await action();
	} catch (cause) {
		emit("error", cause instanceof ApiError ? cause.message : "Something went wrong. Try again.");
	} finally {
		busy.value = false;
	}
}

const findMatches = () =>
	run(async () => {
		matches.value = await apiRequest<Match[]>(
			`/accounts/bank-transactions/${encodeURIComponent(props.doc.name)}/matches`,
			{ auth: true },
		);
	});

const act = (action: string, body: Record<string, unknown>) =>
	run(async () => {
		emit("changed", await documentAction(props.doc.doctype, props.doc.name, action, body));
		matches.value = null;
	});

const match = (row: Match) =>
	act("reconcile", {
		vouchers: [{ paymentDocument: row.paymentDocument, paymentEntryId: row.paymentEntryId }],
	});

async function start(kind: "payment" | "journal") {
	mode.value = kind;
	chosen.value = "";
	try {
		options.value =
			kind === "payment"
				? await masterOptions(deposit.value ? "Customer" : "Supplier")
				: (await masterOptions("Account")).filter((option) => !option.isGroup && !option.disabled);
	} catch {
		options.value = [];
	}
}

const create = () =>
	run(async () => {
		const target = mode.value === "payment" ? "Payment Entry" : "Journal Entry";
		const body =
			mode.value === "payment"
				? { [deposit.value ? "customerId" : "supplierId"]: chosen.value }
				: { accountId: chosen.value };
		const made = await makeFrom(target, props.doc.doctype, props.doc.name, body);
		await router.push(`${doctypeFor(target)!.path}/${encodeURIComponent(made.name)}`);
	});

const inputClass = "h-7 rounded border border-outline-gray-2 bg-surface-base px-2 text-base text-ink-gray-8";
</script>

<template>
	<template v-if="open && writable">
		<template v-if="mode">
			<select
				v-model="chosen"
				:aria-label="mode === 'payment' ? 'Party' : 'Contra Account'"
				:class="inputClass"
			>
				<option value="" disabled>
					{{ mode === "payment" ? (deposit ? "Customer" : "Supplier") : "Account" }}
				</option>
				<option v-for="option in options" :key="option.id" :value="option.id">{{ option.name }}</option>
			</select>
			<Button variant="subtle" :disabled="busy" @click="mode = ''">Back</Button>
			<Button variant="solid" :loading="busy" :disabled="!chosen" @click="create"
				>Create {{ mode === "payment" ? "Payment Entry" : "Journal Entry" }}</Button
			>
		</template>
		<template v-else>
			<Button variant="solid" :loading="busy" @click="findMatches">Find Matches</Button>
			<Button variant="subtle" :disabled="busy" @click="start('payment')">Create Payment Entry</Button>
			<Button variant="subtle" :disabled="busy" @click="start('journal')">Create Journal Entry</Button>
		</template>
	</template>
	<template v-if="matches">
		<span v-if="!matches.length" class="text-base text-ink-gray-6">No vouchers to match</span>
		<Button
			v-for="row in matches"
			:key="row.paymentEntryId"
			variant="subtle"
			:disabled="busy"
			@click="match(row)"
			>Match {{ row.name }} ({{ row.amount }})</Button
		>
	</template>
	<template v-if="writable">
		<Button
			v-for="row in matched"
			:key="row.paymentEntryId"
			variant="subtle"
			theme="red"
			:disabled="busy"
			@click="act('unreconcile', { paymentEntryId: row.paymentEntryId })"
			>Unmatch {{ row.name }}</Button
		>
	</template>
</template>

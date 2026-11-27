<script setup lang="ts">
import { Button } from "frappe-ui";
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { ApiError, apiRequest } from "../../api/client";
import DeskHeader from "../../desk/DeskHeader.vue";
import { can } from "../../modules/access/access";
import { masterOptions, type MasterOption } from "../../modules/masters/masters.api";

// Two banking tools: Bank Statement Import (a CSV statement becomes bank transactions) and Bank Clearance (the
// vouchers through a bank account, with clearance dates set by hand).
interface Voucher {
	paymentDocument: string;
	paymentEntryId: string;
	name: string;
	postingDate: string;
	referenceNo: string | null;
	debit: string;
	credit: string;
	clearanceDate: string | null;
}

const route = useRoute();
const tool = computed(() => String(route.meta.tool));
const accounts = ref<MasterOption[]>([]);
const bankAccountId = ref("");
const csv = ref("");
const fromDate = ref(new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
const toDate = ref(new Date().toISOString().slice(0, 10));
const vouchers = ref<Voucher[]>([]);
const dates = ref<Record<string, string>>({});
const busy = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);

async function run(action: () => Promise<void>) {
	busy.value = true;
	error.value = null;
	notice.value = null;
	try {
		await action();
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Something went wrong. Try again.";
	} finally {
		busy.value = false;
	}
}

async function readFile(event: Event) {
	const file = (event.target as HTMLInputElement).files?.[0];
	if (file) csv.value = await file.text();
}

const importStatement = () =>
	run(async () => {
		const result = await apiRequest<{ imported: string[]; skipped: number }>(
			"/accounts/bank-statement-import",
			{
				auth: true,
				body: { bankAccountId: bankAccountId.value, csv: csv.value },
			},
		);
		notice.value = `Imported ${result.imported.length} transaction(s); skipped ${result.skipped} already imported.`;
	});

const load = () =>
	run(async () => {
		const query = new URLSearchParams({
			bankAccountId: bankAccountId.value,
			fromDate: fromDate.value,
			toDate: toDate.value,
		});
		vouchers.value = await apiRequest<Voucher[]>(`/accounts/bank-clearance?${query}`, { auth: true });
		dates.value = Object.fromEntries(
			vouchers.value.map((row) => [row.paymentEntryId, row.clearanceDate ?? ""]),
		);
	});

const save = () =>
	run(async () => {
		const entries = vouchers.value
			.filter((row) => (dates.value[row.paymentEntryId] ?? "") !== (row.clearanceDate ?? ""))
			.map((row) => ({
				paymentDocument: row.paymentDocument,
				paymentEntryId: row.paymentEntryId,
				clearanceDate: dates.value[row.paymentEntryId] || null,
			}));
		if (!entries.length) {
			notice.value = "Nothing changed.";
			return;
		}
		await apiRequest("/accounts/bank-clearance", { auth: true, body: { entries } });
		await load();
		notice.value = "Clearance dates updated.";
	});

watch(tool, () => {
	vouchers.value = [];
	notice.value = null;
});
onMounted(async () => {
	try {
		accounts.value = (await masterOptions("Bank Account")).filter((option) => !option.disabled);
		bankAccountId.value = accounts.value[0]?.id ?? "";
	} catch {
		accounts.value = [];
	}
});

const inputClass = "h-7 rounded border border-outline-gray-2 bg-surface-base px-2 text-base text-ink-gray-8";
</script>

<template>
	<DeskHeader :title="tool === 'import' ? 'Bank Statement Import' : 'Bank Clearance'" />
	<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
		<div class="flex flex-wrap items-end gap-3">
			<label class="flex flex-col gap-1 text-sm text-ink-gray-6"
				>Bank Account
				<select v-model="bankAccountId" aria-label="Bank Account" :class="inputClass">
					<option v-for="account in accounts" :key="account.id" :value="account.id">
						{{ account.name }}
					</option>
				</select>
			</label>
			<template v-if="tool === 'clearance'">
				<label class="flex flex-col gap-1 text-sm text-ink-gray-6"
					>From Date <input v-model="fromDate" type="date" aria-label="From Date" :class="inputClass"
				/></label>
				<label class="flex flex-col gap-1 text-sm text-ink-gray-6"
					>To Date <input v-model="toDate" type="date" aria-label="To Date" :class="inputClass"
				/></label>
				<Button variant="subtle" :loading="busy" :disabled="!bankAccountId" @click="load"
					>Get Payment Entries</Button
				>
			</template>
		</div>

		<template v-if="tool === 'import'">
			<p class="text-sm text-ink-gray-6">
				Columns: Date (YYYY-MM-DD), Description, Deposit, Withdrawal, Reference Number, Transaction ID.
			</p>
			<input type="file" accept=".csv,text/csv" aria-label="Statement file" @change="readFile" />
			<textarea
				v-model="csv"
				aria-label="Statement"
				rows="10"
				class="rounded border border-outline-gray-2 bg-surface-base p-2 font-mono text-sm text-ink-gray-8"
			/>
			<div>
				<Button
					variant="solid"
					:loading="busy"
					:disabled="!bankAccountId || !csv || !can('accounts', 'submit')"
					@click="importStatement"
					>Import</Button
				>
			</div>
		</template>

		<template v-else-if="vouchers.length">
			<table class="w-full text-base" aria-label="Payment Entries">
				<thead>
					<tr class="text-left text-sm text-ink-gray-6">
						<th class="py-1">Posting Date</th>
						<th>Payment Document</th>
						<th>Payment Entry</th>
						<th>Reference No</th>
						<th class="text-end">Debit</th>
						<th class="text-end">Credit</th>
						<th>Clearance Date</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="row in vouchers" :key="row.paymentEntryId" class="border-t border-outline-gray-1">
						<td class="py-1">{{ row.postingDate }}</td>
						<td>{{ row.paymentDocument }}</td>
						<td>{{ row.name }}</td>
						<td>{{ row.referenceNo }}</td>
						<td class="text-end tabular-nums">{{ row.debit }}</td>
						<td class="text-end tabular-nums">{{ row.credit }}</td>
						<td>
							<input
								v-model="dates[row.paymentEntryId]"
								type="date"
								:aria-label="`Clearance Date of ${row.name}`"
								:class="inputClass"
							/>
						</td>
					</tr>
				</tbody>
			</table>
			<div>
				<Button variant="solid" :loading="busy" :disabled="!can('accounts', 'write')" @click="save"
					>Update Clearance Date</Button
				>
			</div>
		</template>
		<p v-if="notice" role="status" class="text-base text-ink-gray-7">{{ notice }}</p>
		<p v-if="error" role="alert" class="text-base text-ink-red-4">{{ error }}</p>
	</div>
</template>

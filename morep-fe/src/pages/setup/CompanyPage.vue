<script setup lang="ts">
import { Alert, Button } from "frappe-ui";
import { computed, onMounted, ref } from "vue";
import FormSection from "../../desk/FormSection.vue";
import FormView from "../../desk/FormView.vue";
import { ApiError } from "../../api/client";
import { can } from "../../modules/access/access";
import { getCompany, updateCompany, type Company } from "../../modules/company/company.api";
import { currencyCodes, toBody, type Field } from "../../modules/masters/definitions";
import type { MasterOption } from "../../modules/masters/masters.api";
import MasterField from "../masters/MasterField.vue";

// The company's profile and its default accounts, as on ERPNext's Company form. Name, abbreviation and country are
// fixed after registration.
const ledger = (option: MasterOption) => !option.isGroup && !option.disabled;
const ofType = (type: string) => (option: MasterOption) => ledger(option) && option.accountType === type;
const ofRoot = (root: string) => (option: MasterOption) => ledger(option) && option.rootType === root;
const account = (key: string, label: string, pick = ledger): Field => ({
	key,
	label,
	type: "link",
	link: "Account",
	pick,
	section: "Accounts Settings",
});

const FIELDS: Field[] = [
	{ key: "name", label: "Company", type: "data", readOnly: true },
	{ key: "abbr", label: "Abbr", type: "data", readOnly: true },
	{ key: "country", label: "Country", type: "data", readOnly: true },
	{ key: "currency", label: "Default Currency", type: "select", options: currencyCodes, required: true },
	{ key: "taxId", label: "Tax ID", type: "data", section: "Company Info" },
	{ key: "phone", label: "Phone No", type: "data", section: "Company Info" },
	{ key: "email", label: "Email", type: "data", section: "Company Info" },
	{ key: "website", label: "Website", type: "data", section: "Company Info" },
	account("defaultBankAccountId", "Default Bank Account", ofType("Bank")),
	account("defaultCashAccountId", "Default Cash Account", ofType("Cash")),
	account("defaultReceivableAccountId", "Default Receivable Account", ofType("Receivable")),
	account("defaultPayableAccountId", "Default Payable Account", ofType("Payable")),
	account("defaultIncomeAccountId", "Default Income Account", ofRoot("Income")),
	account("defaultExpenseAccountId", "Default Cost of Goods Sold Account", ofRoot("Expense")),
	account("roundOffAccountId", "Round Off Account", ofRoot("Expense")),
	account("writeOffAccountId", "Write Off Account", ofRoot("Expense")),
	account("exchangeGainLossAccountId", "Exchange Gain / Loss Account", ofRoot("Expense")),
	account("defaultInventoryAccountId", "Default Inventory Account", ofType("Stock")),
	account("stockAdjustmentAccountId", "Stock Adjustment Account", ofType("Stock Adjustment")),
	account(
		"stockReceivedButNotBilledId",
		"Stock Received But Not Billed",
		ofType("Stock Received But Not Billed"),
	),
	{
		...account(
			"accumulatedDepreciationAccountId",
			"Accumulated Depreciation Account",
			ofType("Accumulated Depreciation"),
		),
		section: "Fixed Asset Defaults",
	},
	{
		...account("depreciationExpenseAccountId", "Depreciation Expense Account", ofType("Depreciation")),
		section: "Fixed Asset Defaults",
	},
	{
		...account("disposalAccountId", "Gain/Loss Account on Asset Disposal", ofRoot("Expense")),
		section: "Fixed Asset Defaults",
	},
	{
		...account(
			"capitalWorkInProgressAccountId",
			"Capital Work In Progress Account",
			ofType("Capital Work in Progress"),
		),
		section: "Fixed Asset Defaults",
	},
	account("defaultOperatingCostAccountId", "Default Operating Cost Account", ofRoot("Expense")),
	{
		...account(
			"assetReceivedButNotBilledId",
			"Asset Received But Not Billed",
			ofType("Asset Received But Not Billed"),
		),
		section: "Fixed Asset Defaults",
	},
	...(["costCenterId", "roundOffCostCenterId", "depreciationCostCenterId"] as const).map((key): Field => ({
		key,
		label: {
			costCenterId: "Default Cost Center",
			roundOffCostCenterId: "Round Off Cost Center",
			depreciationCostCenterId: "Asset Depreciation Cost Center",
		}[key],
		type: "link",
		link: "Cost Center",
		pick: ledger,
		section: "Cost Centers",
	})),
];

const company = ref<Company | null>(null);
const values = ref<Record<string, unknown>>({});
const error = ref<string | null>(null);
const message = ref<string | null>(null);
const busy = ref(false);

const editable = computed(() => can("setup", "write"));
const body = (row: Record<string, unknown>) => JSON.stringify(toBody(FIELDS, row, true));
const dirty = computed(() => company.value !== null && body(values.value) !== body(company.value));
const sections = computed(() => {
	const out: { title?: string; fields: Field[] }[] = [];
	for (const field of FIELDS) {
		const last = out[out.length - 1];
		if (last && last.title === field.section) last.fields.push(field);
		else out.push({ title: field.section, fields: [field] });
	}
	return out;
});

const asValues = (row: Company) =>
	Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value ?? ""]));

async function save() {
	busy.value = true;
	error.value = null;
	message.value = null;
	try {
		company.value = await updateCompany(toBody(FIELDS, values.value, true));
		values.value = asValues(company.value);
		message.value = "Saved.";
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not save. Try again.";
	} finally {
		busy.value = false;
	}
}

onMounted(async () => {
	try {
		company.value = await getCompany();
		values.value = asValues(company.value);
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load your company.";
	}
});
</script>

<template>
	<FormView
		list-label="Company"
		list-to="/desk/company"
		:title="company?.name ?? 'Company'"
		:status="dirty ? { label: 'Not Saved', theme: 'amber' } : undefined"
	>
		<template #actions>
			<Button v-if="editable && dirty" variant="solid" :loading="busy" @click="save">Save</Button>
		</template>
		<div v-if="error || message" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert v-if="error" theme="red" :description="error" />
			<Alert v-if="message" theme="green" :description="message" />
		</div>
		<template v-if="company">
			<FormSection v-for="(section, index) in sections" :key="index" :title="section.title">
				<MasterField
					v-for="field in section.fields"
					:key="field.key"
					v-model="values[field.key]"
					:field="field"
					:disabled="!editable"
				/>
			</FormSection>
		</template>
	</FormView>
</template>

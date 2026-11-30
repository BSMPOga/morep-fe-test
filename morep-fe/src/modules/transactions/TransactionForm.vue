<script setup lang="ts">
import { computed, onMounted, watch } from "vue";
import { useRoute } from "vue-router";
import FormSection from "../../desk/FormSection.vue";
import ChildTable from "../../pages/masters/ChildTable.vue";
import MasterField from "../../pages/masters/MasterField.vue";
import { withLink, type Field } from "../masters/definitions";
import { itemDetails } from "../documents/documents.api";
import { liveTotals } from "../buying/buying";
import { TRANSACTION_FORMS } from "./forms";

// The body of a buying or selling document: header fields in sections, the items and taxes tables (and an RFQ's
// suppliers), and totals that follow every edit.
const props = defineProps<{ disabled?: boolean }>();
const model = defineModel<Record<string, unknown>>({ default: () => ({}) });
const route = useRoute();
const form = computed(() => TRANSACTION_FORMS[String(route.meta.doctype)]);

type Line = Record<string, unknown>;
const rows = (key: string) => (model.value[key] as Line[] | undefined) ?? [];
const update = (patch: Record<string, unknown>) => (model.value = { ...model.value, ...patch });

const sections = computed(() => {
	const out: { title?: string; fields: Field[] }[] = [];
	for (const field of form.value.header) {
		const last = out[out.length - 1];
		if (last && last.title === field.section) last.fields.push(field);
		else out.push({ title: field.section, fields: [field] });
	}
	return out;
});

const totals = computed(() => (form.value.priced ? liveTotals(model.value) : null));
const money = (value: { toFixed(places: number): string } | undefined) => value?.toFixed(2) ?? "";
// A read-only cell: the live amount of a priced item row, else the row's saved value.
const display = (table: string, index: number, key: string) =>
	table === "items" && key === "amount" && totals.value
		? money(totals.value.items[index]?.amount)
		: rows(table)[index]?.[key];

// A picked item fills its UOM, price list rate and default warehouse, where the row has none yet.
let previousItems: unknown[] = [];
watch(
	() => rows("items").map((line) => line.itemId),
	async (itemIds) => {
		const changed = itemIds
			.map((id, index) => ({ id, index }))
			.filter(({ id, index }) => id && id !== previousItems[index]);
		previousItems = itemIds;
		// Only the columns the items table has are filled, and only where they are empty.
		const columns = new Set(
			form.value.tables.find((table) => table.key === "items")?.columns.map((column) => column.key),
		);
		for (const { id, index } of changed) {
			try {
				const priceListId = form.value.priceListField ? model.value[form.value.priceListField] : null;
				const details = await itemDetails(String(id), null, (priceListId as string | null) ?? null);
				const line = rows("items")[index];
				if (!line) continue;
				const fill: Record<string, unknown> = {};
				if (columns.has("uomId") && !line.uomId) fill.uomId = details.uomId;
				if (columns.has("rate") && !line.rate && details.priceListRate) fill.rate = details.priceListRate;
				const warehouse = model.value.setWarehouseId || (details.isStockItem ? details.warehouseId : null);
				if (columns.has("warehouseId") && !line.warehouseId && warehouse) fill.warehouseId = warehouse;
				if (!Object.keys(fill).length) continue;
				update({ items: rows("items").map((row, i) => (i === index ? { ...row, ...fill } : row)) });
			} catch {
				// Details are a convenience; the API still checks the row on save.
			}
		}
	},
);

// Choosing another tax template clears the taxes, which the template fills again when the document is saved.
watch(
	() => model.value.taxesAndChargesTemplateId,
	(next, previous) => {
		if (previous !== undefined && next !== previous && !props.disabled) update({ taxes: [] });
	},
);

onMounted(() => {
	previousItems = rows("items").map((line) => line.itemId);
	if (Object.keys(model.value).length === 0 && !props.disabled) model.value = form.value.defaults();
});
</script>

<template>
	<div class="flex flex-col">
		<FormSection v-for="(section, index) in sections" :key="index" :title="section.title">
			<MasterField
				v-for="field in section.fields"
				:key="field.key"
				v-model="model[field.key]"
				:field="withLink(field, model)"
				:disabled="disabled || field.readOnly"
			/>
		</FormSection>
		<FormSection v-for="table in form.tables" :key="table.key" wide>
			<ChildTable
				:model-value="rows(table.key)"
				:field="{ key: table.key, label: table.label, type: 'table', columns: table.columns }"
				:disabled="disabled || table.readOnly"
				:display="(index: number, key: string) => display(table.key, index, key)"
				@update:model-value="(value) => update({ [table.key]: value })"
			/>
			<p
				v-if="table.key === 'taxes' && model.taxesAndChargesTemplateId && rows('taxes').length === 0"
				class="text-sm text-ink-gray-5"
			>
				The template's taxes are added when you save.
			</p>
		</FormSection>
		<FormSection v-if="totals" title="Totals">
			<dl class="col-span-full grid grid-cols-2 gap-x-6 gap-y-2 text-base sm:max-w-md" aria-label="Totals">
				<dt class="text-ink-gray-5">Net Total</dt>
				<dd class="text-end tabular-nums">{{ money(totals.netTotal) }}</dd>
				<dt class="text-ink-gray-5">Taxes and Charges Added</dt>
				<dd class="text-end tabular-nums">{{ money(totals.taxesAndChargesAdded) }}</dd>
				<dt class="text-ink-gray-5">Taxes and Charges Deducted</dt>
				<dd class="text-end tabular-nums">{{ money(totals.taxesAndChargesDeducted) }}</dd>
				<dt class="font-medium text-ink-gray-8">Grand Total</dt>
				<dd class="text-end font-medium tabular-nums" data-testid="grand-total">
					{{ money(totals.grandTotal) }}
				</dd>
				<template v-if="!model.disableRoundedTotal">
					<dt class="text-ink-gray-5">Rounding Adjustment</dt>
					<dd class="text-end tabular-nums">{{ money(totals.roundingAdjustment) }}</dd>
					<dt class="text-ink-gray-5">Rounded Total</dt>
					<dd class="text-end tabular-nums">{{ money(totals.roundedTotal) }}</dd>
				</template>
				<template v-if="model.outstandingAmount !== undefined">
					<dt class="text-ink-gray-5">Outstanding Amount</dt>
					<dd class="text-end tabular-nums">{{ model.outstandingAmount }}</dd>
				</template>
			</dl>
		</FormSection>
	</div>
</template>

<script setup lang="ts" generic="Row extends Record<string, unknown>">
import { Button, Checkbox, FormControl } from "frappe-ui";
import { computed, reactive, ref } from "vue";
import DeskHeader from "./DeskHeader.vue";
import EmptyState from "./EmptyState.vue";
import { timeAgo } from "./timeAgo";

// The desk list: a filter bar, a sortable list with a bold title column, row meta, page sizes and Load More.
// Filtering, sorting and paging run on the rows given. The page passes everything it loaded.
// ponytail: client-side paging. Move filters and paging to the API when a list grows past a few thousand rows.
export interface Column {
	key: string;
	label: string;
}
export interface Filter {
	key: string;
	label: string;
	options?: { label: string; value: string }[];
}

const props = defineProps<{
	title: string;
	doctypeLabel: string;
	columns: Column[];
	rows: Row[];
	rowKey: string;
	filters?: Filter[];
	loading?: boolean;
	error?: string | null;
	canCreate?: boolean;
	emptyIcon: string;
	emptyDescription: string;
}>();

const emit = defineEmits<{ create: []; refresh: []; open: [row: Row] }>();

const PAGE_SIZES = [20, 100, 500, 2500];
const values = reactive<Record<string, string>>({});
const newestFirst = ref(true);
const pageSize = ref(20);
const shown = ref(20);
const selected = ref<Set<unknown>>(new Set());

const activeFilters = computed(() => Object.values(values).filter((value) => value?.trim()).length);
const filtered = computed(() => {
	const list = props.rows.filter((row) =>
		(props.filters ?? []).every((filter) => {
			const wanted = values[filter.key]?.trim().toLowerCase();
			if (!wanted) return true;
			const actual = String(row[filter.key] ?? "").toLowerCase();
			return filter.options ? actual === wanted : actual.includes(wanted);
		}),
	);
	const created = (row: Row) => new Date(String(row.createdAt ?? 0)).getTime();
	return [...list].sort((a, b) => (newestFirst.value ? created(b) - created(a) : created(a) - created(b)));
});
const visible = computed(() => filtered.value.slice(0, shown.value));
const allSelected = computed(
	() => visible.value.length > 0 && visible.value.every((row) => selected.value.has(row[props.rowKey])),
);

function clearFilters() {
	for (const key of Object.keys(values)) values[key] = "";
}

function setPageSize(size: number) {
	pageSize.value = size;
	shown.value = size;
}

function toggle(row: Row, on: boolean) {
	const next = new Set(selected.value);
	if (on) next.add(row[props.rowKey]);
	else next.delete(row[props.rowKey]);
	selected.value = next;
}

function toggleAll(on: boolean) {
	selected.value = on ? new Set(visible.value.map((row) => row[props.rowKey])) : new Set();
}

const gridColumns = computed(() => `2rem repeat(${props.columns.length}, minmax(0, 1fr)) 5rem`);
</script>

<template>
	<DeskHeader :title="title">
		<template #actions>
			<slot name="toolbar" />
			<Button variant="subtle" aria-label="Refresh" @click="emit('refresh')">
				<template #icon><span class="lucide-refresh-cw size-4" aria-hidden="true" /></template>
			</Button>
			<Button v-if="canCreate" variant="solid" @click="emit('create')">
				<template #prefix><span class="lucide-plus size-4" aria-hidden="true" /></template>
				Add {{ doctypeLabel }}
			</Button>
		</template>
	</DeskHeader>

	<div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-3">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<div v-for="filter in filters ?? []" :key="filter.key" class="w-48">
					<FormControl
						v-if="filter.options"
						v-model="values[filter.key]"
						type="select"
						:placeholder="filter.label"
						:aria-label="filter.label"
						:options="filter.options"
					/>
					<FormControl
						v-else
						v-model="values[filter.key]"
						type="text"
						:placeholder="filter.label"
						:aria-label="filter.label"
					/>
				</div>
			</div>
			<div class="flex items-center gap-2">
				<Button variant="subtle" :aria-label="`Filters ${activeFilters}`">
					<template #prefix><span class="lucide-filter size-4" aria-hidden="true" /></template>
					{{ activeFilters ? `Filters ${activeFilters}` : "Filter" }}
				</Button>
				<Button v-if="activeFilters" variant="ghost" aria-label="Clear filters" @click="clearFilters">
					<template #icon><span class="lucide-x size-4" aria-hidden="true" /></template>
				</Button>
				<Button
					variant="subtle"
					:aria-label="newestFirst ? 'Newest first' : 'Oldest first'"
					@click="newestFirst = !newestFirst"
				>
					<template #prefix>
						<span
							:class="newestFirst ? 'lucide-arrow-down-wide-narrow' : 'lucide-arrow-up-narrow-wide'"
							class="size-4"
							aria-hidden="true"
						/>
					</template>
					Created On
				</Button>
			</div>
		</div>

		<p v-if="error" role="alert" class="text-base text-ink-red-4">{{ error }}</p>

		<EmptyState
			v-if="!loading && !error && filtered.length === 0"
			:icon="emptyIcon"
			:title="activeFilters ? `No ${doctypeLabel} matches the filters` : `No ${doctypeLabel} created`"
			:description="emptyDescription"
			:create-label="canCreate && !activeFilters ? 'Create' : undefined"
			@create="emit('create')"
		/>

		<div v-else-if="filtered.length > 0" class="flex flex-col" role="table" :aria-label="title">
			<div
				role="row"
				class="grid items-center gap-3 rounded-4 bg-surface-gray-2 px-3 py-2 text-base text-ink-gray-5"
				:style="{ gridTemplateColumns: gridColumns }"
			>
				<Checkbox
					:model-value="allSelected"
					aria-label="Select all"
					@update:model-value="(on: boolean | 0 | 1 | undefined) => toggleAll(Boolean(on))"
				/>
				<span v-for="column in columns" :key="column.key" role="columnheader" class="truncate">{{
					column.label
				}}</span>
				<span class="text-end text-sm">{{ visible.length }} of {{ filtered.length }}</span>
			</div>
			<div
				v-for="row in visible"
				:key="String(row[rowKey])"
				role="row"
				class="grid cursor-pointer items-center gap-3 border-b border-outline-gray-1 px-3 py-2.5 text-base hover:bg-surface-gray-1"
				:style="{ gridTemplateColumns: gridColumns }"
				@click="emit('open', row)"
			>
				<Checkbox
					:model-value="selected.has(row[rowKey])"
					:aria-label="`Select ${String(row[columns[0].key])}`"
					@click.stop
					@update:model-value="(on: boolean | 0 | 1 | undefined) => toggle(row, Boolean(on))"
				/>
				<span
					v-for="(column, index) in columns"
					:key="column.key"
					role="cell"
					class="truncate"
					:class="index === 0 ? 'font-semibold text-ink-gray-8' : 'text-ink-gray-7'"
				>
					<slot :name="`cell-${column.key}`" :row="row">{{ row[column.key] }}</slot>
				</span>
				<span class="text-end text-sm text-ink-gray-5">{{
					row.createdAt ? timeAgo(String(row.createdAt)) : ""
				}}</span>
			</div>
		</div>

		<p v-if="loading" class="py-6 text-center text-base text-ink-gray-5">Loading…</p>

		<div
			v-if="filtered.length > 0"
			class="mt-auto flex items-center justify-between border-t border-outline-gray-1 pt-3"
		>
			<div class="inline-flex rounded-4 bg-surface-gray-2 p-0.5" role="group" aria-label="Page size">
				<button
					v-for="size in PAGE_SIZES"
					:key="size"
					type="button"
					class="rounded-3 px-2.5 py-1 text-base"
					:class="pageSize === size ? 'bg-surface-base text-ink-gray-8 shadow-sm' : 'text-ink-gray-5'"
					:aria-pressed="pageSize === size"
					@click="setPageSize(size)"
				>
					{{ size }}
				</button>
			</div>
			<Button v-if="shown < filtered.length" variant="subtle" @click="shown += pageSize">Load More</Button>
		</div>
	</div>
</template>

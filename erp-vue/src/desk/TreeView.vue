<script setup lang="ts">
import { computed, onMounted, ref } from "vue";

// The desk's tree view (Chart of Accounts, Cost Centers, Warehouses, Item Groups): groups expand and collapse,
// and a click opens the row. Each level is read from the server when its group opens, a page at a time, sorted by
// name; roots start open.
export interface TreeRow {
	id: string;
	name: string;
	isGroup?: boolean;
	accountType?: string | null;
}
interface Level {
	rows: TreeRow[];
	total: number;
	loading: boolean;
	failed: boolean;
}

const props = defineProps<{
	// `parent` is "root" or a group's id; `offset` how many of its rows are already shown.
	load: (parent: string, offset: number) => Promise<{ rows: TreeRow[]; total: number }>;
	label: string;
}>();
const emit = defineEmits<{ open: [id: string] }>();

const levels = ref<Record<string, Level>>({});
const opened = ref<Set<string>>(new Set());

async function read(parent: string, more = false) {
	levels.value[parent] ??= { rows: [], total: 0, loading: false, failed: false };
	// Read back through the ref, so changes to the level re-render.
	const level = levels.value[parent];
	if (level.loading) return;
	level.loading = true;
	level.failed = false;
	try {
		const page = await props.load(parent, more ? level.rows.length : 0);
		level.rows = more ? [...level.rows, ...page.rows] : page.rows;
		level.total = page.total;
	} catch {
		level.failed = true;
	} finally {
		level.loading = false;
	}
}

function toggle(row: TreeRow) {
	const next = new Set(opened.value);
	if (next.has(row.id)) next.delete(row.id);
	else {
		next.add(row.id);
		if (!levels.value[row.id]) void read(row.id);
	}
	opened.value = next;
}

onMounted(async () => {
	await read("root");
	for (const row of levels.value.root?.rows ?? []) if (row.isGroup) toggle(row);
});

type Item =
	| { kind: "row"; key: string; row: TreeRow; depth: number }
	| { kind: "more" | "loading" | "failed"; key: string; parent: string; depth: number };

// Flattened for rendering, so the template needs no recursion.
const visible = computed(() => {
	const out: Item[] = [];
	const walk = (parent: string, depth: number) => {
		const level = levels.value[parent];
		if (!level) return;
		for (const row of level.rows) {
			out.push({ kind: "row", key: row.id, row, depth });
			if (row.isGroup && opened.value.has(row.id)) walk(row.id, depth + 1);
		}
		const kind = level.loading
			? "loading"
			: level.failed
				? "failed"
				: level.rows.length < level.total
					? "more"
					: null;
		if (kind) out.push({ kind, key: `${kind}-${parent}`, parent, depth });
	};
	walk("root", 0);
	return out;
});

const indent = (depth: number) => ({ paddingLeft: `${depth * 1.25 + 0.5}rem` });
</script>

<template>
	<ul role="tree" :aria-label="label" class="flex flex-col py-1">
		<template v-for="item in visible" :key="item.key">
			<li
				v-if="item.kind === 'row'"
				role="treeitem"
				:aria-expanded="item.row.isGroup ? opened.has(item.row.id) : undefined"
				class="flex items-center gap-1.5 rounded-4 py-1.5 pr-2 text-base hover:bg-surface-gray-1"
				:style="indent(item.depth)"
			>
				<button
					v-if="item.row.isGroup"
					type="button"
					class="flex size-5 items-center justify-center rounded-3 text-ink-gray-5 hover:bg-surface-gray-3"
					:aria-label="`${opened.has(item.row.id) ? 'Collapse' : 'Expand'} ${item.row.name}`"
					@click="toggle(item.row)"
				>
					<span
						:class="opened.has(item.row.id) ? 'lucide-chevron-down' : 'lucide-chevron-right'"
						class="size-4"
						aria-hidden="true"
					/>
				</button>
				<span v-else class="size-5" aria-hidden="true" />
				<span
					:class="item.row.isGroup ? 'lucide-folder' : 'lucide-file'"
					class="size-4 text-ink-gray-5"
					aria-hidden="true"
				/>
				<button
					type="button"
					class="truncate text-start"
					:class="item.row.isGroup ? 'font-medium text-ink-gray-8' : 'text-ink-gray-7'"
					@click="emit('open', item.row.id)"
				>
					{{ item.row.name }}
				</button>
				<span v-if="item.row.accountType" class="ml-auto shrink-0 text-sm text-ink-gray-5">{{
					item.row.accountType
				}}</span>
			</li>
			<li v-else role="none" class="py-1.5 text-sm text-ink-gray-5" :style="indent(item.depth + 1)">
				<span v-if="item.kind === 'loading'">Loading…</span>
				<button
					v-else
					type="button"
					class="text-ink-gray-7 underline"
					@click="read(item.parent, item.kind === 'more')"
				>
					{{ item.kind === "more" ? "Load more" : "Could not load. Try again" }}
				</button>
			</li>
		</template>
	</ul>
</template>

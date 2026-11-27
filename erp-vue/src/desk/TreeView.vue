<script setup lang="ts">
import { computed, ref } from "vue";
import { buildTree, type TreeNode } from "./tree";

// The desk's tree view (Chart of Accounts, Cost Centers, Warehouses, Item Groups): groups expand and collapse,
// and a click opens the row. Roots start expanded.
const props = defineProps<{ rows: Record<string, unknown>[]; parentField: string; label: string }>();
const emit = defineEmits<{ open: [id: string] }>();

const roots = computed(() => buildTree(props.rows, props.parentField));
const collapsed = ref<Set<string>>(new Set());
const expanded = ref<Set<string>>(new Set());

const isOpen = (node: TreeNode, depth: number) =>
	depth === 0 ? !collapsed.value.has(node.id) : expanded.value.has(node.id);

function toggle(node: TreeNode, depth: number) {
	const set = depth === 0 ? collapsed : expanded;
	const next = new Set(set.value);
	if (next.has(node.id)) next.delete(node.id);
	else next.add(node.id);
	set.value = next;
}

// Flattened for rendering, so the template needs no recursion.
const visible = computed(() => {
	const out: { node: TreeNode; depth: number }[] = [];
	const walk = (nodes: TreeNode[], depth: number) => {
		for (const node of nodes) {
			out.push({ node, depth });
			if (node.isGroup && isOpen(node, depth)) walk(node.children, depth + 1);
		}
	};
	walk(roots.value, 0);
	return out;
});
</script>

<template>
	<ul role="tree" :aria-label="label" class="flex flex-col py-1">
		<li
			v-for="{ node, depth } in visible"
			:key="node.id"
			role="treeitem"
			:aria-expanded="node.isGroup ? isOpen(node, depth) : undefined"
			class="flex items-center gap-1.5 rounded-4 py-1.5 pr-2 text-base hover:bg-surface-gray-1"
			:style="{ paddingLeft: `${depth * 1.25 + 0.5}rem` }"
		>
			<button
				v-if="node.isGroup"
				type="button"
				class="flex size-5 items-center justify-center rounded-3 text-ink-gray-5 hover:bg-surface-gray-3"
				:aria-label="`${isOpen(node, depth) ? 'Collapse' : 'Expand'} ${node.name}`"
				@click="toggle(node, depth)"
			>
				<span
					:class="isOpen(node, depth) ? 'lucide-chevron-down' : 'lucide-chevron-right'"
					class="size-4"
					aria-hidden="true"
				/>
			</button>
			<span v-else class="size-5" aria-hidden="true" />
			<span
				:class="node.isGroup ? 'lucide-folder' : 'lucide-file'"
				class="size-4 text-ink-gray-5"
				aria-hidden="true"
			/>
			<button
				type="button"
				class="truncate text-start"
				:class="node.isGroup ? 'font-medium text-ink-gray-8' : 'text-ink-gray-7'"
				@click="emit('open', node.id)"
			>
				{{ node.name }}
			</button>
			<span v-if="node.note" class="ml-auto shrink-0 text-sm text-ink-gray-5">{{ node.note }}</span>
		</li>
	</ul>
</template>

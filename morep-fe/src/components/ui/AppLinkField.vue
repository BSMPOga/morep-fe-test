<script setup lang="ts">
import { Combobox } from "frappe-ui";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { userDefault } from "../../shared";
import type { LinkDoctype } from "../../modules/masters/definitions";
import {
	myUserPermissions,
	optionsByIds,
	searchOptions,
	type MasterOption,
} from "../../modules/masters/masters.api";

// A link field: type to search the linked doctype on the server, then pick a row by name. The value is the row's id.
// `pick` narrows what may be chosen (leaf accounts, enabled items); the saved value stays shown even when the rule
// would hide it now. A value that is a name rather than an id (a default like "Products") becomes that row's id.
// Clearing the text clears the value. A required field left empty takes the user's default for the doctype from
// their user permissions (docs/modules/user-permissions.md).
const props = defineProps<{
	doctype: LinkDoctype;
	pick?: (option: MasterOption) => boolean;
	label?: string;
	placeholder?: string;
	disabled?: boolean;
	required?: boolean;
}>();
const model = defineModel<string>({ default: "" });

const PAGE = 50;
// A search reads pages until this many rows pass `pick`, or MAX_PAGES pages; Load more reads further.
// ponytail: a strict rule over a huge doctype needs typing or Load more; filter on the server if that bites.
const ENOUGH = 20;
const MAX_PAGES = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const query = ref("");
const open = ref(false);
const searching = ref(false);
const results = ref<MasterOption[]>([]);
const selected = ref<MasterOption | null>(null);
const more = ref(false);
let scanned = 0;
let latestSearch = 0;
let latestResolve = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

// The box shows the saved row's name until the user types; that is not a search for it.
const term = computed(() => (query.value === selected.value?.name ? "" : query.value.trim()));

async function resolve(value: string) {
	const request = ++latestResolve;
	if (!value) {
		selected.value = null;
		return;
	}
	if (selected.value?.id === value) return;
	let found: MasterOption | undefined;
	try {
		found = UUID.test(value) ? (await optionsByIds(props.doctype, [value]))[0] : undefined;
		if (!found && !UUID.test(value)) {
			found = (await searchOptions(props.doctype, { q: value })).find((option) => option.name === value);
		}
	} catch {
		found = undefined;
	}
	if (request !== latestResolve) return;
	selected.value = found ?? { id: value, name: value };
	if (found && found.id !== value) model.value = found.id;
}

async function search(append = false) {
	const request = ++latestSearch;
	if (!append) searching.value = true;
	const found = append ? [...results.value] : [];
	const start = found.length;
	let offset = append ? scanned : 0;
	let hasMore = true;
	try {
		for (let page = 0; page < MAX_PAGES && hasMore && found.length - start < ENOUGH; page++) {
			const rows = await searchOptions(props.doctype, { q: term.value, offset, limit: PAGE });
			if (request !== latestSearch) return;
			offset += rows.length;
			hasMore = rows.length === PAGE;
			found.push(...rows.filter((option) => props.pick?.(option) ?? true));
		}
		results.value = found;
		scanned = offset;
		more.value = hasMore;
	} catch {
		if (request === latestSearch) {
			results.value = [];
			more.value = false;
		}
	} finally {
		if (request === latestSearch) searching.value = false;
	}
}

watch(
	[() => props.doctype, model],
	([doctype], previous) => {
		if (previous && previous[0] !== doctype) {
			results.value = [];
			selected.value = null;
		}
		void resolve(model.value);
	},
	{ immediate: true },
);

// The user's default: only into an empty, editable, required field, so it never overwrites a choice.
watch(
	() => [props.doctype, props.required, props.disabled] as const,
	async ([doctype, required, disabled]) => {
		if (!required || disabled || model.value) return;
		const found = userDefault(await myUserPermissions(), doctype);
		if (found && !model.value && props.doctype === doctype) model.value = found;
	},
	{ immediate: true },
);

watch(open, (isOpen) => {
	clearTimeout(timer);
	if (isOpen) void search();
});

// Typing waits a moment so each key press is not a request.
watch(term, () => {
	if (!open.value) return;
	clearTimeout(timer);
	timer = setTimeout(() => void search(), 250);
});
onBeforeUnmount(() => clearTimeout(timer));

const options = computed(() => {
	const rows = results.value.map((option) => ({ label: option.name, value: option.id }));
	// The saved row stays in the list, so the box can show its name.
	if (selected.value && !results.value.some((option) => option.id === selected.value?.id)) {
		rows.unshift({ label: selected.value.name, value: selected.value.id });
	}
	return more.value
		? [
				...rows,
				{
					type: "custom" as const,
					key: "more",
					label: "Load more",
					keepOpen: true,
					onClick: () => void search(true),
				},
			]
		: rows;
});

const value = computed({
	get: () => model.value || null,
	set: (next: string | number | null | undefined) => {
		const id = next == null ? "" : String(next);
		selected.value = results.value.find((option) => option.id === id) ?? (id ? selected.value : null);
		model.value = id;
	},
});
</script>

<template>
	<Combobox
		v-model="value"
		v-model:query="query"
		v-model:open="open"
		:options="options"
		:filterable="false"
		:loading="searching"
		open-on-click
		:label="label"
		:aria-label="label"
		:placeholder="placeholder"
		:disabled="disabled"
		:required="required"
		:empty-text="term ? 'No matches' : 'Nothing to choose'"
	/>
</template>

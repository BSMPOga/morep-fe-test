<script setup lang="ts">
import { Dropdown } from "frappe-ui";
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useRouter } from "vue-router";
import { getBell, markAllRead, markRead, type Bell } from "../modules/notifications/notifications.api";

// The bell: the user's latest notifications, polled each minute. Opening one marks it read and goes to its record.
const router = useRouter();
const bell = ref<Bell>({ rows: [], unread: 0 });
let timer: ReturnType<typeof setInterval> | undefined;

async function load(next?: Promise<Bell>) {
	try {
		bell.value = await (next ?? getBell());
	} catch {
		// Keeps the last entries; the next poll tries again.
	}
}

async function open(id: string, path: string) {
	await load(markRead(id));
	router.push(path);
}

const options = computed(() => [
	{
		label: bell.value.unread ? `Mark all as read (${bell.value.unread})` : "No unread notifications",
		disabled: !bell.value.unread,
		onClick: () => load(markAllRead()),
	},
	...bell.value.rows.map((row) => ({
		label: `${row.read ? "" : "● "}${row.subject}`,
		onClick: () => open(row.id, row.path),
	})),
]);

onMounted(() => {
	void load();
	timer = setInterval(() => void load(), 60_000);
});
onUnmounted(() => clearInterval(timer));
</script>

<template>
	<Dropdown :options="options">
		<button
			type="button"
			class="relative flex size-9 items-center justify-center rounded-5 text-ink-gray-6 hover:bg-surface-gray-3"
			:aria-label="bell.unread ? `Notifications, ${bell.unread} unread` : 'Notifications'"
		>
			<span class="lucide-bell size-5" aria-hidden="true" />
			<span
				v-if="bell.unread"
				class="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-surface-red-5 px-1 text-xs leading-4 text-ink-gray-1"
				>{{ bell.unread > 99 ? "99+" : bell.unread }}</span
			>
		</button>
	</Dropdown>
</template>

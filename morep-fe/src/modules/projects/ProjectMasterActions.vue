<script setup lang="ts">
import { Button } from "frappe-ui";
import { ref } from "vue";
import { useRouter } from "vue-router";
import { ApiError, apiRequest } from "../../api/client";
import { can } from "../access/access";

// A saved project's buttons: ask its users for an update now, and its tasks as a Gantt chart or a Kanban board.
const props = defineProps<{ id: string }>();
const router = useRouter();
const busy = ref(false);
const notice = ref<string | null>(null);

async function requestUpdate() {
	busy.value = true;
	notice.value = null;
	try {
		const update = await apiRequest<{ name: string }>(`/projects/${props.id}/request-update`, {
			auth: true,
			method: "POST",
		});
		notice.value = `Project Update ${update.name} sent`;
	} catch (cause) {
		notice.value = cause instanceof ApiError ? cause.message : "Could not request an update.";
	} finally {
		busy.value = false;
	}
}
</script>

<template>
	<span v-if="notice" role="status" class="text-sm text-ink-gray-6">{{ notice }}</span>
	<Button variant="subtle" @click="router.push({ path: '/desk/project-gantt', query: { project: id } })"
		>Gantt</Button
	>
	<Button variant="subtle" @click="router.push({ path: '/desk/task-kanban', query: { project: id } })"
		>Kanban</Button
	>
	<Button v-if="can('projects', 'write')" variant="subtle" :loading="busy" @click="requestUpdate"
		>Request Update</Button
	>
</template>

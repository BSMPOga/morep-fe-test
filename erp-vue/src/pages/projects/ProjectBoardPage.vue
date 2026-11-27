<script setup lang="ts">
import { TASK_STATUSES } from "../../shared";
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ApiError, apiRequest } from "../../api/client";
import DeskHeader from "../../desk/DeskHeader.vue";
import { can } from "../../modules/access/access";
import { ganttBars } from "../../modules/projects/board";
import { masterOptions, type MasterOption } from "../../modules/masters/masters.api";

// A project's tasks as a Gantt chart (bars from expected start to end, overdue in red) or a Kanban board (a column
// per status; moving a card saves the task's new status, so the task's own rules apply).
interface TaskRow {
	id: string;
	name: string;
	subject: string;
	projectId: string | null;
	status: string;
	expStartDate: string | null;
	expEndDate: string | null;
	overdue?: boolean;
}

const route = useRoute();
const router = useRouter();
const view = computed(() => String(route.meta.view));
const projects = ref<MasterOption[]>([]);
const project = computed({
	get: () => String(route.query.project ?? ""),
	set: (value: string) => void router.replace({ query: { project: value } }),
});
const tasks = ref<TaskRow[]>([]);
const error = ref<string | null>(null);
const busy = ref(false);

const own = computed(() => tasks.value.filter((task) => task.projectId === project.value));
const chart = computed(() => ganttBars(own.value));
const columns = computed(() =>
	TASK_STATUSES.map((status) => ({ status, tasks: own.value.filter((task) => task.status === status) })),
);

async function load() {
	error.value = null;
	try {
		tasks.value = await apiRequest<TaskRow[]>("/masters/Task", { auth: true });
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load the tasks.";
	}
}

async function move(task: TaskRow, status: string) {
	if (task.status === status) return;
	busy.value = true;
	error.value = null;
	try {
		await apiRequest(`/masters/Task/${task.id}`, { auth: true, method: "PUT", body: { status } });
		await load();
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not move the task.";
	} finally {
		busy.value = false;
	}
}

const dragged = ref<TaskRow | null>(null);
const drop = (status: string) => {
	if (dragged.value && can("projects", "write")) void move(dragged.value, status);
};

watch(project, load);
onMounted(async () => {
	try {
		projects.value = await masterOptions("Project");
	} catch {
		projects.value = [];
	}
	await load();
});

const inputClass = "h-7 rounded border border-outline-gray-2 bg-surface-base px-2 text-base text-ink-gray-8";
</script>

<template>
	<DeskHeader :title="view === 'gantt' ? 'Gantt' : 'Kanban'" />
	<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5">
		<label class="flex max-w-xs flex-col gap-1 text-sm text-ink-gray-6"
			>Project
			<select v-model="project" aria-label="Project" :class="inputClass">
				<option value="" disabled>Choose a project</option>
				<option v-for="option in projects" :key="option.id" :value="option.id">{{ option.name }}</option>
			</select>
		</label>
		<p v-if="error" role="alert" class="text-base text-ink-red-4">{{ error }}</p>

		<div v-if="view === 'gantt'" role="list" aria-label="Gantt" class="flex flex-col gap-1">
			<p v-if="!chart.bars.length" class="text-base text-ink-gray-6">No tasks with expected dates.</p>
			<div v-if="chart.bars.length" class="flex justify-between text-xs text-ink-gray-5">
				<span>{{ chart.from }}</span
				><span>{{ chart.to }}</span>
			</div>
			<div
				v-for="bar in chart.bars"
				:key="bar.id"
				role="listitem"
				:aria-label="bar.subject"
				class="flex items-center gap-3"
			>
				<span class="w-48 shrink-0 truncate text-base text-ink-gray-8">{{ bar.subject }}</span>
				<div class="relative h-5 flex-1 rounded bg-surface-gray-2">
					<div
						class="absolute h-5 rounded"
						:class="bar.overdue ? 'bg-surface-red-5' : bar.done ? 'bg-surface-green-3' : 'bg-surface-blue-3'"
						:style="{ left: `${bar.left}%`, width: `${bar.width}%` }"
						:title="`${bar.start} → ${bar.end}`"
					/>
				</div>
			</div>
		</div>

		<div v-else class="grid min-w-[60rem] grid-cols-5 gap-3">
			<section
				v-for="column in columns"
				:key="column.status"
				:aria-label="column.status"
				class="flex min-h-40 flex-col gap-2 rounded bg-surface-gray-1 p-2"
				@dragover.prevent
				@drop="drop(column.status)"
			>
				<h2 class="text-sm font-medium text-ink-gray-7">{{ column.status }} ({{ column.tasks.length }})</h2>
				<article
					v-for="task in column.tasks"
					:key="task.id"
					draggable="true"
					:aria-label="task.subject"
					class="rounded border border-outline-gray-2 bg-surface-base p-2 text-base"
					@dragstart="dragged = task"
				>
					<p class="text-ink-gray-8">{{ task.subject }}</p>
					<p class="text-xs text-ink-gray-5">{{ task.name }} · {{ task.expEndDate ?? "no end date" }}</p>
					<select
						:value="task.status"
						:aria-label="`Status of ${task.subject}`"
						:disabled="busy || !can('projects', 'write')"
						class="mt-1 w-full rounded border border-outline-gray-2 bg-surface-base px-1 text-xs"
						@change="move(task, ($event.target as HTMLSelectElement).value)"
					>
						<option v-for="status in TASK_STATUSES" :key="status" :value="status">{{ status }}</option>
					</select>
				</article>
			</section>
		</div>
	</div>
</template>

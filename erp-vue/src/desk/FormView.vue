<script setup lang="ts">
import { Badge } from "frappe-ui";
import DeskHeader from "./DeskHeader.vue";

// The desk form: "List / Document" breadcrumb with a status badge, actions on the right, sections below.
defineProps<{
	listLabel: string;
	listTo: string;
	title: string;
	status?: { label: string; theme: "gray" | "blue" | "green" | "amber" | "red" };
}>();
</script>

<template>
	<DeskHeader>
		<template #title>
			<nav aria-label="Breadcrumb" class="flex min-w-0 items-center gap-1.5 text-lg font-medium">
				<router-link :to="listTo" class="text-ink-gray-5 hover:text-ink-gray-7">{{ listLabel }}</router-link>
				<span class="text-ink-gray-4" aria-hidden="true">/</span>
				<span class="truncate text-ink-gray-8" aria-current="page">{{ title }}</span>
			</nav>
			<Badge v-if="status" :theme="status.theme" :label="status.label" />
		</template>
		<template #actions><slot name="actions" /></template>
	</DeskHeader>
	<div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
		<slot />
	</div>
</template>

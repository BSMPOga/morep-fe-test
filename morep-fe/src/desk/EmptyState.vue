<script setup lang="ts">
import { Button } from "frappe-ui";

// Shown when a list has nothing yet: an icon, what is missing, and how to start.
defineProps<{ icon: string; title: string; description: string; createLabel?: string }>();
defineEmits<{ create: [] }>();
</script>

<template>
	<div class="flex flex-1 flex-col items-center justify-center gap-3 py-24 text-center">
		<span class="flex size-12 items-center justify-center rounded-full bg-surface-gray-2">
			<span :class="[icon, 'size-5 text-ink-gray-6']" aria-hidden="true" />
		</span>
		<div class="flex flex-col gap-1">
			<p class="text-base font-medium text-ink-gray-8">{{ title }}</p>
			<p class="text-base text-ink-gray-5">{{ description }}</p>
		</div>
		<Button v-if="createLabel" variant="subtle" @click="$emit('create')">
			<template #prefix><span class="lucide-plus size-4" aria-hidden="true" /></template>
			{{ createLabel }}
		</Button>
	</div>
</template>

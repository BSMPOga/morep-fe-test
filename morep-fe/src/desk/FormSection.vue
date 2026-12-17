<script setup lang="ts">
// One band of a form, divided from the next by a rule, with fields in two columns.
defineProps<{ title?: string; wide?: boolean }>();
</script>

<template>
	<section class="border-b border-outline-gray-1 py-5">
		<div class="mx-auto grid max-w-4xl grid-cols-1 gap-x-10 gap-y-4 px-5 sm:grid-cols-2">
			<h2 v-if="title" class="col-span-full text-base font-medium text-ink-gray-8">{{ title }}</h2>
			<div v-if="wide" class="col-span-full"><slot /></div>
			<slot v-else />
		</div>
	</section>
</template>

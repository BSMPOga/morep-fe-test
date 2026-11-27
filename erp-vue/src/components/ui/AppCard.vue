<script setup lang="ts">
// A surface for grouping a section, with the Frappe UI card style: card background, rounded-3 corners, thin border.
</script>

<template>
	<section
		class="flex flex-col gap-6 rounded-6 border border-outline-gray-2 bg-surface-elevation-1 p-6 shadow-sm"
	>
		<slot />
	</section>
</template>

<script setup lang="ts">
// The bar at the top of every desk page: a title (or breadcrumb) on the left, actions on the right.
defineProps<{ title?: string }>();
</script>

<template>
	<header class="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-outline-gray-1 px-5">
		<div class="flex min-w-0 items-center gap-2">
			<slot name="title">
				<h1 class="truncate text-lg font-medium text-ink-gray-8">{{ title }}</h1>
			</slot>
		</div>
		<div class="flex shrink-0 items-center gap-2">
			<slot name="actions" />
		</div>
	</header>
</template>

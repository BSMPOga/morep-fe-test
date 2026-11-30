<script setup lang="ts">
// Signed-out pages, centred, like the Frappe login page.
import wordmark from "../assets/morep-wordmark.png";
</script>

<template>
	<div class="flex min-h-dvh flex-col items-center gap-8 bg-surface-gray-1 p-6">
		<nav class="flex w-full max-w-md items-center justify-between" aria-label="Account">
			<img :src="wordmark" alt="Morep" class="h-8 w-auto" />
			<div class="flex gap-2">
				<router-link
					to="/login"
					class="rounded-4 px-2.5 py-1.5 text-base text-ink-gray-7 hover:bg-surface-gray-3"
					active-class="bg-surface-gray-3 text-ink-gray-8"
				>
					Sign in
				</router-link>
				<router-link
					to="/register"
					class="rounded-4 px-2.5 py-1.5 text-base text-ink-gray-7 hover:bg-surface-gray-3"
					active-class="bg-surface-gray-3 text-ink-gray-8"
				>
					Register company
				</router-link>
			</div>
		</nav>
		<router-view />
	</div>
</template>

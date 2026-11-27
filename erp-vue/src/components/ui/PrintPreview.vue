<script setup lang="ts">
import { Button } from "frappe-ui";
import { onBeforeUnmount, ref } from "vue";
import { apiDownload } from "../../api/client";
import { ApiError } from "../../api/client";

// Shows a document's PDF in a frame, loaded with the user's token so the PDF route stays protected.
const props = defineProps<{ doctype: string; name: string }>();
const url = ref<string | null>(null);
const error = ref<string | null>(null);
const loading = ref(false);

async function show() {
	loading.value = true;
	error.value = null;
	try {
		const blob = await apiDownload(
			`/documents/${encodeURIComponent(props.doctype)}/${encodeURIComponent(props.name)}/pdf`,
		);
		release();
		url.value = URL.createObjectURL(blob);
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not render the PDF.";
	} finally {
		loading.value = false;
	}
}

function release() {
	if (url.value) {
		URL.revokeObjectURL(url.value);
		url.value = null;
	}
}

onBeforeUnmount(release);
</script>

<template>
	<div class="flex flex-col gap-3">
		<div>
			<Button variant="outline" :loading="loading" @click="show">Print preview</Button>
		</div>
		<p v-if="error" role="alert" class="text-base text-ink-red-3">{{ error }}</p>
		<iframe
			v-if="url"
			:src="url"
			:title="`${props.doctype} ${props.name}`"
			class="h-[70vh] w-full rounded-3 border border-outline-gray-2 bg-surface-base"
		></iframe>
	</div>
</template>

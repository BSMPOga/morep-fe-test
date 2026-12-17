<script setup lang="ts">
import { Button } from "frappe-ui";
import { onMounted, ref, watch } from "vue";
import { ApiError } from "../../api/client";
import { can } from "../../modules/access/access";
import { fileUrl, listFiles, removeFile, uploadFile, type FileRow } from "../../modules/files/files.api";

// Files attached to one document. Any document screen can use it: it needs only the doctype and the document name.
const props = defineProps<{ doctype: string; docName: string }>();

const files = ref<FileRow[]>([]);
const error = ref<string | null>(null);
const busy = ref(false);

const errorText = (cause: unknown, fallback: string) =>
	cause instanceof ApiError ? cause.message : fallback;

async function load() {
	try {
		files.value = await listFiles(props.doctype, props.docName);
	} catch (cause) {
		error.value = errorText(cause, "Could not load attachments.");
	}
}

async function attach(event: Event) {
	const input = event.target as HTMLInputElement;
	const file = input.files?.[0];
	input.value = "";
	if (!file) return;
	busy.value = true;
	error.value = null;
	try {
		await uploadFile(file, props.doctype, props.docName);
		await load();
	} catch (cause) {
		error.value = errorText(cause, "Could not attach the file.");
	} finally {
		busy.value = false;
	}
}

async function open(file: FileRow) {
	try {
		const { url } = await fileUrl(file.id);
		window.open(url, "_blank", "noopener");
	} catch (cause) {
		error.value = errorText(cause, "Could not open the file.");
	}
}

async function remove(file: FileRow) {
	try {
		await removeFile(file.id);
		await load();
	} catch (cause) {
		error.value = errorText(cause, "Could not remove the file.");
	}
}

const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

onMounted(load);
watch(() => [props.doctype, props.docName], load);
</script>

<template>
	<div class="flex flex-col gap-4">
		<div class="flex items-center justify-between gap-3">
			<h3 class="text-lg font-semibold text-ink-gray-8">Attachments</h3>
			<label
				class="inline-flex h-8 cursor-pointer items-center justify-center rounded-3 border border-outline-gray-2 bg-surface-base px-2.5 text-base font-medium text-ink-gray-7 hover:bg-surface-gray-1"
			>
				Attach file
				<input type="file" class="sr-only" :disabled="busy" aria-label="Attach file" @change="attach" />
			</label>
		</div>

		<p v-if="error" role="alert" class="text-base text-ink-red-3">{{ error }}</p>

		<p v-if="files.length === 0" class="text-base text-ink-gray-5">No attachments yet.</p>
		<ul v-else class="flex flex-col divide-y divide-outline-gray-1">
			<li v-for="file in files" :key="file.id" class="flex items-center justify-between gap-3 py-2">
				<div class="flex flex-col">
					<span class="text-base text-ink-gray-8">{{ file.filename }}</span>
					<span class="text-sm text-ink-gray-5">{{ size(file.size) }}</span>
				</div>
				<div class="flex items-center gap-2">
					<Button variant="outline" size="sm" :aria-label="`Open ${file.filename}`" @click="open(file)"
						>Open</Button
					>
					<Button
						v-if="can('core', 'delete')"
						variant="ghost"
						theme="red"
						size="sm"
						:aria-label="`Remove ${file.filename}`"
						@click="remove(file)"
					>
						Remove
					</Button>
				</div>
			</li>
		</ul>
	</div>
</template>

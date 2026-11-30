<script setup lang="ts">
import { Button } from "frappe-ui";
import { ref } from "vue";
import { ApiError, apiRequest } from "../../api/client";
import DeskHeader from "../../desk/DeskHeader.vue";
import { can } from "../../modules/access/access";
import type { Field } from "../../modules/masters/definitions";
import MasterField from "../masters/MasterField.vue";

// The BOM Update Tool: put a new BOM in place of another in every BOM that uses it, or re-cost every BOM from
// today's rates.
const bomField = (key: string, label: string): Field => ({
	key,
	label,
	type: "link",
	link: "BOM",
	required: true,
});
const fields = [bomField("currentBomId", "Current BOM"), bomField("newBomId", "New BOM")];
const values = ref<Record<string, unknown>>({});
const busy = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const allowed = can("manufacturing", "write");

async function run(path: string, body: object, done: (updated: number) => string) {
	busy.value = true;
	error.value = null;
	notice.value = null;
	try {
		const result = await apiRequest<{ updated: number }>(path, { auth: true, body });
		notice.value = done(result.updated);
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Something went wrong. Try again.";
	} finally {
		busy.value = false;
	}
}

const replace = () =>
	run("/manufacturing/bom-update/replace", values.value, (n) => `Replaced in ${n} BOM${n === 1 ? "" : "s"}.`);
const costs = () =>
	run("/manufacturing/bom-update/costs", {}, (n) => `Updated the cost of ${n} BOM${n === 1 ? "" : "s"}.`);
</script>

<template>
	<DeskHeader title="BOM Update Tool" />
	<div class="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-5">
		<section class="flex flex-col gap-3">
			<h2 class="text-lg font-semibold text-ink-gray-8">Replace BOM</h2>
			<p class="text-base text-ink-gray-6">
				Every BOM that uses the current BOM takes the new one, and its cost is worked out again.
			</p>
			<div class="grid gap-3 sm:grid-cols-2">
				<MasterField v-for="field in fields" :key="field.key" v-model="values[field.key]" :field="field" />
			</div>
			<div>
				<Button variant="solid" :disabled="!allowed" :loading="busy" @click="replace">Replace</Button>
			</div>
		</section>
		<section class="flex flex-col gap-3">
			<h2 class="text-lg font-semibold text-ink-gray-8">Update Cost</h2>
			<p class="text-base text-ink-gray-6">
				Work out every BOM's cost again from today's rates, lowest level first.
			</p>
			<div>
				<Button variant="subtle" :disabled="!allowed" :loading="busy" @click="costs"
					>Update latest price in all BOMs</Button
				>
			</div>
		</section>
		<p v-if="error" role="alert" class="text-base text-ink-red-4">{{ error }}</p>
		<p v-if="notice" role="status" class="text-base text-ink-green-3">{{ notice }}</p>
	</div>
</template>

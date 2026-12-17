<script setup lang="ts">
import { Button } from "frappe-ui";
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { ApiError } from "../../api/client";
import DeskHeader from "../../desk/DeskHeader.vue";
import { deleteReport, savedReports } from "../../modules/reports/reports.api";
import { BUILT_IN_REPORTS, type SavedReport } from "../../shared";

// The saved reports the user may open. A Report Builder report opens in the builder; a Custom Report opens its
// built-in report with its saved filters and columns.
const router = useRouter();
const reports = ref<SavedReport[]>([]);
const error = ref<string | null>(null);

const source = (report: SavedReport) =>
	report.reportType === "Custom Report"
		? (BUILT_IN_REPORTS[report.referenceReport ?? ""]?.title ?? report.referenceReport)
		: report.referenceDoctype;
const open = (report: SavedReport) =>
	router.push(
		report.reportType === "Custom Report"
			? { path: `/desk/${report.referenceReport}`, query: { report: report.id } }
			: { path: "/desk/report-builder", query: { report: report.id } },
	);

async function load() {
	try {
		reports.value = await savedReports();
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load the reports.";
	}
}

async function remove(report: SavedReport) {
	if (!window.confirm(`Delete ${report.name}?`)) return;
	try {
		await deleteReport(report.id);
		await load();
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not delete the report.";
	}
}

onMounted(load);
</script>

<template>
	<DeskHeader title="Saved Reports">
		<template #actions>
			<Button variant="solid" @click="router.push('/desk/report-builder')">New Report</Button>
		</template>
	</DeskHeader>
	<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
		<p v-if="error" class="text-sm text-ink-red-4" role="alert">{{ error }}</p>
		<table class="w-full text-sm" aria-label="Saved Reports">
			<thead>
				<tr class="border-b border-outline-gray-1 text-start text-ink-gray-5">
					<th class="p-2 text-start">Report</th>
					<th class="p-2 text-start">Type</th>
					<th class="p-2 text-start">Of</th>
					<th class="p-2" />
				</tr>
			</thead>
			<tbody>
				<tr v-for="report in reports" :key="report.id" class="border-b border-outline-gray-1">
					<td class="p-2">
						<button type="button" class="text-ink-gray-8 hover:underline" @click="open(report)">
							{{ report.name }}
						</button>
					</td>
					<td class="p-2 text-ink-gray-6">{{ report.reportType }}</td>
					<td class="p-2 text-ink-gray-6">{{ source(report) }}</td>
					<td class="p-2 text-end">
						<Button
							v-if="report.canEdit"
							variant="ghost"
							:aria-label="`Delete ${report.name}`"
							@click="remove(report)"
						>
							<span class="lucide-trash-2 size-4" aria-hidden="true" />
						</Button>
					</td>
				</tr>
				<tr v-if="!reports.length">
					<td colspan="4" class="p-4 text-center text-ink-gray-5">No saved reports yet</td>
				</tr>
			</tbody>
		</table>
	</div>
</template>

<script setup lang="ts">
import { Button, Dropdown } from "frappe-ui";
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { ApiError } from "../../api/client";
import { can } from "../access/access";
import { documentAction, makeFrom, type DocumentRow } from "../documents/documents.api";
import { doctypeFor } from "../documents/doctypes";
import { leaf } from "../buying/buying";
import { masterOptions } from "../masters/masters.api";

// A work order's Start (move materials to work in progress), Consume, Finish (manufacture), Stop, Resume and Close;
// a production plan's Make Work Orders and Make Material Request; a material request's Create Purchase Order, Stock
// Entry or Work Order; a subcontracting order's Send Materials and Receive; a blanket order's Sales or Purchase
// Order; a master production schedule's Production Plan. Where the new document needs a warehouse, it is picked here.
const props = defineProps<{ doc: DocumentRow; dirty: boolean }>();
const emit = defineEmits<{ changed: [doc: DocumentRow]; error: [message: string] }>();
const router = useRouter();
const busy = ref(false);
const suppliers = ref<{ id: string; name: string }[]>([]);
const warehouses = ref<{ id: string; name: string }[]>([]);

const payload = computed(() => props.doc.payload ?? {});
const number = (key: string) => Number(payload.value[key] ?? 0);
const status = computed(() => String(payload.value.status ?? ""));
const submitted = computed(() => props.doc.docstatus === 1);
const is = (doctype: string) => props.doc.doctype === doctype;

const show = computed(() => {
	const running =
		is("Work Order") && submitted.value && !["Stopped", "Completed", "Closed"].includes(status.value);
	const request = is("Material Request") && submitted.value && number("perOrdered") < 100;
	const type = payload.value.materialRequestType;
	return {
		start: running && number("materialTransferredForManufacturing") < number("qty") && can("stock", "create"),
		consume: running && number("materialTransferredForManufacturing") > 0 && can("stock", "create"),
		close:
			is("Work Order") &&
			submitted.value &&
			!["Completed", "Closed"].includes(status.value) &&
			can("manufacturing", "write"),
		finish: running && number("producedQty") < number("qty") && can("stock", "create"),
		stop: running && can("manufacturing", "write"),
		resume: is("Work Order") && status.value === "Stopped" && can("manufacturing", "write"),
		plan: is("Production Plan") && submitted.value && can("manufacturing", "create"),
		order:
			is("Material Request") &&
			submitted.value &&
			payload.value.materialRequestType === "Purchase" &&
			number("perOrdered") < 100 &&
			can("buying", "create"),
		transfer: request && type === "Material Transfer" && can("stock", "create"),
		issue: request && type === "Material Issue" && can("stock", "create"),
		workOrder: request && type === "Manufacture" && can("manufacturing", "create"),
		subcontract:
			is("Subcontracting Order") && submitted.value && !["Completed", "Closed"].includes(status.value),
		blanket:
			is("Blanket Order") &&
			submitted.value &&
			can(payload.value.blanketOrderType === "Selling" ? "selling" : "buying", "create"),
		schedule: is("Master Production Schedule") && submitted.value && can("manufacturing", "create"),
	};
});

const open = (doctype: string, name: string) =>
	router.push(`${doctypeFor(doctype)!.path}/${encodeURIComponent(name)}`);

async function run(work: () => Promise<void>) {
	busy.value = true;
	try {
		await work();
	} catch (cause) {
		emit("error", cause instanceof ApiError ? cause.message : "Something went wrong. Try again.");
	} finally {
		busy.value = false;
	}
}

const make = (target: string, body: Record<string, unknown>) =>
	run(async () => {
		const made = await makeFrom(target, props.doc.doctype, props.doc.name, body);
		await open(target, made.name);
	});

const act = (action: string) =>
	run(async () => {
		const done = (await documentAction(props.doc.doctype, props.doc.name, action)) as DocumentRow & {
			result?: { workOrders?: string[]; materialRequest?: string };
		};
		if (done.result?.workOrders?.length) await open("Work Order", done.result.workOrders[0]);
		else if (done.result?.materialRequest) await open("Material Request", done.result.materialRequest);
		else emit("changed", done);
	});

const supplierOptions = computed(() =>
	suppliers.value.map((supplier) => ({
		label: supplier.name,
		onClick: () => make("Purchase Order", { supplierId: supplier.id }),
	})),
);

const warehouseOptions = (pick: (warehouseId: string) => void) =>
	warehouses.value.map((warehouse) => ({ label: warehouse.name, onClick: () => pick(warehouse.id) }));
const blanketTarget = computed(() =>
	payload.value.blanketOrderType === "Selling" ? "Sales Order" : "Purchase Order",
);

onMounted(async () => {
	try {
		if (is("Material Request"))
			suppliers.value = (await masterOptions("Supplier")).filter((option) => !option.disabled);
		if (is("Material Request") || is("Blanket Order"))
			warehouses.value = (await masterOptions("Warehouse")).filter((option) => leaf(option));
	} catch {
		// The lists are a convenience; the API still decides.
	}
});
</script>

<template>
	<Button
		v-if="show.start"
		variant="solid"
		:loading="busy"
		@click="make('Stock Entry', { purpose: 'Material Transfer for Manufacture' })"
		>Start</Button
	>
	<Button
		v-if="show.finish"
		variant="solid"
		:loading="busy"
		@click="make('Stock Entry', { purpose: 'Manufacture' })"
		>Finish</Button
	>
	<Button
		v-if="show.consume"
		variant="subtle"
		:loading="busy"
		@click="make('Stock Entry', { purpose: 'Material Consumption for Manufacture' })"
		>Consume Material</Button
	>
	<Button v-if="show.stop" variant="subtle" :disabled="busy" @click="act('stop')">Stop</Button>
	<Button v-if="show.close" variant="subtle" :disabled="busy" @click="act('close')">Close</Button>
	<Button v-if="show.resume" variant="subtle" :disabled="busy" @click="act('resume')">Resume</Button>
	<template v-if="show.plan">
		<Button variant="subtle" :loading="busy" @click="act('make-work-orders')">Make Work Orders</Button>
		<Button variant="subtle" :loading="busy" @click="act('make-material-request')"
			>Make Material Request</Button
		>
	</template>
	<Dropdown v-if="show.order" :options="supplierOptions">
		<Button variant="solid" :loading="busy">Create Purchase Order</Button>
	</Dropdown>
	<Dropdown
		v-if="show.transfer"
		:options="warehouseOptions((fromWarehouseId) => make('Stock Entry', { fromWarehouseId }))"
	>
		<Button variant="solid" :loading="busy">Create Stock Entry</Button>
	</Dropdown>
	<Button v-if="show.issue" variant="solid" :loading="busy" @click="make('Stock Entry', {})"
		>Create Stock Entry</Button
	>
	<Button v-if="show.workOrder" variant="solid" :loading="busy" @click="make('Work Order', {})"
		>Create Work Order</Button
	>
	<template v-if="show.subcontract">
		<Button variant="subtle" :loading="busy" @click="make('Stock Entry', {})">Send Materials</Button>
		<Button variant="solid" :loading="busy" @click="make('Subcontracting Receipt', {})"
			>Create Receipt</Button
		>
	</template>
	<Dropdown
		v-if="show.blanket"
		:options="warehouseOptions((warehouseId) => make(blanketTarget, { warehouseId }))"
	>
		<Button variant="solid" :loading="busy">Create {{ blanketTarget }}</Button>
	</Dropdown>
	<Button v-if="show.schedule" variant="solid" :loading="busy" @click="make('Production Plan', {})"
		>Create Production Plan</Button
	>
</template>

<script setup lang="ts">
import { TRACKING_STATUSES } from "../../shared";
import { Button } from "frappe-ui";
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { ApiError } from "../../api/client";
import { can } from "../access/access";
import { documentAction, makeFrom, type DocumentRow } from "../documents/documents.api";
import { doctypeFor } from "../documents/doctypes";
import { masterOptions, type MasterOption } from "../masters/masters.api";

// A pick list makes its delivery note, or a stock entry into the warehouse chosen; a submitted shipment is booked
// with its carrier (AWB number) and then tracked.
const props = defineProps<{ doc: DocumentRow; dirty: boolean }>();
const emit = defineEmits<{ changed: [doc: DocumentRow]; error: [message: string] }>();
const router = useRouter();
const busy = ref(false);
const mode = ref<"" | "transfer" | "book" | "track">("");
const warehouses = ref<MasterOption[]>([]);
const target = ref("");
const booking = ref({ carrier: "", awbNumber: "", shipmentAmount: "" });
const tracking = ref<string>(TRACKING_STATUSES[0]);

const payload = computed(() => props.doc.payload ?? {});
const status = computed(() => String(payload.value.status ?? ""));
const submitted = computed(() => props.doc.docstatus === 1);
const pickList = computed(() => props.doc.doctype === "Pick List");
const open = computed(() => submitted.value && status.value !== "Completed");
const show = computed(() => ({
	delivery: pickList.value && open.value && payload.value.purpose === "Delivery" && can("stock", "create"),
	transfer:
		pickList.value && open.value && payload.value.purpose === "Material Transfer" && can("stock", "create"),
	book: props.doc.doctype === "Shipment" && status.value === "Submitted" && can("stock", "write"),
	track: props.doc.doctype === "Shipment" && status.value === "Booked" && can("stock", "write"),
}));

async function run(action: () => Promise<void>) {
	busy.value = true;
	try {
		await action();
		mode.value = "";
	} catch (cause) {
		emit("error", cause instanceof ApiError ? cause.message : "Something went wrong. Try again.");
	} finally {
		busy.value = false;
	}
}

const make = (doctype: string, body: Record<string, unknown> = {}) =>
	run(async () => {
		const made = await makeFrom(doctype, props.doc.doctype, props.doc.name, body);
		await router.push(`${doctypeFor(doctype)!.path}/${encodeURIComponent(made.name)}`);
	});

const act = (action: string, body: Record<string, unknown>) =>
	run(async () => emit("changed", await documentAction(props.doc.doctype, props.doc.name, action, body)));

async function startTransfer() {
	mode.value = "transfer";
	try {
		warehouses.value = (await masterOptions("Warehouse")).filter(
			(option) => !option.isGroup && !option.disabled,
		);
	} catch {
		warehouses.value = [];
	}
}

const inputClass = "h-7 rounded border border-outline-gray-2 bg-surface-base px-2 text-base text-ink-gray-8";
</script>

<template>
	<Button v-if="show.delivery" variant="solid" :loading="busy" @click="make('Delivery Note')"
		>Create Delivery Note</Button
	>
	<template v-if="show.transfer">
		<template v-if="mode === 'transfer'">
			<select v-model="target" aria-label="Target Warehouse" :class="inputClass">
				<option value="" disabled>Target Warehouse</option>
				<option v-for="warehouse in warehouses" :key="warehouse.id" :value="warehouse.id">
					{{ warehouse.name }}
				</option>
			</select>
			<Button variant="subtle" :disabled="busy" @click="mode = ''">Back</Button>
			<Button
				variant="solid"
				:loading="busy"
				:disabled="!target"
				@click="make('Stock Entry', { warehouseId: target })"
				>Create Stock Entry</Button
			>
		</template>
		<Button v-else variant="solid" :disabled="busy" @click="startTransfer">Create Stock Entry</Button>
	</template>
	<template v-if="show.book">
		<template v-if="mode === 'book'">
			<input v-model="booking.carrier" aria-label="Carrier" placeholder="Carrier" :class="inputClass" />
			<input
				v-model="booking.awbNumber"
				aria-label="AWB Number"
				placeholder="AWB Number"
				:class="inputClass"
			/>
			<input
				v-model="booking.shipmentAmount"
				aria-label="Shipment Amount"
				placeholder="Amount"
				inputmode="decimal"
				:class="inputClass"
			/>
			<Button variant="subtle" :disabled="busy" @click="mode = ''">Back</Button>
			<Button variant="solid" :loading="busy" :disabled="!booking.awbNumber" @click="act('book', booking)"
				>Book Shipment</Button
			>
		</template>
		<Button v-else variant="solid" :disabled="busy" @click="mode = 'book'">Book</Button>
	</template>
	<template v-if="show.track">
		<template v-if="mode === 'track'">
			<select v-model="tracking" aria-label="Tracking Status" :class="inputClass">
				<option v-for="value in TRACKING_STATUSES" :key="value" :value="value">{{ value }}</option>
			</select>
			<Button variant="subtle" :disabled="busy" @click="mode = ''">Back</Button>
			<Button variant="solid" :loading="busy" @click="act('track', { trackingStatus: tracking })"
				>Save Tracking</Button
			>
		</template>
		<Button v-else variant="subtle" :disabled="busy" @click="mode = 'track'">Update Tracking</Button>
	</template>
</template>

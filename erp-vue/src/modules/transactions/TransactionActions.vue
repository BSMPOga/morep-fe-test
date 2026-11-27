<script setup lang="ts">
import type { Resource } from "../../shared";
import { Button, Dropdown } from "frappe-ui";
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { ApiError, apiRequest } from "../../api/client";
import { can } from "../access/access";
import { documentAction, makeFrom, saveDraft, type DocumentRow } from "../documents/documents.api";
import { doctypeFor } from "../documents/doctypes";
import { optionsByIds } from "../masters/masters.api";

// The actions beyond save, submit and cancel on buying, selling and stock documents: an order's approval, hold and
// close, and making the next document (an order from a quotation, an invoice from an order, a receipt or delivery note
// and their invoices and returns, a credit or debit note, an asset from a purchase invoice or receipt).
const props = defineProps<{ doc: DocumentRow; dirty: boolean }>();
const emit = defineEmits<{ changed: [doc: DocumentRow]; error: [message: string] }>();
const router = useRouter();
const busy = ref(false);
const supplierNames = ref(new Map<string, string>());
// A sales order asks for approval only when the company's preference says so; a purchase order always does.
const salesApproval = ref("None");
// Fixed asset items, so a purchase invoice that bought one offers to make the asset.
const fixedAssetItems = ref(new Set<string>());

const ORDERS: Record<string, { resource: Resource; invoice: string }> = {
	"Purchase Order": { resource: "buying", invoice: "Purchase Invoice" },
	"Sales Order": { resource: "selling", invoice: "Sales Invoice" },
};
const NEXT: Record<string, { target: string; resource: Resource; unless: string[] }> = {
	"Supplier Quotation": { target: "Purchase Order", resource: "buying", unless: [] },
	Quotation: { target: "Sales Order", resource: "selling", unless: ["Ordered", "Expired"] },
};
const NOTES: Record<string, string> = {
	"Purchase Invoice": "Create Debit Note",
	"Sales Invoice": "Create Credit Note",
};
type Body = Record<string, unknown>;
const below = (body: Body, field: string) => Number(body[field] ?? 0) < 100;
const open = (body: Body) => !["On Hold", "Closed"].includes(String(body.status ?? ""));
// The stock documents made from a submitted one, each with the right it needs and when it applies.
const STOCK_MAKES: Record<
	string,
	{ target: string; label: string; resource: Resource; when: (body: Body) => boolean }[]
> = {
	"Purchase Order": [
		{
			target: "Purchase Receipt",
			label: "Create Purchase Receipt",
			resource: "stock",
			when: (body) => below(body, "perReceived") && open(body),
		},
	],
	"Sales Order": [
		{
			target: "Production Plan",
			label: "Create Production Plan",
			resource: "manufacturing",
			when: (body) => below(body, "perDelivered") && open(body),
		},
		{
			target: "Delivery Note",
			label: "Create Delivery Note",
			resource: "stock",
			when: (body) => below(body, "perDelivered") && open(body),
		},
		{
			target: "Pick List",
			label: "Create Pick List",
			resource: "stock",
			when: (body) => below(body, "perDelivered") && open(body),
		},
	],
	"Purchase Invoice": [
		{
			target: "Payment Entry",
			label: "Create Payment",
			resource: "accounts",
			when: (body) => Number(body.outstandingAmount ?? 0) !== 0,
		},
		{
			target: "Landed Cost Voucher",
			label: "Create Landed Cost Voucher",
			resource: "stock",
			when: (body) => Boolean(body.updateStock) && !body.isReturn,
		},
	],
	"Sales Invoice": [
		{
			target: "Payment Entry",
			label: "Create Payment",
			resource: "accounts",
			when: (body) => Number(body.outstandingAmount ?? 0) !== 0,
		},
	],
	"Purchase Receipt": [
		{
			target: "Purchase Invoice",
			label: "Create Purchase Invoice",
			resource: "accounts",
			when: (body) => !body.isReturn && below(body, "perBilled"),
		},
		{
			target: "Purchase Receipt",
			label: "Create Return",
			resource: "stock",
			when: (body) => !body.isReturn && below(body, "perReturned"),
		},
		{
			target: "Landed Cost Voucher",
			label: "Create Landed Cost Voucher",
			resource: "stock",
			when: (body) => !body.isReturn,
		},
	],
	"Delivery Note": [
		{
			target: "Sales Invoice",
			label: "Create Sales Invoice",
			resource: "accounts",
			when: (body) => !body.isReturn && below(body, "perBilled"),
		},
		{
			target: "Delivery Note",
			label: "Create Return",
			resource: "stock",
			when: (body) => !body.isReturn && below(body, "perReturned"),
		},
		{
			target: "Shipment",
			label: "Create Shipment",
			resource: "stock",
			when: (body) => !body.isReturn,
		},
	],
};

const payload = computed(() => props.doc.payload ?? {});
const status = computed(() => String(payload.value.status ?? ""));
const order = computed(() => ORDERS[props.doc.doctype]);
const next = computed(() => NEXT[props.doc.doctype]);
const submitted = computed(() => props.doc.docstatus === 1);
const writable = computed(() => Boolean(order.value && can(order.value.resource, "write")));

const show = computed(() => ({
	requestApproval:
		Boolean(order.value) &&
		props.doc.docstatus === 0 &&
		payload.value.approvalState !== "Pending Approval" &&
		(props.doc.doctype === "Purchase Order" || salesApproval.value !== "None") &&
		writable.value,
	approve:
		Boolean(order.value) && status.value === "Pending Approval" && can(order.value.resource, "approve"),
	hold: writable.value && submitted.value && !["On Hold", "Closed", "Completed"].includes(status.value),
	resume: writable.value && status.value === "On Hold",
	close: writable.value && submitted.value && !["Closed", "On Hold"].includes(status.value),
	reopen: writable.value && status.value === "Closed",
	invoice:
		Boolean(order.value) &&
		submitted.value &&
		Number(payload.value.perBilled ?? 0) < 100 &&
		!["On Hold", "Closed"].includes(status.value) &&
		can("accounts", "create"),
	next:
		Boolean(next.value) &&
		submitted.value &&
		!next.value.unless.includes(status.value) &&
		can(next.value.resource, "create"),
	quotation: props.doc.doctype === "Request for Quotation" && submitted.value && can("buying", "create"),
	note:
		Boolean(NOTES[props.doc.doctype]) &&
		submitted.value &&
		!payload.value.isReturn &&
		can("accounts", "create"),
	asset:
		["Purchase Invoice", "Purchase Receipt"].includes(props.doc.doctype) &&
		submitted.value &&
		!payload.value.isReturn &&
		can("assets", "create") &&
		((payload.value.items as { itemId: string }[] | undefined) ?? []).some((row) =>
			fixedAssetItems.value.has(row.itemId),
		),
}));

const stockMakes = computed(() =>
	submitted.value
		? (STOCK_MAKES[props.doc.doctype] ?? []).filter(
				(make) => make.when(payload.value) && can(make.resource, "create"),
			)
		: [],
);

const quotedSuppliers = computed(() =>
	((payload.value.suppliers as { supplierId: string }[] | undefined) ?? []).map((row) => ({
		label: supplierNames.value.get(row.supplierId) ?? row.supplierId,
		onClick: () => make("Supplier Quotation", { supplierId: row.supplierId }),
	})),
);

async function run(action: () => Promise<DocumentRow>, then: (doc: DocumentRow) => void | Promise<void>) {
	busy.value = true;
	try {
		await then(await action());
	} catch (cause) {
		emit("error", cause instanceof ApiError ? cause.message : "Something went wrong. Try again.");
	} finally {
		busy.value = false;
	}
}

const act = (action: string) =>
	run(
		() => documentAction(props.doc.doctype, props.doc.name, action),
		(doc) => emit("changed", doc),
	);

// A draft sales invoice fetches its customer's (or project's) billable timesheet logs into its Timesheets table.
const fetchTimesheets = () =>
	run(
		async () => {
			const query = new URLSearchParams(
				payload.value.projectId
					? { projectId: String(payload.value.projectId) }
					: { customerId: String(payload.value.customerId ?? "") },
			);
			const logs = await apiRequest<{ timesheetLogId: string }[]>(`/projects/billable-timesheets?${query}`, {
				auth: true,
			});
			const have = new Set(
				((payload.value.timesheets as { timesheetLogId: string }[] | undefined) ?? []).map(
					(row) => row.timesheetLogId,
				),
			);
			const timesheets = [
				...((payload.value.timesheets as object[] | undefined) ?? []),
				...logs
					.filter((row) => !have.has(row.timesheetLogId))
					.map((row) => ({ timesheetLogId: row.timesheetLogId })),
			];
			return saveDraft(props.doc.doctype, props.doc.name, { ...payload.value, timesheets });
		},
		(doc) => emit("changed", doc),
	);

const make = (target: string, body: Record<string, unknown> = {}) =>
	run(
		() => makeFrom(target, props.doc.doctype, props.doc.name, body),
		async (doc) => {
			await router.push(`${doctypeFor(target)!.path}/${encodeURIComponent(doc.name)}`);
		},
	);

onMounted(async () => {
	try {
		if (props.doc.doctype === "Sales Order") {
			salesApproval.value = (
				await apiRequest<{ salesOrderApproval: string }>("/preferences", { auth: true })
			).salesOrderApproval;
		}
		// Only the rows this document names are read.
		if (["Purchase Invoice", "Purchase Receipt"].includes(props.doc.doctype)) {
			const itemIds = ((payload.value.items as { itemId: string }[] | undefined) ?? []).map(
				(row) => row.itemId,
			);
			fixedAssetItems.value = new Set(
				(await optionsByIds("Item", itemIds))
					.filter((option) => option.isFixedAsset)
					.map((option) => option.id),
			);
		}
		if (props.doc.doctype === "Request for Quotation") {
			const supplierIds = ((payload.value.suppliers as { supplierId: string }[] | undefined) ?? []).map(
				(row) => row.supplierId,
			);
			supplierNames.value = new Map(
				(await optionsByIds("Supplier", supplierIds)).map((option) => [option.id, option.name]),
			);
		}
	} catch {
		// Preferences and names are conveniences; the API still decides.
	}
});
</script>

<template>
	<Button
		v-if="show.requestApproval"
		variant="solid"
		:loading="busy"
		:disabled="dirty"
		@click="act('request-approval')"
		>Request Approval</Button
	>
	<template v-if="show.approve">
		<Button variant="subtle" theme="red" :disabled="busy" @click="act('reject')">Reject</Button>
		<Button variant="solid" :loading="busy" @click="act('approve')">Approve</Button>
	</template>
	<Button v-if="show.hold" variant="subtle" :disabled="busy" @click="act('hold')">Hold</Button>
	<Button v-if="show.resume" variant="subtle" :disabled="busy" @click="act('resume')">Resume</Button>
	<Button v-if="show.close" variant="subtle" :disabled="busy" @click="act('close')">Close</Button>
	<Button v-if="show.reopen" variant="subtle" :disabled="busy" @click="act('reopen')">Reopen</Button>
	<Button v-if="show.invoice && order" variant="solid" :loading="busy" @click="make(order.invoice)"
		>Create {{ order.invoice }}</Button
	>
	<Button v-if="show.next && next" variant="solid" :loading="busy" @click="make(next.target)"
		>Create {{ next.target }}</Button
	>
	<Dropdown v-if="show.quotation" :options="quotedSuppliers">
		<Button variant="solid" :loading="busy">Create Supplier Quotation</Button>
	</Dropdown>
	<Button
		v-for="stockMake in stockMakes"
		:key="stockMake.label"
		variant="subtle"
		:loading="busy"
		@click="make(stockMake.target)"
		>{{ stockMake.label }}</Button
	>
	<Button
		v-if="doc.doctype === 'Sales Invoice' && doc.docstatus === 0 && !payload.isReturn && payload.customerId"
		variant="subtle"
		:loading="busy"
		:disabled="dirty"
		@click="fetchTimesheets"
		>Get Timesheets</Button
	>
	<Button v-if="show.asset" variant="subtle" :loading="busy" @click="make('Asset')">Create Asset</Button>
	<Button v-if="show.note" variant="subtle" :loading="busy" @click="make(doc.doctype)">{{
		NOTES[doc.doctype]
	}}</Button>
</template>

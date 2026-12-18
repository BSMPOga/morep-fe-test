<script setup lang="ts">
import { Button } from "frappe-ui";
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import DeskHeader from "../../desk/DeskHeader.vue";
import { can } from "../../modules/access/access";
import { getCompany } from "../../modules/company/company.api";
import { pageDocuments } from "../../modules/documents/documents.api";
import { masterFor } from "../../modules/masters/definitions";
import { pageMasters } from "../../modules/masters/masters.api";
import { listRoles, pageUsers } from "../users/users.api";

// The setup home: a greeting with the first steps, then every module. Steps the user cannot act on are left out.
interface Step {
	key: string;
	title: string;
	description: string;
	action: string;
	to: string;
	done: boolean;
}

const router = useRouter();
const companyName = ref("");
const disabledModules = ref<string[]>([]);
const steps = ref<Step[]>([]);

const MODULE_ROWS = [
	{
		label: "Accounts",
		tagline: "Get your books ready",
		icon: "lucide-calculator",
		to: "/desk/account",
	},
	{ label: "Selling", tagline: "Make your first sale", icon: "lucide-store", to: "/desk/customer" },
	{
		label: "Buying",
		tagline: "Order from your suppliers",
		icon: "lucide-shopping-cart",
		to: "/desk/supplier",
	},
	{ label: "Stock", tagline: "Keep track of your stock", icon: "lucide-warehouse", to: "/desk/item" },
	{ label: "Manufacturing", tagline: "Plan and run production", icon: "lucide-factory", to: "/desk/bom" },
	{
		label: "Projects",
		tagline: "Plan and deliver projects",
		icon: "lucide-folder-kanban",
		to: "/desk/project",
	},
	{ label: "Assets", tagline: "Track what your business owns", icon: "lucide-hand-coins", to: "/desk/asset" },
];
// Modules the company has switched off are not offered.
const moduleRows = computed(() =>
	MODULE_ROWS.filter((row) => !disabledModules.value.includes(row.label.toLowerCase())),
);

const greeting = computed(() => {
	const hour = new Date().getHours();
	return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
});
const done = computed(() => steps.value.filter((step) => step.done).length);
const next = computed(() => steps.value.find((step) => !step.done));

const quietly = async <T,>(load: () => Promise<T>, fallback: T) => {
	try {
		return await load();
	} catch {
		return fallback;
	}
};

onMounted(async () => {
	const current = await quietly(getCompany, null);
	companyName.value = current?.name ?? "";
	disabledModules.value = current?.disabledModules ?? [];
	const found: Step[] = [];
	if (can("core", "create")) {
		// Counts come from one-row pages; nothing reads the whole list.
		const users = await quietly(() => pageUsers({ limit: 1 }), { rows: [], total: 0 });
		found.push({
			key: "team",
			title: "Invite your team",
			description: "Add the people you work with and choose what they can see.",
			action: "Add User",
			to: "/desk/user/new",
			done: users.total > 1,
		});
		const roles = await quietly(listRoles, []);
		found.push({
			key: "role",
			title: "Shape a role",
			description: "Create a role that grants only what a group of people needs.",
			action: "Add Role",
			to: "/desk/role/new",
			done: roles.some(
				(role) => !role.isSystem && !role.name.endsWith("Manager") && !role.name.endsWith("User"),
			),
		});
	}
	if (can("setup", "write")) {
		const company = await quietly(getCompany, null);
		found.push({
			key: "company",
			title: "Complete your company profile",
			description: "Add your tax ID and contact details, and check your default accounts.",
			action: "Open Company",
			to: "/desk/company",
			done: Boolean(company?.taxId),
		});
	}
	for (const [doctype, resource, title, description, action] of [
		[
			"Item",
			"stock",
			"Create your first item",
			"Add a product or service you buy, sell or stock.",
			"Add Item",
		],
		["Customer", "selling", "Add a customer", "Record someone you sell to.", "Add Customer"],
		["Supplier", "buying", "Add a supplier", "Record someone you buy from.", "Add Supplier"],
	] as const) {
		if (!can(resource, "create")) continue;
		const rows = await quietly(() => pageMasters(doctype, { limit: 1 }), { rows: [], total: 0 });
		const path = masterFor(doctype)!.path;
		found.push({ key: doctype, title, description, action, to: `${path}/new`, done: rows.total > 0 });
	}
	if (can("accounts", "create")) {
		const journals = await quietly(() => pageDocuments("Journal Entry", { docstatus: 1, limit: 1 }), {
			rows: [],
			total: 0,
		});
		found.push({
			key: "journal",
			title: "Post your first journal entry",
			description: "Record a balanced entry and submit it to the ledger.",
			action: "New Journal Entry",
			to: "/desk/journal-entry",
			done: journals.total > 0,
		});
	}
	if (can("stock", "create")) {
		const stock = await quietly(() => pageDocuments("Stock Entry", { docstatus: 1, limit: 1 }), {
			rows: [],
			total: 0,
		});
		found.push({
			key: "stock",
			title: "Receive your first stock",
			description: "Record stock coming into a warehouse at its cost.",
			action: "New Stock Entry",
			to: "/desk/stock-entry",
			done: stock.total > 0,
		});
	}
	steps.value = found;
});
</script>

<template>
	<DeskHeader title="Home" />
	<div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
		<div class="mx-auto flex w-full max-w-4xl flex-col gap-6 px-5 py-8">
			<section class="flex flex-col gap-4 rounded-7 bg-surface-gray-1 p-6">
				<div class="flex flex-col gap-1">
					<h2 class="text-xl font-medium text-ink-gray-8">
						{{ greeting }}{{ companyName ? `, ${companyName}` : "" }}
					</h2>
					<p v-if="steps.length" class="text-base text-ink-gray-5">
						Get to know Morep · {{ done }} of {{ steps.length }} steps done
					</p>
				</div>
				<div v-if="steps.length" class="flex gap-1.5" aria-hidden="true">
					<span
						v-for="step in steps"
						:key="step.key"
						class="h-1 flex-1 rounded-full"
						:class="step.done ? 'bg-surface-gray-7' : 'bg-surface-gray-4'"
					/>
				</div>

				<div v-if="next" class="flex flex-col gap-3 rounded-6 bg-surface-base p-4 shadow-sm">
					<div class="flex items-center gap-3">
						<span class="lucide-circle size-5 text-ink-gray-5" aria-hidden="true" />
						<h3 class="text-lg font-medium text-ink-gray-8">{{ next.title }}</h3>
					</div>
					<p class="pl-8 text-base text-ink-gray-6">{{ next.description }}</p>
					<div class="pl-8">
						<Button variant="solid" @click="router.push(next.to)">
							{{ next.action }}
							<template #suffix><span class="lucide-arrow-right size-4" aria-hidden="true" /></template>
						</Button>
					</div>
				</div>

				<ul class="flex flex-col">
					<li v-for="row in moduleRows" :key="row.label">
						<router-link
							v-if="row.to"
							:to="row.to"
							class="flex items-center gap-3 rounded-4 px-2 py-2.5 hover:bg-surface-gray-2"
						>
							<span :class="[row.icon, 'size-5 text-ink-gray-6']" aria-hidden="true" />
							<span class="text-lg text-ink-gray-8">{{ row.label }}</span>
							<span class="text-lg text-ink-gray-5">{{ row.tagline }}</span>
						</router-link>
						<div v-else class="flex items-center gap-3 px-2 py-2.5 opacity-60">
							<span :class="[row.icon, 'size-5 text-ink-gray-6']" aria-hidden="true" />
							<span class="text-lg text-ink-gray-8">{{ row.label }}</span>
							<span class="text-lg text-ink-gray-5">{{ row.tagline }}</span>
							<span class="ml-auto text-sm text-ink-gray-5">Coming soon</span>
						</div>
					</li>
				</ul>
			</section>
		</div>
	</div>
</template>

<script setup lang="ts">
import { Dropdown } from "frappe-ui";
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import mark from "../assets/morep-mark.png";
import { can } from "../modules/access/access";
import { getCompany, loadMyCompanies, myCompanies, switchCompany } from "../modules/company/company.api";
import { clearSession } from "../session";
import NotificationBell from "./NotificationBell.vue";
import { MODULES, isGroup, moduleForPath, type DeskModule, type NavGroup, type NavLink } from "./registry";

// The desk: an icon rail of modules, the current module's sidebar, and the page.
const route = useRoute();
const router = useRouter();
const companyName = ref("");
// Modules the company has switched off (docs/modules/multi-company.md in morep-be) leave the rail, even when some of
// their pages belong to a resource that is still on.
const disabledModules = ref<string[]>([]);

// The account menu: the current company, the others to switch to, and sign out.
const accountOptions = computed(() => [
	{ label: companyName.value || "Company", disabled: true },
	...myCompanies.value
		.filter((company) => !company.current)
		.map((company) => ({
			label: `Switch to ${company.name}`,
			onClick: () => void switchCompany(company.id),
		})),
	{ label: "Sign out", onClick: signOut },
]);

const allowed = (link: NavLink) => !link.needs || can(...link.needs);
const visibleEntries = (module: DeskModule) =>
	module.entries
		.map((entry) => (isGroup(entry) ? { ...entry, children: entry.children.filter(allowed) } : entry))
		.filter((entry) => (isGroup(entry) ? entry.children.length > 0 : allowed(entry)));
const modules = computed(() =>
	MODULES.filter(
		(module) => !disabledModules.value.includes(module.key) && visibleEntries(module).length > 0,
	),
);
const current = computed(() => moduleForPath(route.path));
const entries = computed(() => visibleEntries(current.value));

// A group starts open when one of its links is the current page.
const open = ref<Record<string, boolean>>({});
const isActive = (to: string) => route.path === to || route.path.startsWith(`${to}/`);
const groupOpen = (group: NavGroup) =>
	open.value[group.label] ?? group.children.some((child) => isActive(child.to));
watch(
	() => route.path,
	() => (open.value = {}),
);

const initials = computed(() =>
	companyName.value
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((word) => word[0]?.toUpperCase())
		.join(""),
);

function signOut() {
	clearSession();
	router.push("/login");
}

onMounted(async () => {
	try {
		const company = await getCompany();
		companyName.value = company.name;
		disabledModules.value = company.disabledModules;
		await loadMyCompanies();
	} catch {
		// The avatar falls back to a generic mark.
	}
});
</script>

<template>
	<div class="flex h-dvh overflow-hidden bg-surface-base text-ink-gray-8">
		<!-- Module rail -->
		<nav
			class="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-outline-gray-1 bg-surface-sidebar py-3"
			aria-label="Modules"
		>
			<router-link to="/desk/setup" class="mb-3 flex size-9 items-center justify-center" aria-label="Home">
				<img :src="mark" alt="" class="size-8" />
			</router-link>
			<router-link
				v-for="module in modules"
				:key="module.key"
				:to="module.home"
				:aria-label="module.label"
				:title="module.label"
				class="flex size-9 items-center justify-center rounded-5 text-ink-gray-6 transition-colors hover:bg-surface-gray-3"
				:class="current.key === module.key ? 'bg-surface-base text-ink-gray-8 shadow-sm' : ''"
			>
				<span :class="[module.icon, 'size-5']" aria-hidden="true" />
			</router-link>
			<div class="mt-auto flex flex-col items-center gap-2">
				<NotificationBell />
				<Dropdown :options="accountOptions">
					<button
						type="button"
						class="flex size-8 items-center justify-center rounded-full bg-surface-violet-2 text-sm font-medium text-ink-violet-7"
						aria-label="Account"
					>
						{{ initials || "·" }}
					</button>
				</Dropdown>
			</div>
		</nav>

		<!-- Module sidebar -->
		<aside
			class="flex w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r border-outline-gray-1 bg-surface-sidebar px-2 py-3"
			aria-label="Sidebar"
		>
			<Dropdown
				:options="modules.map((module) => ({ label: module.label, onClick: () => router.push(module.home) }))"
			>
				<button
					type="button"
					class="mb-2 flex w-full items-center justify-between rounded-4 px-2 py-1.5 text-lg font-medium text-ink-gray-8 hover:bg-surface-gray-2"
					aria-label="Switch module"
				>
					{{ current.label }}
					<span class="lucide-chevron-down size-4 text-ink-gray-5" aria-hidden="true" />
				</button>
			</Dropdown>

			<template v-for="entry in entries" :key="entry.label">
				<template v-if="isGroup(entry)">
					<button
						type="button"
						class="flex h-8 items-center gap-2 rounded-4 px-2 text-base text-ink-gray-7 hover:bg-surface-gray-2"
						:aria-expanded="groupOpen(entry)"
						@click="open[entry.label] = !groupOpen(entry)"
					>
						<span :class="[entry.icon, 'size-4 text-ink-gray-6']" aria-hidden="true" />
						<span class="flex-1 text-left">{{ entry.label }}</span>
						<span
							:class="groupOpen(entry) ? 'lucide-chevron-down' : 'lucide-chevron-right'"
							class="size-4 text-ink-gray-5"
							aria-hidden="true"
						/>
					</button>
					<div v-if="groupOpen(entry)" class="ml-4 flex flex-col gap-0.5 border-l border-outline-gray-2 pl-2">
						<router-link
							v-for="child in entry.children"
							:key="child.to"
							:to="child.to"
							class="flex h-8 items-center rounded-4 px-2 text-base text-ink-gray-7 hover:bg-surface-gray-2"
							:class="isActive(child.to) ? 'bg-surface-base text-ink-gray-8 shadow-sm' : ''"
						>
							{{ child.label }}
						</router-link>
					</div>
				</template>
				<router-link
					v-else
					:to="entry.to"
					class="flex h-8 items-center gap-2 rounded-4 px-2 text-base text-ink-gray-7 hover:bg-surface-gray-2"
					:class="
						(entry.to === current.home ? route.path === entry.to : isActive(entry.to))
							? 'bg-surface-base text-ink-gray-8 shadow-sm'
							: ''
					"
				>
					<span :class="[entry.icon, 'size-4 text-ink-gray-6']" aria-hidden="true" />
					{{ entry.label }}
				</router-link>
			</template>
		</aside>

		<!-- Page -->
		<main class="flex min-w-0 flex-1 flex-col overflow-hidden">
			<router-view :key="route.fullPath" />
		</main>
	</div>
</template>

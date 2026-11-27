import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [vue()],
	test: {
		environment: "jsdom",
		include: ["src/**/*.spec.ts"],
		// frappe-ui uses extensionless imports, which Node cannot resolve. Vite must process it.
		server: { deps: { inline: [/frappe-ui/] } },
	},
});

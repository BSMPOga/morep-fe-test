import frappeUI from "frappe-ui/tailwind";

// Frappe UI's preset carries the Espresso design tokens (colours, type, radii, shadows, focus rings).
// Tailwind 3 does not merge `content` from a preset, so the library's own source is listed here.
export default {
	presets: [frappeUI],
	content: ["./index.html", "./src/**/*.{vue,ts}", "./node_modules/frappe-ui/src/**/*.{vue,ts}"],
};

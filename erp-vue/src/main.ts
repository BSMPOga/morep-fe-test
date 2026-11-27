import "./style.css";
import { createApp } from "vue";
import { FrappeUI } from "frappe-ui";
import App from "./App.vue";
import { router } from "./router";

// Automatic theme: follow the system, as the Frappe desk's "Automatic" theme does.
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => document.documentElement.setAttribute("data-theme", dark.matches ? "dark" : "light");
applyTheme();
dark.addEventListener("change", applyTheme);

createApp(App).use(router).use(FrappeUI).mount("#app");

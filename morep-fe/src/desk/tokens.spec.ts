import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cssVariables } from "../../node_modules/frappe-ui/tailwind/tokens.js";

// A colour class naming a token frappe-ui doesn't have generates no CSS, so the element keeps the browser's
// default (white) in both themes. This happened when frappe-ui 1.0 renamed surface-white to surface-base.
it("uses only colour tokens frappe-ui defines", () => {
	const vars = new Set([...Object.keys(cssVariables.light), ...Object.keys(cssVariables.dark)]);
	const root = join(__dirname, "..");
	const unknown = new Set<string>();
	for (const file of readdirSync(root, { recursive: true }) as string[]) {
		if (!/\.(vue|ts)$/.test(file)) continue;
		const source = readFileSync(join(root, file), "utf8");
		for (const [, token] of source.matchAll(
			/\b(?:bg|text|border(?:-[lrtbxy])?|ring|divide|placeholder)-((?:surface|ink|outline)-[a-z0-9-]+)/g,
		)) {
			if (!vars.has(`--${token}`)) unknown.add(`${file}: ${token}`);
		}
	}
	expect([...unknown]).toEqual([]);
});

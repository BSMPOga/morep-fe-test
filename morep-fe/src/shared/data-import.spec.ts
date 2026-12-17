import { describe, expect, it } from "vitest";
import { csvLine, csvLines, importOptionsSchema } from "./data-import";

describe("data import", () => {
	it("reads CSV lines with their sheet row numbers", () => {
		const text = '﻿name,notes\r\nA,"one, two"\r\n\r\nB,"line\nbreak ""quoted"""\nC,';
		expect(csvLines(text)).toEqual([
			{ row: 1, values: ["name", "notes"] },
			{ row: 2, values: ["A", "one, two"] },
			{ row: 4, values: ["B", 'line\nbreak "quoted"'] },
			{ row: 6, values: ["C", ""] },
		]);
	});

	it("writes CSV lines that read back the same", () => {
		const values = ["plain", "a,b", 'say "hi"', "two\nlines"];
		expect(csvLines(csvLine(values))[0].values).toEqual(values);
	});

	it("reads the multipart options", () => {
		expect(importOptionsSchema.parse({})).toEqual({
			importType: "Insert New Records",
			submitAfterImport: false,
		});
		expect(importOptionsSchema.parse({ submitAfterImport: "true" }).submitAfterImport).toBe(true);
		expect(importOptionsSchema.safeParse({ importType: "Delete" }).success).toBe(false);
	});
});

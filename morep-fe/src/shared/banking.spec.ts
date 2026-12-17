import { describe, expect, it } from "vitest";
import { parseCsv } from "./banking";

describe("bank statement CSV", () => {
	it("reads quoted fields, commas inside quotes and CRLF lines, keyed by lower-case header", () => {
		const rows = parseCsv(
			'Date,Description,Deposit,Withdrawal\r\n2026-11-01,"Rent, November",,1200\r\n2026-11-02,"Say ""hi""",50,\r\n\r\n',
		);
		expect(rows).toEqual([
			{ date: "2026-11-01", description: "Rent, November", deposit: "", withdrawal: "1200" },
			{ date: "2026-11-02", description: 'Say "hi"', deposit: "50", withdrawal: "" },
		]);
	});
});

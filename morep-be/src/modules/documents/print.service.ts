import { BusinessRuleException } from "../../common/errors";
import { Injectable } from "@nestjs/common";
import puppeteer from "puppeteer-core";
import { DataSource } from "typeorm";
import { env } from "../../config/env";
import { Document } from "../platform/entities/document.entity";

const STATUS = ["Draft", "Submitted", "Cancelled"];
const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

// Print formats. Each doctype has its own table. Output is plain HTML, so it prints the same everywhere.
@Injectable()
export class PrintService {
	constructor(private readonly dataSource: DataSource) {}

	async html(doc: Document): Promise<string> {
		const header = `<h1>${escape(doc.doctype)} ${escape(doc.name)}</h1>
<p class="status">${STATUS[doc.docstatus] ?? ""}${doc.amendedFrom ? ` · amends ${escape(doc.amendedFrom)}` : ""}</p>`;
		return `<!doctype html><html><head><meta charset="utf-8"><style>
body { font-family: Inter, Arial, sans-serif; color: #171717; font-size: 12px; margin: 32px; }
h1 { font-size: 20px; margin: 0 0 4px; } .status { color: #525252; margin: 0 0 16px; }
table { width: 100%; border-collapse: collapse; } th, td { border-bottom: 1px solid #e2e2e2; padding: 6px; text-align: left; }
th { color: #525252; font-weight: 600; } .num { text-align: right; font-variant-numeric: tabular-nums; }
</style></head><body>${header}${this.body(doc, await this.names(doc))}</body></html>`;
	}

	async pdf(html: string): Promise<Buffer> {
		if (!env.PDF_CHROME_PATH) {
			throw new BusinessRuleException("PDF printing is not configured");
		}
		const browser = await puppeteer.launch({
			executablePath: env.PDF_CHROME_PATH,
			headless: true,
			args: ["--no-sandbox", "--disable-dev-shm-usage"],
		});
		try {
			const page = await browser.newPage();
			await page.setContent(html, { waitUntil: "domcontentloaded" });
			return Buffer.from(await page.pdf({ format: "A4", printBackground: true }));
		} finally {
			await browser.close();
		}
	}

	private body(doc: Document, names: Map<string, string>): string {
		const nameOf = (id: string) => escape(names.get(id) ?? id);
		if (!doc.payload) {
			return "<p>No lines yet.</p>";
		}
		if (Array.isArray(doc.payload.items)) return this.itemsBody(doc.payload, nameOf);
		if (doc.doctype === "Journal Entry") {
			const body = doc.payload as Record<string, string> & { lines: Record<string, string>[] };
			const rows = body.lines
				.map(
					(line) =>
						`<tr><td>${nameOf(line.accountId)}</td><td>${line.partyId ? nameOf(line.partyId) : ""}</td><td class="num">${escape(String(line.debit))}</td><td class="num">${escape(String(line.credit))}</td></tr>`,
				)
				.join("");
			return `<p>Posting date ${escape(String(body.postingDate))} · ${escape(body.voucherType ?? "Journal Entry")}</p>
<table><thead><tr><th>Account</th><th>Party</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>${rows}</tbody></table>`;
		}
		return "<p>No lines yet.</p>";
	}

	// A document with items (buying, selling, stock): its party, items, taxes and totals. Quantities and money as stored.
	private itemsBody(body: Record<string, unknown>, nameOf: (id: string) => string): string {
		const value = (key: string, from: Record<string, unknown> = body) => escape(String(from[key] ?? ""));
		const items = (body.items as Record<string, unknown>[])
			.map(
				(row) =>
					`<tr><td>${nameOf(String(row.itemId))}</td><td class="num">${value("qty", row)}</td><td class="num">${value("rate", row)}</td><td class="num">${value("amount", row)}</td></tr>`,
			)
			.join("");
		const taxes = ((body.taxes ?? []) as Record<string, unknown>[])
			.map(
				(row) =>
					`<tr><td colspan="3">${nameOf(String(row.accountHeadId))}</td><td class="num">${value("taxAmount", row)}</td></tr>`,
			)
			.join("");
		const party = body.supplierId
			? `<p>Supplier ${nameOf(String(body.supplierId))}</p>`
			: body.customerId
				? `<p>Customer ${nameOf(String(body.customerId))}</p>`
				: "";
		const totals =
			body.grandTotal === undefined
				? ""
				: `<tr><th colspan="3">Grand Total (${value("currency")})</th><th class="num">${value("grandTotal")}</th></tr>`;
		return `${party}<table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead><tbody>${items}${taxes}${totals}</tbody></table>`;
	}

	// The current names of the accounts, items, warehouses and supplier the body links to.
	private async names(doc: Document): Promise<Map<string, string>> {
		const lines: Record<string, unknown>[] = [
			...((doc.payload?.lines ?? []) as Record<string, unknown>[]),
			...((doc.payload?.items ?? []) as Record<string, unknown>[]),
			...((doc.payload?.taxes ?? []) as Record<string, unknown>[]).map((row) => ({
				accountId: row.accountHeadId,
			})),
		];
		const ids = [
			...lines.flatMap((line) => [line.accountId, line.itemId, line.warehouseId, line.partyId]),
			doc.payload?.supplierId,
			doc.payload?.customerId,
		].filter(Boolean);
		if (ids.length === 0) return new Map();
		const rows: { id: string; name: string }[] = await this.dataSource.query(
			`SELECT id, name FROM accounts WHERE "companyId" = $1 AND id = ANY($2::uuid[])
			 UNION ALL SELECT id, name FROM items WHERE "companyId" = $1 AND id = ANY($2::uuid[])
			 UNION ALL SELECT id, name FROM warehouses WHERE "companyId" = $1 AND id = ANY($2::uuid[])
			 UNION ALL SELECT id, name FROM suppliers WHERE "companyId" = $1 AND id = ANY($2::uuid[])
			 UNION ALL SELECT id, name FROM customers WHERE "companyId" = $1 AND id = ANY($2::uuid[])`,
			[doc.companyId, ids],
		);
		return new Map(rows.map((row) => [row.id, row.name]));
	}
}

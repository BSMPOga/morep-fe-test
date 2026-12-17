import { Injectable } from "@nestjs/common";
import type { OutstandingVoucher } from "../../shared";
import Decimal from "decimal.js";
import { EntityManager } from "typeorm";
import { BusinessRuleException } from "../../common/errors";

// The party ledger: every receivable or payable GL row (it carries its customer or supplier and the voucher it is
// against, or none for its own voucher) plus the allocations of submitted payment reconciliations, which move an
// amount from a payment to an invoice without touching the GL. Amounts are signed so that positive is owed: debit −
// credit for a customer, credit − debit for a supplier. $1 is the company.
export const PARTY_LEDGER = `
	SELECT g."postingDate"::text AS "postingDate", g."voucherType", g."voucherNo",
		COALESCE(g."againstVoucherType", g."voucherType") AS "againstType",
		COALESCE(g."againstVoucherNo", g."voucherNo") AS "againstNo",
		CASE WHEN g."customerId" IS NOT NULL THEN 'Customer' ELSE 'Supplier' END AS "partyType",
		COALESCE(g."customerId", g."supplierId") AS "partyId", g."accountId",
		CASE WHEN g."customerId" IS NOT NULL THEN g.debit - g.credit ELSE g.credit - g.debit END AS amount
	FROM gl_entries g
	WHERE g."companyId" = $1 AND (g."customerId" IS NOT NULL OR g."supplierId" IS NOT NULL)
	UNION ALL
	SELECT r."postingDate"::text, 'Payment Reconciliation', d.name, side.type, side.name, r."partyType", r."partyId",
		r."accountId", side.amount
	FROM payment_reconciliation_allocations a
	JOIN payment_reconciliations r ON r.id = a."parentId"
	JOIN documents d ON d.id = r.id AND d.docstatus = 1
	JOIN documents pay ON pay.id = a."referenceId"
	JOIN documents inv ON inv.id = a."invoiceId"
	CROSS JOIN LATERAL (VALUES (a."referenceType", pay.name, a."allocatedAmount"),
		(a."invoiceType", inv.name, -a."allocatedAmount")) AS side(type, name, amount)
	WHERE a."companyId" = $1`;

// Invoices keep their outstanding amount on the header, for lists and statuses.
const CACHED: Record<string, string> = {
	"Sales Invoice": "sales_invoices",
	"Purchase Invoice": "purchase_invoices",
};

export interface VoucherRef {
	type: string;
	name: string;
}

const invalid = (message: string) => new BusinessRuleException(message);

@Injectable()
export class PartyLedgerService {
	// What is still owed on a voucher (negative: paid ahead or credited), for one party and account when given.
	async outstanding(
		m: EntityManager,
		companyId: string,
		ref: VoucherRef,
		party?: { partyId: string; accountId: string },
	): Promise<Decimal> {
		const [row] = await m.query(
			`SELECT COALESCE(SUM(amount), 0)::text AS total FROM (${PARTY_LEDGER}) l
			 WHERE "againstType" = $2 AND "againstNo" = $3
			 AND ($4::uuid IS NULL OR ("partyId" = $4 AND "accountId" = $5))`,
			[companyId, ref.type, ref.name, party?.partyId ?? null, party?.accountId ?? null],
		);
		return new Decimal(row.total);
	}

	// The party's vouchers with something outstanding, oldest first: what a payment or a reconciliation can allocate.
	async vouchers(
		m: EntityManager,
		companyId: string,
		partyType: string,
		partyId: string,
		accountId?: string | null,
	): Promise<OutstandingVoucher[]> {
		const rows: (OutstandingVoucher & { outstanding: string })[] = await m.query(
			`SELECT l."againstType" AS "voucherType", d.id AS "voucherId", l."againstNo" AS "voucherNo",
				MIN(l."postingDate") AS "postingDate",
				COALESCE(si."dueDate", pi."dueDate")::text AS "dueDate", SUM(l.amount)::text AS outstanding
			 FROM (${PARTY_LEDGER}) l
			 JOIN documents d ON d."companyId" = $1 AND d.doctype = l."againstType" AND d.name = l."againstNo"
			 LEFT JOIN sales_invoices si ON si.id = d.id
			 LEFT JOIN purchase_invoices pi ON pi.id = d.id
			 WHERE l."partyType" = $2 AND l."partyId" = $3 AND ($4::uuid IS NULL OR l."accountId" = $4)
			 GROUP BY l."againstType", d.id, l."againstNo", si."dueDate", pi."dueDate"
			 HAVING SUM(l.amount) <> 0
			 ORDER BY MIN(l."postingDate"), l."againstNo"`,
			[companyId, partyType, partyId, accountId ?? null],
		);
		return rows.map((row) => ({ ...row, outstanding: new Decimal(row.outstanding).toString() }));
	}

	// Writes the ledger's outstanding amount onto invoice headers, after anything posts against them.
	async refresh(m: EntityManager, companyId: string, refs: VoucherRef[]) {
		for (const ref of refs) {
			const table = CACHED[ref.type];
			if (!table) continue;
			const total = await this.outstanding(m, companyId, ref);
			await m.query(
				`UPDATE ${table} t SET "outstandingAmount" = $3 FROM documents d
				 WHERE d.id = t.id AND d."companyId" = $1 AND d.name = $2`,
				[companyId, ref.name, total.toString()],
			);
		}
	}

	// Refuses to cancel a voucher that another submitted voucher still allocates against (ERPNext with "Unlink
	// Payment on Cancellation of Invoice" off).
	async assertNotAllocated(m: EntityManager, companyId: string, ref: VoucherRef) {
		const [other] = await m.query(
			`SELECT "voucherType", "voucherNo" FROM (${PARTY_LEDGER}) l
			 WHERE "againstType" = $2 AND "againstNo" = $3 AND "voucherNo" <> $3
			 GROUP BY "voucherType", "voucherNo" HAVING SUM(amount) <> 0 LIMIT 1`,
			[companyId, ref.type, ref.name],
		);
		if (other) {
			throw invalid(
				`Cannot cancel ${ref.type} ${ref.name}: ${other.voucherType} ${other.voucherNo} is allocated against it. Cancel ${other.voucherNo} first.`,
			);
		}
	}
}

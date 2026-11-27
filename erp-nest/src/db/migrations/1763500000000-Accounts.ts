import { MigrationInterface, QueryRunner } from "typeorm";

// Accounts: journal entries in typed tables (with parties and references), payment entries, payment reconciliations
// and period closing vouchers. Existing journal entries move out of the payload column, and invoices' outstanding
// amounts become the company-currency amount the party ledger gives.

export class Accounts1763500000000 implements MigrationInterface {
	name = "Accounts1763500000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "journal_entries" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "postingDate" date NOT NULL, "voucherType" character varying NOT NULL, "chequeNo" character varying, "chequeDate" date, "userRemark" text, "isOpening" boolean NOT NULL DEFAULT false, "totalDebit" numeric(18,4) NOT NULL, "totalCredit" numeric(18,4) NOT NULL, CONSTRAINT "PK_a70368e64230434457c8d007ab3" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE TABLE "journal_entry_lines" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "accountId" uuid NOT NULL, "costCenterId" uuid, "partyType" character varying, "partyId" uuid, "debit" numeric(18,4) NOT NULL, "credit" numeric(18,4) NOT NULL, "referenceType" character varying, "referenceId" uuid, CONSTRAINT "PK_b2f60e3664cd9803a829fb61aa4" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_journal_entry_lines_company_reference" ON "journal_entry_lines" ("companyId", "referenceId") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_journal_entry_lines_company_parent" ON "journal_entry_lines" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "payment_entries" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "paymentType" character varying NOT NULL, "postingDate" date NOT NULL, "partyType" character varying, "partyId" uuid, "paidFromId" uuid NOT NULL, "paidToId" uuid NOT NULL, "paidAmount" numeric(18,4) NOT NULL, "referenceNo" character varying, "referenceDate" date, "remarks" text, "totalAllocatedAmount" numeric(18,4) NOT NULL, "totalDeductions" numeric(18,4) NOT NULL, "unallocatedAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_a1b5022740c16922fe87a8fef81" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_payment_entries_company_party" ON "payment_entries" ("companyId", "partyId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "payment_entry_references" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "referenceType" character varying NOT NULL, "referenceId" uuid NOT NULL, "outstandingAmount" numeric(18,4) NOT NULL, "allocatedAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_ec3b1ce45478737a75f6f73c4a8" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_payment_entry_references_company_reference" ON "payment_entry_references" ("companyId", "referenceId") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_payment_entry_references_company_parent" ON "payment_entry_references" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "payment_entry_deductions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "accountId" uuid NOT NULL, "costCenterId" uuid, "amount" numeric(18,4) NOT NULL, CONSTRAINT "PK_c7862d8263d7844c2cef23df444" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_payment_entry_deductions_company_parent" ON "payment_entry_deductions" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "payment_reconciliations" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "partyType" character varying NOT NULL, "partyId" uuid NOT NULL, "accountId" uuid NOT NULL, "postingDate" date NOT NULL, CONSTRAINT "PK_8b481788e2b9eeb69bc4abea05f" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE TABLE "payment_reconciliation_allocations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "referenceType" character varying NOT NULL, "referenceId" uuid NOT NULL, "invoiceType" character varying NOT NULL, "invoiceId" uuid NOT NULL, "allocatedAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_e66baac6c31595d8541d160bc5f" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_payment_reconciliation_allocations_company_parent" ON "payment_reconciliation_allocations" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "period_closing_vouchers" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "fiscalYearId" uuid NOT NULL, "periodStartDate" date NOT NULL, "periodEndDate" date NOT NULL, "closingAccountHeadId" uuid NOT NULL, "remarks" text, CONSTRAINT "PK_0f005991ade453fd088671be65c" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`ALTER TABLE "journal_entries" ADD CONSTRAINT "FK_a70368e64230434457c8d007ab3" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "FK_b59b41825b524a50fd2cdd9c883" FOREIGN KEY ("parentId") REFERENCES "journal_entries"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "FK_34d5d6a407b7724da2e2766b15e" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "FK_fdd940ec112f0f00318fdbc91f3" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "FK_5f5cc8a0950a492999bc3e2ed06" FOREIGN KEY ("referenceId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entries" ADD CONSTRAINT "FK_a1b5022740c16922fe87a8fef81" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entries" ADD CONSTRAINT "FK_72da84b28760d090829da5e6436" FOREIGN KEY ("paidFromId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entries" ADD CONSTRAINT "FK_07154ef858fc700a86a9e631e47" FOREIGN KEY ("paidToId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entry_references" ADD CONSTRAINT "FK_f47a9ea804690f240c88f0c3c13" FOREIGN KEY ("parentId") REFERENCES "payment_entries"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entry_references" ADD CONSTRAINT "FK_bc25073edd1b2e8f8ef226aa3b2" FOREIGN KEY ("referenceId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entry_deductions" ADD CONSTRAINT "FK_cf1ec4aa2770dbec05728f14bef" FOREIGN KEY ("parentId") REFERENCES "payment_entries"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entry_deductions" ADD CONSTRAINT "FK_b742a559827aea0d58d2705f85f" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entry_deductions" ADD CONSTRAINT "FK_f62851705f1ed488c434bfc5dd0" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_reconciliations" ADD CONSTRAINT "FK_8b481788e2b9eeb69bc4abea05f" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_reconciliations" ADD CONSTRAINT "FK_02f7367ca42296bb921a0ec70ae" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_reconciliation_allocations" ADD CONSTRAINT "FK_25f119b24b5a58c7c4bd2b4fdba" FOREIGN KEY ("parentId") REFERENCES "payment_reconciliations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_reconciliation_allocations" ADD CONSTRAINT "FK_41c86c9355a17e612db7fe22894" FOREIGN KEY ("referenceId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_reconciliation_allocations" ADD CONSTRAINT "FK_01967382ea9b5e33e3660b20426" FOREIGN KEY ("invoiceId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "period_closing_vouchers" ADD CONSTRAINT "FK_0f005991ade453fd088671be65c" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "period_closing_vouchers" ADD CONSTRAINT "FK_751ad97fb094104d9b774a45030" FOREIGN KEY ("fiscalYearId") REFERENCES "fiscal_years"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "period_closing_vouchers" ADD CONSTRAINT "FK_4ebd1a7672a977c3b239b5da91e" FOREIGN KEY ("closingAccountHeadId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_journal_entries_company_date" ON "journal_entries" ("companyId", "postingDate") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_payment_reconciliations_company_party" ON "payment_reconciliations" ("companyId", "partyId") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_period_closing_vouchers_company_end" ON "period_closing_vouchers" ("companyId", "periodEndDate") `,
		);
		// Journal entries move from the payload column into their tables (rows keep their order).
		await queryRunner.query(`INSERT INTO journal_entries (id, "companyId", "postingDate", "voucherType", "userRemark", "isOpening", "totalDebit", "totalCredit")
            SELECT d.id, d."companyId", (d.payload->>'postingDate')::date, COALESCE(d.payload->>'voucherType', 'Journal Entry'),
                d.payload->>'userRemark', false,
                COALESCE((SELECT SUM((l->>'debit')::numeric) FROM jsonb_array_elements(d.payload->'lines') l), 0),
                COALESCE((SELECT SUM((l->>'credit')::numeric) FROM jsonb_array_elements(d.payload->'lines') l), 0)
            FROM documents d WHERE d.doctype = 'Journal Entry' AND d.payload ? 'postingDate'`);
		await queryRunner.query(`INSERT INTO journal_entry_lines ("companyId", "parentId", idx, "accountId", "costCenterId", debit, credit)
            SELECT d."companyId", d.id, l.ord, (l.v->>'accountId')::uuid, NULLIF(l.v->>'costCenterId', '')::uuid,
                COALESCE((l.v->>'debit')::numeric, 0), COALESCE((l.v->>'credit')::numeric, 0)
            FROM documents d CROSS JOIN LATERAL jsonb_array_elements(d.payload->'lines') WITH ORDINALITY AS l(v, ord)
            WHERE d.doctype = 'Journal Entry' AND d.payload ? 'postingDate'
            AND EXISTS (SELECT 1 FROM accounts a WHERE a.id::text = l.v->>'accountId')`);
		await queryRunner.query(
			`UPDATE documents SET payload = NULL WHERE doctype = 'Journal Entry' AND id IN (SELECT id FROM journal_entries)`,
		);
		// Outstanding amounts are in the company currency, from the party ledger once submitted.
		for (const [table, party, sign] of [
			["sales_invoices", "customerId", "g.debit - g.credit"],
			["purchase_invoices", "supplierId", "g.credit - g.debit"],
		]) {
			const doctype = table === "sales_invoices" ? "Sales Invoice" : "Purchase Invoice";
			await queryRunner.query(`UPDATE ${table} t SET "outstandingAmount" = COALESCE((SELECT SUM(${sign}) FROM gl_entries g
                WHERE g."companyId" = d."companyId" AND g."${party}" IS NOT NULL
                AND COALESCE(g."againstVoucherType", g."voucherType") = '${doctype}' AND COALESCE(g."againstVoucherNo", g."voucherNo") = d.name), 0)
                FROM documents d WHERE d.id = t.id AND d.docstatus > 0`);
			await queryRunner.query(`UPDATE ${table} t SET "outstandingAmount" = CASE WHEN t."isReturn" AND t."returnAgainstId" IS NOT NULL THEN 0
                WHEN t."roundingAdjustment" = 0 OR t."roundedTotal" = 0 THEN t."baseGrandTotal" ELSE t."baseRoundedTotal" END
                FROM documents d WHERE d.id = t.id AND d.docstatus = 0`);
		}
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		// Journal entries go back to the payload column.
		await queryRunner.query(`UPDATE documents d SET payload = jsonb_build_object('postingDate', j."postingDate"::text,
            'currency', c.currency, 'voucherType', j."voucherType", 'userRemark', j."userRemark",
            'lines', (SELECT jsonb_agg(jsonb_build_object('accountId', l."accountId", 'costCenterId', l."costCenterId",
                'debit', l.debit::text, 'credit', l.credit::text) ORDER BY l.idx) FROM journal_entry_lines l WHERE l."parentId" = j.id))
            FROM journal_entries j JOIN companies c ON c.id = j."companyId" WHERE d.id = j.id`);
		await queryRunner.query(`DROP INDEX "public"."IDX_period_closing_vouchers_company_end"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_payment_reconciliations_company_party"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_journal_entries_company_date"`);
		await queryRunner.query(
			`ALTER TABLE "period_closing_vouchers" DROP CONSTRAINT "FK_4ebd1a7672a977c3b239b5da91e"`,
		);
		await queryRunner.query(
			`ALTER TABLE "period_closing_vouchers" DROP CONSTRAINT "FK_751ad97fb094104d9b774a45030"`,
		);
		await queryRunner.query(
			`ALTER TABLE "period_closing_vouchers" DROP CONSTRAINT "FK_0f005991ade453fd088671be65c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_reconciliation_allocations" DROP CONSTRAINT "FK_01967382ea9b5e33e3660b20426"`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_reconciliation_allocations" DROP CONSTRAINT "FK_41c86c9355a17e612db7fe22894"`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_reconciliation_allocations" DROP CONSTRAINT "FK_25f119b24b5a58c7c4bd2b4fdba"`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_reconciliations" DROP CONSTRAINT "FK_02f7367ca42296bb921a0ec70ae"`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_reconciliations" DROP CONSTRAINT "FK_8b481788e2b9eeb69bc4abea05f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entry_deductions" DROP CONSTRAINT "FK_f62851705f1ed488c434bfc5dd0"`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entry_deductions" DROP CONSTRAINT "FK_b742a559827aea0d58d2705f85f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entry_deductions" DROP CONSTRAINT "FK_cf1ec4aa2770dbec05728f14bef"`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entry_references" DROP CONSTRAINT "FK_bc25073edd1b2e8f8ef226aa3b2"`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entry_references" DROP CONSTRAINT "FK_f47a9ea804690f240c88f0c3c13"`,
		);
		await queryRunner.query(`ALTER TABLE "payment_entries" DROP CONSTRAINT "FK_07154ef858fc700a86a9e631e47"`);
		await queryRunner.query(`ALTER TABLE "payment_entries" DROP CONSTRAINT "FK_72da84b28760d090829da5e6436"`);
		await queryRunner.query(`ALTER TABLE "payment_entries" DROP CONSTRAINT "FK_a1b5022740c16922fe87a8fef81"`);
		await queryRunner.query(
			`ALTER TABLE "journal_entry_lines" DROP CONSTRAINT "FK_5f5cc8a0950a492999bc3e2ed06"`,
		);
		await queryRunner.query(
			`ALTER TABLE "journal_entry_lines" DROP CONSTRAINT "FK_fdd940ec112f0f00318fdbc91f3"`,
		);
		await queryRunner.query(
			`ALTER TABLE "journal_entry_lines" DROP CONSTRAINT "FK_34d5d6a407b7724da2e2766b15e"`,
		);
		await queryRunner.query(
			`ALTER TABLE "journal_entry_lines" DROP CONSTRAINT "FK_b59b41825b524a50fd2cdd9c883"`,
		);
		await queryRunner.query(`ALTER TABLE "journal_entries" DROP CONSTRAINT "FK_a70368e64230434457c8d007ab3"`);
		await queryRunner.query(`DROP TABLE "period_closing_vouchers"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_payment_reconciliation_allocations_company_parent"`);
		await queryRunner.query(`DROP TABLE "payment_reconciliation_allocations"`);
		await queryRunner.query(`DROP TABLE "payment_reconciliations"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_payment_entry_deductions_company_parent"`);
		await queryRunner.query(`DROP TABLE "payment_entry_deductions"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_payment_entry_references_company_parent"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_payment_entry_references_company_reference"`);
		await queryRunner.query(`DROP TABLE "payment_entry_references"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_payment_entries_company_party"`);
		await queryRunner.query(`DROP TABLE "payment_entries"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_journal_entry_lines_company_parent"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_journal_entry_lines_company_reference"`);
		await queryRunner.query(`DROP TABLE "journal_entry_lines"`);
		await queryRunner.query(`DROP TABLE "journal_entries"`);
	}
}

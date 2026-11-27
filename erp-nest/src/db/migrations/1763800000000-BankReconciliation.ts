import { MigrationInterface, QueryRunner } from "typeorm";

// Bank reconciliation: Bank and Bank Account masters, bank transactions (statement lines) matched with payment and
// journal entries, and a clearance date on payment and journal entries.

export class BankReconciliation1763800000000 implements MigrationInterface {
	name = "BankReconciliation1763800000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "banks" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "swiftNumber" character varying, CONSTRAINT "PK_3975b5f684ec241e3901db62d77" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_banks_company_name" ON "banks" ("companyId", "name") `);
		await queryRunner.query(
			`CREATE TABLE "bank_accounts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "accountName" character varying NOT NULL, "bankId" uuid NOT NULL, "accountId" uuid NOT NULL, "bankAccountNo" character varying, "iban" character varying, "isDefault" boolean NOT NULL DEFAULT false, "disabled" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_c872de764f2038224a013ff25ed" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_bank_accounts_company_account" ON "bank_accounts" ("companyId", "accountId") `,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_bank_accounts_company_name" ON "bank_accounts" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "bank_transactions" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "date" date NOT NULL, "bankAccountId" uuid NOT NULL, "deposit" numeric(18,4) NOT NULL, "withdrawal" numeric(18,4) NOT NULL, "currency" character varying(3) NOT NULL, "description" text, "referenceNumber" character varying, "transactionId" character varying, "allocatedAmount" numeric(18,4) NOT NULL, "unallocatedAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_123cc87304eefb2c497b4acdd10" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_bank_transactions_company_account_date" ON "bank_transactions" ("companyId", "bankAccountId", "date") `,
		);
		await queryRunner.query(
			`CREATE TABLE "bank_transaction_payments" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "paymentDocument" character varying NOT NULL, "paymentEntryId" uuid NOT NULL, "allocatedAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_53b0d58b494ecb7e7072c9f808a" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_bank_transaction_payments_company_voucher" ON "bank_transaction_payments" ("companyId", "paymentEntryId") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_bank_transaction_payments_company_parent" ON "bank_transaction_payments" ("companyId", "parentId") `,
		);
		await queryRunner.query(`ALTER TABLE "journal_entries" ADD "clearanceDate" date`);
		await queryRunner.query(`ALTER TABLE "payment_entries" ADD "clearanceDate" date`);
		await queryRunner.query(
			`ALTER TABLE "bank_accounts" ADD CONSTRAINT "FK_035eb050177e044a6404e33301c" FOREIGN KEY ("bankId") REFERENCES "banks"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bank_accounts" ADD CONSTRAINT "FK_bf97ed64ce3918211d645a39af3" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bank_transactions" ADD CONSTRAINT "FK_123cc87304eefb2c497b4acdd10" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bank_transactions" ADD CONSTRAINT "FK_f7d7bcc72513c16a8b903d6638b" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bank_transaction_payments" ADD CONSTRAINT "FK_2e1caa19ec74ad58c90afaf175e" FOREIGN KEY ("parentId") REFERENCES "bank_transactions"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bank_transaction_payments" ADD CONSTRAINT "FK_53115d821cd6b8389cbcc213c13" FOREIGN KEY ("paymentEntryId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "bank_transaction_payments" DROP CONSTRAINT "FK_53115d821cd6b8389cbcc213c13"`,
		);
		await queryRunner.query(
			`ALTER TABLE "bank_transaction_payments" DROP CONSTRAINT "FK_2e1caa19ec74ad58c90afaf175e"`,
		);
		await queryRunner.query(
			`ALTER TABLE "bank_transactions" DROP CONSTRAINT "FK_f7d7bcc72513c16a8b903d6638b"`,
		);
		await queryRunner.query(
			`ALTER TABLE "bank_transactions" DROP CONSTRAINT "FK_123cc87304eefb2c497b4acdd10"`,
		);
		await queryRunner.query(`ALTER TABLE "bank_accounts" DROP CONSTRAINT "FK_bf97ed64ce3918211d645a39af3"`);
		await queryRunner.query(`ALTER TABLE "bank_accounts" DROP CONSTRAINT "FK_035eb050177e044a6404e33301c"`);
		await queryRunner.query(`ALTER TABLE "payment_entries" DROP COLUMN "clearanceDate"`);
		await queryRunner.query(`ALTER TABLE "journal_entries" DROP COLUMN "clearanceDate"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_bank_transaction_payments_company_parent"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_bank_transaction_payments_company_voucher"`);
		await queryRunner.query(`DROP TABLE "bank_transaction_payments"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_bank_transactions_company_account_date"`);
		await queryRunner.query(`DROP TABLE "bank_transactions"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_bank_accounts_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_bank_accounts_company_account"`);
		await queryRunner.query(`DROP TABLE "bank_accounts"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_banks_company_name"`);
		await queryRunner.query(`DROP TABLE "banks"`);
	}
}

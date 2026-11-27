import { MigrationInterface, QueryRunner } from "typeorm";

export class Core1761900000000 implements MigrationInterface {
	name = "Core1761900000000";

	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`CREATE TABLE "companies" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"name" character varying NOT NULL,
			"country" character varying(2) NOT NULL,
			"currency" character varying(3) NOT NULL,
			"plan" character varying NOT NULL DEFAULT 'free',
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "UQ_companies_name" UNIQUE ("name"),
			CONSTRAINT "PK_companies" PRIMARY KEY ("id"))`);

		await queryRunner.query(`CREATE TABLE "users" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"email" character varying NOT NULL,
			"passwordHash" character varying NOT NULL,
			"role" character varying NOT NULL DEFAULT 'user',
			"emailVerifiedAt" TIMESTAMP WITH TIME ZONE,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_users" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE INDEX "IDX_users_companyId" ON "users" ("companyId")`);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_users_email" ON "users" ("email")`);

		await queryRunner.query(`CREATE TABLE "refresh_tokens" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"userId" uuid NOT NULL,
			"tokenHash" character varying NOT NULL,
			"expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
			"revokedAt" TIMESTAMP WITH TIME ZONE,
			CONSTRAINT "PK_refresh_tokens" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE INDEX "IDX_refresh_tokens_companyId" ON "refresh_tokens" ("companyId")`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_refresh_tokens_tokenHash" ON "refresh_tokens" ("tokenHash")`,
		);

		await queryRunner.query(`CREATE TABLE "naming_series" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"key" character varying NOT NULL,
			"currentValue" integer NOT NULL DEFAULT 0,
			CONSTRAINT "PK_naming_series" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_naming_series_companyId_key" ON "naming_series" ("companyId", "key")`,
		);

		await queryRunner.query(`CREATE TABLE "gl_entries" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"voucherNo" character varying NOT NULL,
			"voucherType" character varying NOT NULL,
			"accountCode" character varying NOT NULL,
			"postingDate" date NOT NULL,
			"debit" numeric(18,4) NOT NULL,
			"credit" numeric(18,4) NOT NULL,
			"currency" character varying(3) NOT NULL,
			"isReversal" boolean NOT NULL DEFAULT false,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_gl_entries" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE INDEX "IDX_gl_entries_companyId" ON "gl_entries" ("companyId")`);
		await queryRunner.query(`CREATE INDEX "IDX_gl_entries_voucherNo" ON "gl_entries" ("voucherNo")`);

		// Append-only ledger: the database itself rejects UPDATE and DELETE, for every role.
		await queryRunner.query(`CREATE FUNCTION "gl_entries_block_change"() RETURNS trigger AS $$
			BEGIN RAISE EXCEPTION 'gl_entries is append-only'; END; $$ LANGUAGE plpgsql`);
		await queryRunner.query(`CREATE TRIGGER "gl_entries_append_only" BEFORE UPDATE OR DELETE ON "gl_entries"
			FOR EACH ROW EXECUTE FUNCTION "gl_entries_block_change"()`);

		// The app role gets data access only. It cannot change DDL or bypass the ledger trigger.
		await queryRunner.query(`GRANT USAGE ON SCHEMA public TO erp_app`);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
		await queryRunner.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_app`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DROP TRIGGER "gl_entries_append_only" ON "gl_entries"`);
		await queryRunner.query(`DROP FUNCTION "gl_entries_block_change"()`);
		await queryRunner.query(`DROP TABLE "gl_entries"`);
		await queryRunner.query(`DROP TABLE "naming_series"`);
		await queryRunner.query(`DROP TABLE "refresh_tokens"`);
		await queryRunner.query(`DROP TABLE "users"`);
		await queryRunner.query(`DROP TABLE "companies"`);
	}
}

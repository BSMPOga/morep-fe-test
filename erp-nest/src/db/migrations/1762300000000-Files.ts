import { MigrationInterface, QueryRunner } from "typeorm";

export class Files1762300000000 implements MigrationInterface {
	name = "Files1762300000000";

	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`CREATE TABLE "files" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"publicId" character varying NOT NULL,
			"resourceType" character varying NOT NULL,
			"version" integer NOT NULL,
			"filename" character varying NOT NULL,
			"mimeType" character varying NOT NULL,
			"size" integer NOT NULL,
			"doctype" character varying,
			"docName" character varying,
			"uploadedBy" uuid,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_files" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE INDEX "IDX_files_companyId" ON "files" ("companyId")`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_files_company_publicId" ON "files" ("companyId", "publicId")`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_files_company_document" ON "files" ("companyId", "doctype", "docName")`,
		);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DROP TABLE "files"`);
	}
}

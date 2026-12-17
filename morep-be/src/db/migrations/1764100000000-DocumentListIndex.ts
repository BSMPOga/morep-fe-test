import { MigrationInterface, QueryRunner } from "typeorm";

// Lists page through a doctype's documents by creation time in the database.

export class DocumentListIndex1764100000000 implements MigrationInterface {
	name = "DocumentListIndex1764100000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE INDEX "IDX_documents_company_doctype_created" ON "documents" ("companyId", "doctype", "createdAt", "id") `,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DROP INDEX "public"."IDX_documents_company_doctype_created"`);
	}
}

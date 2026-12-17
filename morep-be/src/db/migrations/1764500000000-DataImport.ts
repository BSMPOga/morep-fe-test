import { MigrationInterface, QueryRunner } from "typeorm";

export class DataImport1764500000000 implements MigrationInterface {
	name = "DataImport1764500000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "data_imports" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "companyId" uuid NOT NULL, "doctype" character varying NOT NULL, "importType" character varying NOT NULL, "submitAfterImport" boolean NOT NULL DEFAULT false, "fileName" character varying NOT NULL, "status" character varying NOT NULL, "total" integer NOT NULL, "imported" integer NOT NULL, "log" jsonb NOT NULL, "createdById" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_170aea53191b5c89deebf7dec39" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_data_imports_company_created" ON "data_imports" ("companyId", "createdAt") `,
		);
		await queryRunner.query(
			`ALTER TABLE "data_imports" ADD CONSTRAINT "FK_f790cf1dd85d2edafb9cf876897" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "data_imports" DROP CONSTRAINT "FK_f790cf1dd85d2edafb9cf876897"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_data_imports_company_created"`);
		await queryRunner.query(`DROP TABLE "data_imports"`);
	}
}

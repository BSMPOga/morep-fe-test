import { MigrationInterface, QueryRunner } from "typeorm";

export class ReportBuilder1764700000000 implements MigrationInterface {
	name = "ReportBuilder1764700000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "saved_reports" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "reportType" character varying NOT NULL, "referenceDoctype" character varying, "referenceReport" character varying, "settings" jsonb NOT NULL, "roleIds" uuid array NOT NULL DEFAULT '{}', "createdById" uuid, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_ab9983395681688e8d042fbe12e" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_saved_reports_company_name" ON "saved_reports" ("companyId", "name") `,
		);
		await queryRunner.query(
			`ALTER TABLE "saved_reports" ADD CONSTRAINT "FK_dd3632bab2883d5bec46f626c9f" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "saved_reports" DROP CONSTRAINT "FK_dd3632bab2883d5bec46f626c9f"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_saved_reports_company_name"`);
		await queryRunner.query(`DROP TABLE "saved_reports"`);
	}
}

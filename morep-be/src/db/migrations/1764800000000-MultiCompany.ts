import { MigrationInterface, QueryRunner } from "typeorm";

// docs/modules/multi-company.md: a company tree, module toggles, and inherited System Manager roles.
export class MultiCompany1764800000000 implements MigrationInterface {
	name = "MultiCompany1764800000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "companies" ADD "parentCompanyId" uuid`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "disabledModules" text array NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "user_roles" ADD "inherited" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(
			`ALTER TABLE "companies" ADD CONSTRAINT "FK_7d1e43f64edda549264dbc5b4e8" FOREIGN KEY ("parentCompanyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "companies" DROP CONSTRAINT "FK_7d1e43f64edda549264dbc5b4e8"`);
		await queryRunner.query(`ALTER TABLE "user_roles" DROP COLUMN "inherited"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "disabledModules"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "parentCompanyId"`);
	}
}

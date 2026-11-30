import { MigrationInterface, QueryRunner } from "typeorm";

// A supplier's country holds the country's name (as ERPNext's Country link does), not a 2-letter code.
export class SupplierCountryName1762700000000 implements MigrationInterface {
	name = "SupplierCountryName1762700000000";

	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "suppliers" ALTER COLUMN "country" TYPE character varying`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`UPDATE "suppliers" SET "country" = NULL WHERE length("country") > 2`);
		await queryRunner.query(`ALTER TABLE "suppliers" ALTER COLUMN "country" TYPE character varying(2)`);
	}
}

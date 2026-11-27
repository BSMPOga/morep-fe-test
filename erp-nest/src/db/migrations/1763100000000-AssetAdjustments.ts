import { MigrationInterface, QueryRunner } from "typeorm";

// Asset Value Adjustment documents, and each asset's total of submitted adjustments (0 for existing assets).

export class AssetAdjustments1763100000000 implements MigrationInterface {
	name = "AssetAdjustments1763100000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "asset_value_adjustments" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "assetId" uuid NOT NULL, "date" date NOT NULL, "currentAssetValue" numeric(18,4) NOT NULL, "newAssetValue" numeric(18,4) NOT NULL, "differenceAmount" numeric(18,4) NOT NULL, "differenceAccountId" uuid NOT NULL, "costCenterId" uuid, "journalEntry" character varying, CONSTRAINT "PK_711485356644aef428963a6669a" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_value_adjustments_company_asset" ON "asset_value_adjustments" ("companyId", "assetId") `,
		);
		await queryRunner.query(
			`ALTER TABLE "assets" ADD "valueAdjustmentAmount" numeric(18,4) NOT NULL DEFAULT 0`,
		);
		await queryRunner.query(`ALTER TABLE "assets" ALTER COLUMN "valueAdjustmentAmount" DROP DEFAULT`);
		await queryRunner.query(
			`ALTER TABLE "asset_value_adjustments" ADD CONSTRAINT "FK_711485356644aef428963a6669a" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_value_adjustments" ADD CONSTRAINT "FK_5b624733ffeba73ba142fcf454a" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_value_adjustments" ADD CONSTRAINT "FK_63d3b8bd5295c4c0bcf4533c69c" FOREIGN KEY ("differenceAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_value_adjustments" ADD CONSTRAINT "FK_751a8e60b28e6893cd838020e26" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "asset_value_adjustments" DROP CONSTRAINT "FK_751a8e60b28e6893cd838020e26"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_value_adjustments" DROP CONSTRAINT "FK_63d3b8bd5295c4c0bcf4533c69c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_value_adjustments" DROP CONSTRAINT "FK_5b624733ffeba73ba142fcf454a"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_value_adjustments" DROP CONSTRAINT "FK_711485356644aef428963a6669a"`,
		);
		await queryRunner.query(`ALTER TABLE "assets" DROP COLUMN "valueAdjustmentAmount"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_value_adjustments_company_asset"`);
		await queryRunner.query(`DROP TABLE "asset_value_adjustments"`);
	}
}

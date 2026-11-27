import { MigrationInterface, QueryRunner } from "typeorm";

// Assets: asset categories, locations, employees, maintenance teams and plans (masters); assets with their
// depreciation schedules, movements, repairs and maintenance logs (documents); fixed asset items; the asset sold on a
// sales invoice row; and the company's depreciation accounts and cost center. Existing companies get those defaults
// from their seeded accounts, a root location, and ERPNext's asset permissions for Accounts User and Accounts Manager.
export class Assets1763000000000 implements MigrationInterface {
	name = "Assets1763000000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "asset_categories" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "fixedAssetAccountId" uuid NOT NULL, "accumulatedDepreciationAccountId" uuid, "depreciationExpenseAccountId" uuid, "nonDepreciableCategory" boolean NOT NULL DEFAULT false, "depreciationMethod" character varying, "totalNumberOfDepreciations" integer, "frequencyOfDepreciation" integer, CONSTRAINT "PK_d21442187e7b0237566389805a8" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_asset_categories_company_name" ON "asset_categories" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "locations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "parentLocationId" uuid, "isGroup" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_7cc1c9e3853b94816c094825e74" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_locations_company_name" ON "locations" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "employees" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "firstName" character varying NOT NULL, "lastName" character varying, "status" character varying NOT NULL DEFAULT 'Active', "userId" uuid, "designation" character varying, CONSTRAINT "PK_b9535a98350d5b26e7eb0c26af4" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_employees_company_name" ON "employees" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_maintenance_teams" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "maintenanceManagerId" uuid, CONSTRAINT "PK_2efa24610484cba7c1bfd821e2a" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_asset_maintenance_teams_company_name" ON "asset_maintenance_teams" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_maintenance_team_members" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "userId" uuid NOT NULL, "roleId" uuid NOT NULL, CONSTRAINT "PK_ee8c61a195fee72ca1072baecac" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_maintenance_team_members_company_parent" ON "asset_maintenance_team_members" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "assets" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "itemId" uuid NOT NULL, "assetName" character varying NOT NULL, "assetCategoryId" uuid NOT NULL, "locationId" uuid NOT NULL, "custodianId" uuid, "costCenterId" uuid, "purchaseDate" date NOT NULL, "availableForUseDate" date NOT NULL, "isExistingAsset" boolean NOT NULL DEFAULT false, "purchaseInvoiceId" uuid, "purchaseInvoiceItemId" uuid, "netPurchaseAmount" numeric(18,4) NOT NULL, "additionalAssetCost" numeric(18,4) NOT NULL, "openingAccumulatedDepreciation" numeric(18,4) NOT NULL, "openingNumberOfBookedDepreciations" integer NOT NULL DEFAULT '0', "calculateDepreciation" boolean NOT NULL DEFAULT false, "depreciationMethod" character varying, "totalNumberOfDepreciations" integer, "frequencyOfDepreciation" integer, "depreciationStartDate" date, "expectedValueAfterUsefulLife" numeric(18,4) NOT NULL, "rateOfDepreciation" numeric(18,4), "increaseInAssetLife" integer NOT NULL DEFAULT '0', "valueAfterDepreciation" numeric(18,4) NOT NULL, "maintenanceRequired" boolean NOT NULL DEFAULT false, "disposalDate" date, "scrapVoucherNo" character varying, CONSTRAINT "PK_da96729a8b113377cfb6a62439c" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(`CREATE INDEX "IDX_assets_company_item" ON "assets" ("companyId", "itemId") `);
		await queryRunner.query(
			`CREATE TABLE "asset_depreciation_schedules" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "scheduleDate" date NOT NULL, "depreciationAmount" numeric(18,4) NOT NULL, "accumulatedDepreciationAmount" numeric(18,4) NOT NULL, "voucherNo" character varying, CONSTRAINT "PK_277bef37ff9b21dc23902d816a6" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_depreciation_schedules_company_date" ON "asset_depreciation_schedules" ("companyId", "scheduleDate") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_depreciation_schedules_company_parent" ON "asset_depreciation_schedules" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_movements" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "purpose" character varying NOT NULL, "transactionDate" date NOT NULL, CONSTRAINT "PK_f99f755a0dd716f1bad3ff2b313" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_movements_company_date" ON "asset_movements" ("companyId", "transactionDate") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_movement_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "assetId" uuid NOT NULL, "sourceLocationId" uuid, "targetLocationId" uuid, "fromEmployeeId" uuid, "toEmployeeId" uuid, CONSTRAINT "PK_e79ef316e2224cbd6400b465cb8" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_movement_items_company_asset" ON "asset_movement_items" ("companyId", "assetId") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_movement_items_company_parent" ON "asset_movement_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_repairs" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "assetId" uuid NOT NULL, "failureDate" date NOT NULL, "repairStatus" character varying NOT NULL DEFAULT 'Pending', "completionDate" date, "description" text, "actionsPerformed" text, "costCenterId" uuid, "capitalizeRepairCost" boolean NOT NULL DEFAULT false, "increaseInAssetLife" integer NOT NULL DEFAULT '0', "repairCost" numeric(18,4) NOT NULL, CONSTRAINT "PK_3ea9dc9998ba0c5b0f0cfa255c0" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_repairs_company_asset" ON "asset_repairs" ("companyId", "assetId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_repair_invoices" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "purchaseInvoiceId" uuid NOT NULL, "expenseAccountId" uuid NOT NULL, "repairCost" numeric(18,4) NOT NULL, CONSTRAINT "PK_3aecaec404e40cae524e4f960ba" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_repair_invoices_company_parent" ON "asset_repair_invoices" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_maintenances" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "assetId" uuid NOT NULL, "assetMaintenanceTeamId" uuid NOT NULL, CONSTRAINT "PK_6af14ce16fe98b64069ab12a3d6" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_asset_maintenances_company_asset" ON "asset_maintenances" ("companyId", "assetId") `,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_asset_maintenances_company_name" ON "asset_maintenances" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_maintenance_tasks" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "maintenanceTask" character varying NOT NULL, "maintenanceType" character varying NOT NULL, "maintenanceStatus" character varying NOT NULL, "startDate" date NOT NULL, "endDate" date, "periodicity" character varying NOT NULL, "assignToId" uuid, "nextDueDate" date, "lastCompletionDate" date, "certificateRequired" boolean NOT NULL DEFAULT false, "description" text, CONSTRAINT "PK_cd7bed2bd1600d771b1308f9b11" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_maintenance_tasks_company_parent" ON "asset_maintenance_tasks" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_maintenance_logs" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "assetMaintenanceId" uuid NOT NULL, "taskId" uuid NOT NULL, "assetId" uuid NOT NULL, "dueDate" date, "completionDate" date, "maintenanceStatus" character varying NOT NULL DEFAULT 'Planned', "periodicity" character varying NOT NULL, "actionsPerformed" text, CONSTRAINT "PK_ba54eb37bcc5abed81b09ca2508" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_maintenance_logs_company_asset" ON "asset_maintenance_logs" ("companyId", "assetId") `,
		);
		await queryRunner.query(`ALTER TABLE "items" ADD "isFixedAsset" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "items" ADD "assetCategoryId" uuid`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "accumulatedDepreciationAccountId" uuid`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "depreciationExpenseAccountId" uuid`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "disposalAccountId" uuid`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "depreciationCostCenterId" uuid`);
		await queryRunner.query(`ALTER TABLE "sales_invoice_items" ADD "assetId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "asset_categories" ADD CONSTRAINT "FK_bb8b27ae9aacd7e04e0183b4dba" FOREIGN KEY ("fixedAssetAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_categories" ADD CONSTRAINT "FK_4457b9152885cd154622f1020cc" FOREIGN KEY ("accumulatedDepreciationAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_categories" ADD CONSTRAINT "FK_99d5357afb97a62f43c92dfa212" FOREIGN KEY ("depreciationExpenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "items" ADD CONSTRAINT "FK_7af3c30079fae2ceee2c36459ba" FOREIGN KEY ("assetCategoryId") REFERENCES "asset_categories"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "locations" ADD CONSTRAINT "FK_55f92f2bd926e8da769c09a6fe5" FOREIGN KEY ("parentLocationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "employees" ADD CONSTRAINT "FK_737991e10350d9626f592894cef" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_teams" ADD CONSTRAINT "FK_d014a37127711fcbbdc91547a10" FOREIGN KEY ("maintenanceManagerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_team_members" ADD CONSTRAINT "FK_2c2c0a7ab515048fde2e81663c9" FOREIGN KEY ("parentId") REFERENCES "asset_maintenance_teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_team_members" ADD CONSTRAINT "FK_33da6f434ffd5bdbd501e68bb68" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_team_members" ADD CONSTRAINT "FK_b41b2baea15e5fca1f2ac09ad40" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "companies" ADD CONSTRAINT "FK_108e89cc6cfadc76eace1163bf7" FOREIGN KEY ("accumulatedDepreciationAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "companies" ADD CONSTRAINT "FK_2fb637c2d1933d37dcc10bb188a" FOREIGN KEY ("depreciationExpenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "companies" ADD CONSTRAINT "FK_a87b622a81b7142eaf2e457161e" FOREIGN KEY ("disposalAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "companies" ADD CONSTRAINT "FK_5af88b684926e229813068c6068" FOREIGN KEY ("depreciationCostCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "assets" ADD CONSTRAINT "FK_da96729a8b113377cfb6a62439c" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "assets" ADD CONSTRAINT "FK_54abcef858e24a50590f223c899" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "assets" ADD CONSTRAINT "FK_63a38808f7e2e60ba971f187370" FOREIGN KEY ("assetCategoryId") REFERENCES "asset_categories"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "assets" ADD CONSTRAINT "FK_b594ab59868668b4a1fdbcd97f6" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "assets" ADD CONSTRAINT "FK_a7605e8ca40d6e3c02502a10512" FOREIGN KEY ("custodianId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "assets" ADD CONSTRAINT "FK_0b9c6d0ec6999fbe03d0a0f3179" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "assets" ADD CONSTRAINT "FK_90a386019ce4da52a111ffafc42" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "assets" ADD CONSTRAINT "FK_b52e7fc826e56827ed849eb40ab" FOREIGN KEY ("purchaseInvoiceItemId") REFERENCES "purchase_invoice_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_depreciation_schedules" ADD CONSTRAINT "FK_20138ca0bf3badabe89d3a413c0" FOREIGN KEY ("parentId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movements" ADD CONSTRAINT "FK_f99f755a0dd716f1bad3ff2b313" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" ADD CONSTRAINT "FK_48ca9ef6c9b378b252cfa7a6e40" FOREIGN KEY ("parentId") REFERENCES "asset_movements"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" ADD CONSTRAINT "FK_6b28727d815223a317d83eacc4a" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" ADD CONSTRAINT "FK_dbd6fb85b0195b29988fbf2ff6f" FOREIGN KEY ("sourceLocationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" ADD CONSTRAINT "FK_ef00afdf6f4f77ba89ec0569c0f" FOREIGN KEY ("targetLocationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" ADD CONSTRAINT "FK_9845397be33b17c278578d34156" FOREIGN KEY ("fromEmployeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" ADD CONSTRAINT "FK_7758aaa23a72f7885c6fc01c672" FOREIGN KEY ("toEmployeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repairs" ADD CONSTRAINT "FK_3ea9dc9998ba0c5b0f0cfa255c0" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repairs" ADD CONSTRAINT "FK_b240775a59690eaae0efd96eef2" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repairs" ADD CONSTRAINT "FK_ed06752bce1d29943cb01123d29" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_invoices" ADD CONSTRAINT "FK_65a467d434474363e933f87df7d" FOREIGN KEY ("parentId") REFERENCES "asset_repairs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_invoices" ADD CONSTRAINT "FK_aa9eb5e66620eea77a40951409b" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_invoices" ADD CONSTRAINT "FK_2f2475624920a015da54361b19c" FOREIGN KEY ("expenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenances" ADD CONSTRAINT "FK_aea3770ae2c983b5fb4f58f2eed" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenances" ADD CONSTRAINT "FK_4eebb83a0febfc7c21008a2ca0d" FOREIGN KEY ("assetMaintenanceTeamId") REFERENCES "asset_maintenance_teams"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_tasks" ADD CONSTRAINT "FK_de03eb8b03ffcf22bf0dfe4a15f" FOREIGN KEY ("parentId") REFERENCES "asset_maintenances"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_tasks" ADD CONSTRAINT "FK_1878ad33ea68f4bc500e18b4537" FOREIGN KEY ("assignToId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_logs" ADD CONSTRAINT "FK_ba54eb37bcc5abed81b09ca2508" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_logs" ADD CONSTRAINT "FK_60b2c47d679ed2bccd74b0a1764" FOREIGN KEY ("assetMaintenanceId") REFERENCES "asset_maintenances"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_logs" ADD CONSTRAINT "FK_6924ba16b468f32f6da4e76c1a6" FOREIGN KEY ("taskId") REFERENCES "asset_maintenance_tasks"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_logs" ADD CONSTRAINT "FK_139e812716217f61af42a7feeaa" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_d5b5047946c1e22cca3e1746b57" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(`UPDATE "companies" c SET
			"accumulatedDepreciationAccountId" = (SELECT id FROM accounts a WHERE a."companyId" = c.id AND a."accountType" = 'Accumulated Depreciation' AND NOT a."isGroup" ORDER BY a.name LIMIT 1),
			"depreciationExpenseAccountId" = (SELECT id FROM accounts a WHERE a."companyId" = c.id AND a."accountType" = 'Depreciation' AND NOT a."isGroup" ORDER BY a.name LIMIT 1),
			"disposalAccountId" = (SELECT id FROM accounts a WHERE a."companyId" = c.id AND a.name = 'Gain/Loss on Asset Disposal' AND NOT a."isGroup" LIMIT 1),
			"depreciationCostCenterId" = c."costCenterId"`);
		await queryRunner.query(
			`INSERT INTO "locations" ("companyId", "name", "isGroup") SELECT id, 'All Locations', true FROM companies`,
		);
		await queryRunner.query(`INSERT INTO "role_permissions" ("companyId", "roleId", "resource", "action")
			SELECT r."companyId", r.id, x.resource, x.action FROM roles r
			JOIN (VALUES ('Accounts User', 'assets', 'read'), ('Accounts User', 'assets', 'create'), ('Accounts User', 'assets', 'write'),
				('Accounts User', 'assets', 'submit'), ('Accounts User', 'assets', 'cancel'),
				('Accounts Manager', 'assets', 'read'), ('Accounts Manager', 'assets', 'create'), ('Accounts Manager', 'assets', 'write'),
				('Accounts Manager', 'assets', 'submit'), ('Accounts Manager', 'assets', 'cancel'), ('Accounts Manager', 'assets', 'delete'),
				('Accounts Manager', 'assets', 'approve'), ('Asset Manager', 'accounts', 'read')) AS x(role, resource, action) ON x.role = r.name
			ON CONFLICT DO NOTHING`);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DELETE FROM "role_permissions" p USING roles r WHERE r.id = p."roleId"
			AND ((r.name IN ('Accounts User', 'Accounts Manager') AND p.resource = 'assets') OR (r.name = 'Asset Manager' AND p.resource = 'accounts'))`);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_d5b5047946c1e22cca3e1746b57"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_logs" DROP CONSTRAINT "FK_139e812716217f61af42a7feeaa"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_logs" DROP CONSTRAINT "FK_6924ba16b468f32f6da4e76c1a6"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_logs" DROP CONSTRAINT "FK_60b2c47d679ed2bccd74b0a1764"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_logs" DROP CONSTRAINT "FK_ba54eb37bcc5abed81b09ca2508"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_tasks" DROP CONSTRAINT "FK_1878ad33ea68f4bc500e18b4537"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_tasks" DROP CONSTRAINT "FK_de03eb8b03ffcf22bf0dfe4a15f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenances" DROP CONSTRAINT "FK_4eebb83a0febfc7c21008a2ca0d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenances" DROP CONSTRAINT "FK_aea3770ae2c983b5fb4f58f2eed"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_invoices" DROP CONSTRAINT "FK_2f2475624920a015da54361b19c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_invoices" DROP CONSTRAINT "FK_aa9eb5e66620eea77a40951409b"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_invoices" DROP CONSTRAINT "FK_65a467d434474363e933f87df7d"`,
		);
		await queryRunner.query(`ALTER TABLE "asset_repairs" DROP CONSTRAINT "FK_ed06752bce1d29943cb01123d29"`);
		await queryRunner.query(`ALTER TABLE "asset_repairs" DROP CONSTRAINT "FK_b240775a59690eaae0efd96eef2"`);
		await queryRunner.query(`ALTER TABLE "asset_repairs" DROP CONSTRAINT "FK_3ea9dc9998ba0c5b0f0cfa255c0"`);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" DROP CONSTRAINT "FK_7758aaa23a72f7885c6fc01c672"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" DROP CONSTRAINT "FK_9845397be33b17c278578d34156"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" DROP CONSTRAINT "FK_ef00afdf6f4f77ba89ec0569c0f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" DROP CONSTRAINT "FK_dbd6fb85b0195b29988fbf2ff6f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" DROP CONSTRAINT "FK_6b28727d815223a317d83eacc4a"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_movement_items" DROP CONSTRAINT "FK_48ca9ef6c9b378b252cfa7a6e40"`,
		);
		await queryRunner.query(`ALTER TABLE "asset_movements" DROP CONSTRAINT "FK_f99f755a0dd716f1bad3ff2b313"`);
		await queryRunner.query(
			`ALTER TABLE "asset_depreciation_schedules" DROP CONSTRAINT "FK_20138ca0bf3badabe89d3a413c0"`,
		);
		await queryRunner.query(`ALTER TABLE "assets" DROP CONSTRAINT "FK_b52e7fc826e56827ed849eb40ab"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP CONSTRAINT "FK_90a386019ce4da52a111ffafc42"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP CONSTRAINT "FK_0b9c6d0ec6999fbe03d0a0f3179"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP CONSTRAINT "FK_a7605e8ca40d6e3c02502a10512"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP CONSTRAINT "FK_b594ab59868668b4a1fdbcd97f6"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP CONSTRAINT "FK_63a38808f7e2e60ba971f187370"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP CONSTRAINT "FK_54abcef858e24a50590f223c899"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP CONSTRAINT "FK_da96729a8b113377cfb6a62439c"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP CONSTRAINT "FK_5af88b684926e229813068c6068"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP CONSTRAINT "FK_a87b622a81b7142eaf2e457161e"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP CONSTRAINT "FK_2fb637c2d1933d37dcc10bb188a"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP CONSTRAINT "FK_108e89cc6cfadc76eace1163bf7"`);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_team_members" DROP CONSTRAINT "FK_b41b2baea15e5fca1f2ac09ad40"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_team_members" DROP CONSTRAINT "FK_33da6f434ffd5bdbd501e68bb68"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_team_members" DROP CONSTRAINT "FK_2c2c0a7ab515048fde2e81663c9"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_maintenance_teams" DROP CONSTRAINT "FK_d014a37127711fcbbdc91547a10"`,
		);
		await queryRunner.query(`ALTER TABLE "employees" DROP CONSTRAINT "FK_737991e10350d9626f592894cef"`);
		await queryRunner.query(`ALTER TABLE "locations" DROP CONSTRAINT "FK_55f92f2bd926e8da769c09a6fe5"`);
		await queryRunner.query(`ALTER TABLE "items" DROP CONSTRAINT "FK_7af3c30079fae2ceee2c36459ba"`);
		await queryRunner.query(
			`ALTER TABLE "asset_categories" DROP CONSTRAINT "FK_99d5357afb97a62f43c92dfa212"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_categories" DROP CONSTRAINT "FK_4457b9152885cd154622f1020cc"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_categories" DROP CONSTRAINT "FK_bb8b27ae9aacd7e04e0183b4dba"`,
		);
		await queryRunner.query(`ALTER TABLE "sales_invoice_items" DROP COLUMN "assetId"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "depreciationCostCenterId"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "disposalAccountId"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "depreciationExpenseAccountId"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "accumulatedDepreciationAccountId"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "assetCategoryId"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "isFixedAsset"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_maintenance_logs_company_asset"`);
		await queryRunner.query(`DROP TABLE "asset_maintenance_logs"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_maintenance_tasks_company_parent"`);
		await queryRunner.query(`DROP TABLE "asset_maintenance_tasks"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_maintenances_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_maintenances_company_asset"`);
		await queryRunner.query(`DROP TABLE "asset_maintenances"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_repair_invoices_company_parent"`);
		await queryRunner.query(`DROP TABLE "asset_repair_invoices"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_repairs_company_asset"`);
		await queryRunner.query(`DROP TABLE "asset_repairs"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_movement_items_company_parent"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_movement_items_company_asset"`);
		await queryRunner.query(`DROP TABLE "asset_movement_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_movements_company_date"`);
		await queryRunner.query(`DROP TABLE "asset_movements"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_depreciation_schedules_company_parent"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_depreciation_schedules_company_date"`);
		await queryRunner.query(`DROP TABLE "asset_depreciation_schedules"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_assets_company_item"`);
		await queryRunner.query(`DROP TABLE "assets"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_maintenance_team_members_company_parent"`);
		await queryRunner.query(`DROP TABLE "asset_maintenance_team_members"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_maintenance_teams_company_name"`);
		await queryRunner.query(`DROP TABLE "asset_maintenance_teams"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_employees_company_name"`);
		await queryRunner.query(`DROP TABLE "employees"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_locations_company_name"`);
		await queryRunner.query(`DROP TABLE "locations"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_categories_company_name"`);
		await queryRunner.query(`DROP TABLE "asset_categories"`);
	}
}

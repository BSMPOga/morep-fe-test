import { MigrationInterface, QueryRunner } from "typeorm";

// Setup masters, the company's profile and defaults, and GL rows that name their account and cost center.
export class Setup1762400000000 implements MigrationInterface {
	name = "Setup1762400000000";

	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`CREATE TABLE "accounts" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"accountName" character varying NOT NULL,
			"accountNumber" character varying,
			"parentAccount" character varying,
			"isGroup" boolean NOT NULL DEFAULT false,
			"rootType" character varying NOT NULL,
			"reportType" character varying NOT NULL,
			"accountType" character varying,
			"currency" character varying(3) NOT NULL,
			"taxRate" numeric(18,4),
			"frozen" boolean NOT NULL DEFAULT false,
			"disabled" boolean NOT NULL DEFAULT false,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_accounts" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_accounts_company_name" ON "accounts" ("companyId", "name")`,
		);
		await queryRunner.query(`CREATE TABLE "cost_centers" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"costCenterName" character varying NOT NULL,
			"parentCostCenter" character varying,
			"isGroup" boolean NOT NULL DEFAULT false,
			"disabled" boolean NOT NULL DEFAULT false,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_cost_centers" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_cost_centers_company_name" ON "cost_centers" ("companyId", "name")`,
		);
		await queryRunner.query(`CREATE TABLE "fiscal_years" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"startDate" date NOT NULL,
			"endDate" date NOT NULL,
			"isShortYear" boolean NOT NULL DEFAULT false,
			"disabled" boolean NOT NULL DEFAULT false,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_fiscal_years" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_fiscal_years_company_name" ON "fiscal_years" ("companyId", "name")`,
		);
		await queryRunner.query(`CREATE TABLE "uoms" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"mustBeWholeNumber" boolean NOT NULL DEFAULT false,
			"enabled" boolean NOT NULL DEFAULT true,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_uoms" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_uoms_company_name" ON "uoms" ("companyId", "name")`);
		await queryRunner.query(`CREATE TABLE "item_groups" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"parentItemGroup" character varying,
			"isGroup" boolean NOT NULL DEFAULT false,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_item_groups" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_item_groups_company_name" ON "item_groups" ("companyId", "name")`,
		);
		await queryRunner.query(`CREATE TABLE "warehouses" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"warehouseName" character varying NOT NULL,
			"parentWarehouse" character varying,
			"isGroup" boolean NOT NULL DEFAULT false,
			"warehouseType" character varying,
			"disabled" boolean NOT NULL DEFAULT false,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_warehouses" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_warehouses_company_name" ON "warehouses" ("companyId", "name")`,
		);
		await queryRunner.query(`CREATE TABLE "price_lists" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"currency" character varying(3) NOT NULL,
			"buying" boolean NOT NULL DEFAULT false,
			"selling" boolean NOT NULL DEFAULT false,
			"enabled" boolean NOT NULL DEFAULT true,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_price_lists" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_price_lists_company_name" ON "price_lists" ("companyId", "name")`,
		);
		await queryRunner.query(`CREATE TABLE "items" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"itemName" character varying NOT NULL,
			"itemGroup" character varying NOT NULL,
			"stockUom" character varying NOT NULL,
			"isStockItem" boolean NOT NULL DEFAULT true,
			"isSalesItem" boolean NOT NULL DEFAULT true,
			"isPurchaseItem" boolean NOT NULL DEFAULT true,
			"description" text,
			"defaultWarehouse" character varying,
			"itemTaxTemplate" character varying,
			"disabled" boolean NOT NULL DEFAULT false,
			"uoms" jsonb NOT NULL DEFAULT '[]',
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_items" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_items_company_name" ON "items" ("companyId", "name")`);
		await queryRunner.query(`CREATE TABLE "item_prices" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"itemCode" character varying NOT NULL,
			"priceList" character varying NOT NULL,
			"uom" character varying NOT NULL,
			"rate" numeric(18,4) NOT NULL,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_item_prices" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_item_prices_company_name" ON "item_prices" ("companyId", "name")`,
		);
		await queryRunner.query(`CREATE TABLE "customers" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"defaultCurrency" character varying,
			"defaultPriceList" character varying,
			"taxId" character varying,
			"email" character varying,
			"phone" character varying,
			"disabled" boolean NOT NULL DEFAULT false,
			"customerName" character varying NOT NULL,
			"customerType" character varying NOT NULL DEFAULT 'Company',
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_customers" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_customers_company_name" ON "customers" ("companyId", "name")`,
		);
		await queryRunner.query(`CREATE TABLE "suppliers" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"defaultCurrency" character varying,
			"defaultPriceList" character varying,
			"taxId" character varying,
			"email" character varying,
			"phone" character varying,
			"disabled" boolean NOT NULL DEFAULT false,
			"supplierName" character varying NOT NULL,
			"supplierType" character varying NOT NULL DEFAULT 'Company',
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_suppliers" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_suppliers_company_name" ON "suppliers" ("companyId", "name")`,
		);
		await queryRunner.query(`CREATE TABLE "sales_tax_templates" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"title" character varying NOT NULL,
			"isDefault" boolean NOT NULL DEFAULT false,
			"disabled" boolean NOT NULL DEFAULT false,
			"taxes" jsonb NOT NULL DEFAULT '[]',
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_sales_tax_templates" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_sales_tax_templates_company_name" ON "sales_tax_templates" ("companyId", "name")`,
		);
		await queryRunner.query(`CREATE TABLE "purchase_tax_templates" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"title" character varying NOT NULL,
			"isDefault" boolean NOT NULL DEFAULT false,
			"disabled" boolean NOT NULL DEFAULT false,
			"taxes" jsonb NOT NULL DEFAULT '[]',
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_purchase_tax_templates" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_purchase_tax_templates_company_name" ON "purchase_tax_templates" ("companyId", "name")`,
		);
		await queryRunner.query(`CREATE TABLE "item_tax_templates" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"title" character varying NOT NULL,
			"disabled" boolean NOT NULL DEFAULT false,
			"taxes" jsonb NOT NULL DEFAULT '[]',
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_item_tax_templates" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_item_tax_templates_company_name" ON "item_tax_templates" ("companyId", "name")`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_item_prices_company_item_list_uom" ON "item_prices" ("companyId", "itemCode", "priceList", "uom")`,
		);
		await queryRunner.query(`ALTER TABLE "companies" ADD "abbr" character varying(10) NOT NULL DEFAULT ''`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "taxId" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "phone" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "email" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "website" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "costCenter" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "roundOffCostCenter" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "defaultBankAccount" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "defaultCashAccount" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "defaultReceivableAccount" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "defaultPayableAccount" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "defaultIncomeAccount" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "defaultExpenseAccount" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "defaultInventoryAccount" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "stockAdjustmentAccount" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "stockReceivedButNotBilled" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "roundOffAccount" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "writeOffAccount" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "exchangeGainLossAccount" character varying`);
		// Renaming a column does not fire the append-only trigger, which guards rows, not the schema.
		await queryRunner.query(`ALTER TABLE "gl_entries" RENAME COLUMN "accountCode" TO "account"`);
		await queryRunner.query(`ALTER TABLE "gl_entries" ADD "costCenter" character varying`);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "gl_entries" DROP COLUMN "costCenter"`);
		await queryRunner.query(`ALTER TABLE "gl_entries" RENAME COLUMN "account" TO "accountCode"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "abbr"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "taxId"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "phone"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "email"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "website"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "costCenter"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "roundOffCostCenter"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "defaultBankAccount"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "defaultCashAccount"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "defaultReceivableAccount"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "defaultPayableAccount"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "defaultIncomeAccount"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "defaultExpenseAccount"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "defaultInventoryAccount"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "stockAdjustmentAccount"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "stockReceivedButNotBilled"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "roundOffAccount"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "writeOffAccount"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "exchangeGainLossAccount"`);
		await queryRunner.query(`DROP TABLE "item_tax_templates"`);
		await queryRunner.query(`DROP TABLE "purchase_tax_templates"`);
		await queryRunner.query(`DROP TABLE "sales_tax_templates"`);
		await queryRunner.query(`DROP TABLE "suppliers"`);
		await queryRunner.query(`DROP TABLE "customers"`);
		await queryRunner.query(`DROP TABLE "item_prices"`);
		await queryRunner.query(`DROP TABLE "items"`);
		await queryRunner.query(`DROP TABLE "price_lists"`);
		await queryRunner.query(`DROP TABLE "warehouses"`);
		await queryRunner.query(`DROP TABLE "item_groups"`);
		await queryRunner.query(`DROP TABLE "uoms"`);
		await queryRunner.query(`DROP TABLE "fiscal_years"`);
		await queryRunner.query(`DROP TABLE "cost_centers"`);
		await queryRunner.query(`DROP TABLE "accounts"`);
	}
}

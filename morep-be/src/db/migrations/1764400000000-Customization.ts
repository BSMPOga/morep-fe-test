import { MigrationInterface, QueryRunner } from "typeorm";

export class Customization1764400000000 implements MigrationInterface {
	name = "Customization1764400000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "custom_fields" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "custom" jsonb NOT NULL DEFAULT '{}', "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "doctype" character varying NOT NULL, "fieldname" character varying NOT NULL, "label" character varying NOT NULL, "fieldtype" character varying NOT NULL, "options" text, "reqd" boolean NOT NULL DEFAULT false, "default" text, "hidden" boolean NOT NULL DEFAULT false, "readOnly" boolean NOT NULL DEFAULT false, "inListView" boolean NOT NULL DEFAULT false, "description" text, "insertAfter" text, "idx" integer NOT NULL DEFAULT '0', CONSTRAINT "PK_35ab958a0baec2e0b2b2b875fdb" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_custom_fields_company_doctype_fieldname" ON "custom_fields" ("companyId", "doctype", "fieldname") `,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_custom_fields_company_name" ON "custom_fields" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "custom_doctypes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "custom" jsonb NOT NULL DEFAULT '{}', "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "module" character varying NOT NULL, "isSubmittable" boolean NOT NULL DEFAULT false, "isChildTable" boolean NOT NULL DEFAULT false, "namingSeries" character varying, "description" text, CONSTRAINT "PK_c33ea9c9388dcfa9b6ab8ccd7a4" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_custom_doctypes_company_name" ON "custom_doctypes" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "custom_doctype_fields" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "fieldname" character varying NOT NULL, "label" character varying NOT NULL, "fieldtype" character varying NOT NULL, "options" text, "reqd" boolean NOT NULL DEFAULT false, "default" text, "hidden" boolean NOT NULL DEFAULT false, "readOnly" boolean NOT NULL DEFAULT false, "inListView" boolean NOT NULL DEFAULT false, "description" text, CONSTRAINT "PK_40efdc81990bfcd55fffbfe91f3" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_custom_doctype_fields_company_parent" ON "custom_doctype_fields" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "property_setters" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "companyId" uuid NOT NULL, "doctype" character varying NOT NULL, "fieldname" character varying NOT NULL, "property" character varying NOT NULL, "value" text NOT NULL, CONSTRAINT "PK_7024133e1e4d5c3e802cb4aec93" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_property_setters_company_doctype_field_property" ON "property_setters" ("companyId", "doctype", "fieldname", "property") `,
		);
		await queryRunner.query(`ALTER TABLE "accounts" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "cost_centers" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "fiscal_years" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "uoms" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "item_groups" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "warehouses" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "price_lists" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "item_tax_templates" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "asset_categories" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(
			`ALTER TABLE "quality_inspection_parameters" ADD "custom" jsonb NOT NULL DEFAULT '{}'`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspection_templates" ADD "custom" jsonb NOT NULL DEFAULT '{}'`,
		);
		await queryRunner.query(`ALTER TABLE "items" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "item_prices" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "payment_terms" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "payment_terms_templates" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "customer_groups" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "customers" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "pricing_rules" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "currency_exchanges" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "supplier_groups" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "suppliers" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "sales_tax_templates" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "purchase_tax_templates" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "locations" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "employees" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "asset_maintenance_teams" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "batches" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "serial_nos" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "workstation_types" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "plant_floors" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "workstations" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "operations" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "routings" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "project_types" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "task_types" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "project_templates" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "projects" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "project_updates" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "expense_claim_types" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "tasks" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "activity_types" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "activity_costs" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "putaway_rules" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "banks" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "bank_accounts" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "item_alternatives" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "downtime_entries" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "workflow_states" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "workflow_action_masters" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "workflows" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "timesheets" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "expense_claims" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "salary_slips" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "request_for_quotations" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "supplier_quotations" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "material_requests" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "purchase_orders" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "purchase_receipts" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "purchase_invoices" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "assets" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "asset_value_adjustments" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "asset_movements" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "asset_repairs" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "asset_maintenances" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "asset_maintenance_logs" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "asset_capitalizations" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "quotations" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "sales_orders" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "delivery_notes" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "quality_inspections" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "landed_cost_vouchers" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "pick_lists" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "packing_slips" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "shipments" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "boms" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "production_plans" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "work_orders" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "job_cards" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "subcontracting_orders" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "subcontracting_receipts" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "blanket_orders" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "sales_forecasts" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(
			`ALTER TABLE "master_production_schedules" ADD "custom" jsonb NOT NULL DEFAULT '{}'`,
		);
		await queryRunner.query(`ALTER TABLE "stock_entries" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "stock_reconciliations" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "user_permissions" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "journal_entries" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "payment_entries" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "payment_reconciliations" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "period_closing_vouchers" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "bank_transactions" ADD "custom" jsonb NOT NULL DEFAULT '{}'`);
		await queryRunner.query(
			`ALTER TABLE "custom_doctype_fields" ADD CONSTRAINT "FK_1d3ed1ae5b6bcd4e7ca9aa07a35" FOREIGN KEY ("parentId") REFERENCES "custom_doctypes"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "custom_doctype_fields" DROP CONSTRAINT "FK_1d3ed1ae5b6bcd4e7ca9aa07a35"`,
		);
		await queryRunner.query(`ALTER TABLE "bank_transactions" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "period_closing_vouchers" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "payment_reconciliations" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "payment_entries" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "journal_entries" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "user_permissions" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "stock_reconciliations" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "master_production_schedules" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "sales_forecasts" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "blanket_orders" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "subcontracting_receipts" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "subcontracting_orders" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "job_cards" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "production_plans" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "boms" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "shipments" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "packing_slips" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "pick_lists" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "landed_cost_vouchers" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "quality_inspections" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "delivery_notes" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "sales_orders" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "quotations" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "asset_capitalizations" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "asset_maintenance_logs" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "asset_maintenances" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "asset_repairs" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "asset_movements" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "asset_value_adjustments" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "purchase_invoices" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "purchase_receipts" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "purchase_orders" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "material_requests" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "supplier_quotations" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "request_for_quotations" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "salary_slips" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "expense_claims" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "timesheets" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "workflows" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "workflow_action_masters" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "workflow_states" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "downtime_entries" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "item_alternatives" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "bank_accounts" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "banks" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "putaway_rules" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "activity_costs" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "activity_types" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "tasks" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "expense_claim_types" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "project_updates" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "project_templates" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "task_types" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "project_types" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "routings" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "operations" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "workstations" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "plant_floors" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "workstation_types" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "serial_nos" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "batches" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "asset_maintenance_teams" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "employees" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "locations" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "purchase_tax_templates" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "sales_tax_templates" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "suppliers" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "supplier_groups" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "currency_exchanges" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "pricing_rules" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "customer_groups" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "payment_terms_templates" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "payment_terms" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "item_prices" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "quality_inspection_templates" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "quality_inspection_parameters" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "asset_categories" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "item_tax_templates" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "price_lists" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "warehouses" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "item_groups" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "uoms" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "fiscal_years" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "cost_centers" DROP COLUMN "custom"`);
		await queryRunner.query(`ALTER TABLE "accounts" DROP COLUMN "custom"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_property_setters_company_doctype_field_property"`);
		await queryRunner.query(`DROP TABLE "property_setters"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_custom_doctype_fields_company_parent"`);
		await queryRunner.query(`DROP TABLE "custom_doctype_fields"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_custom_doctypes_company_name"`);
		await queryRunner.query(`DROP TABLE "custom_doctypes"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_custom_fields_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_custom_fields_company_doctype_fieldname"`);
		await queryRunner.query(`DROP TABLE "custom_fields"`);
	}
}

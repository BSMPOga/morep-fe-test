import { MigrationInterface, QueryRunner } from "typeorm";

// Manufacturing (extended): workstation types and working hours, sub-operations, item alternatives, plant floors,
// downtime entries; process loss, phantom BOMs and alternatives on BOMs; closing, separate consumption, actual
// operating cost and planned operation times on work orders; subcontracting orders and receipts, blanket orders,
// sales forecasts and master production schedules. Existing rows get zero for the new amounts.

export class ManufacturingExtended1764000000000 implements MigrationInterface {
	name = "ManufacturingExtended1764000000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "workstation_types" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "hourRateElectricity" numeric(18,4) NOT NULL, "hourRateConsumable" numeric(18,4) NOT NULL, "hourRateRent" numeric(18,4) NOT NULL, "hourRateLabour" numeric(18,4) NOT NULL, "hourRate" numeric(18,4) NOT NULL, "description" text, CONSTRAINT "PK_df62de6412bf7eadcd6e67847e3" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_workstation_types_company_name" ON "workstation_types" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "plant_floors" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "warehouseId" uuid, CONSTRAINT "PK_775c3548ce3c94b8f8eb1b63dcc" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_plant_floors_company_name" ON "plant_floors" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "workstation_working_hours" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "startTime" TIME NOT NULL, "endTime" TIME NOT NULL, CONSTRAINT "PK_a98ecba5befc190130d2aea93de" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_workstation_working_hours_company_parent" ON "workstation_working_hours" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "operation_sub_operations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "operationId" uuid NOT NULL, "timeInMins" numeric(18,4) NOT NULL, CONSTRAINT "PK_d6dcc2fee53ee156d2c058d8a21" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_operation_sub_operations_company_parent" ON "operation_sub_operations" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "item_alternatives" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "itemId" uuid NOT NULL, "alternativeItemId" uuid NOT NULL, "twoWay" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_64aedd47e1b3b6e0dec9e9cdb12" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_item_alternatives_company_item" ON "item_alternatives" ("companyId", "itemId") `,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_item_alternatives_company_name" ON "item_alternatives" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "downtime_entries" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "workstationId" uuid NOT NULL, "operatorId" uuid, "fromTime" TIMESTAMP WITH TIME ZONE NOT NULL, "toTime" TIMESTAMP WITH TIME ZONE, "stopReason" character varying NOT NULL DEFAULT 'Other', "remarks" text, "downtime" numeric(18,4) NOT NULL, CONSTRAINT "PK_137a8e7d9cf89f70a987e5cd56d" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_downtime_entries_company_workstation" ON "downtime_entries" ("companyId", "workstationId") `,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_downtime_entries_company_name" ON "downtime_entries" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "subcontracting_orders" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "supplierId" uuid NOT NULL, "transactionDate" date NOT NULL, "supplierWarehouseId" uuid NOT NULL, "totalAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_9b82ac69100e8760c0768d34786" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_subcontracting_orders_company_supplier" ON "subcontracting_orders" ("companyId", "supplierId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "subcontracting_order_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "bomId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "warehouseId" uuid NOT NULL, "receivedQty" numeric(18,4) NOT NULL, CONSTRAINT "PK_39cb058b4ffec1b5a5bb104b649" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_subcontracting_order_items_company_parent" ON "subcontracting_order_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "subcontracting_order_supplied_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "sourceWarehouseId" uuid, "requiredQty" numeric(18,4) NOT NULL, "suppliedQty" numeric(18,4) NOT NULL, "consumedQty" numeric(18,4) NOT NULL, CONSTRAINT "PK_aff58f47228409d6561146c59e6" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_subcontracting_order_supplied_items_company_parent" ON "subcontracting_order_supplied_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "subcontracting_receipts" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "subcontractingOrderId" uuid NOT NULL, "postingDate" date NOT NULL, "totalAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_42c416e4ca133961359a2bf4d55" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_subcontracting_receipts_company_order" ON "subcontracting_receipts" ("companyId", "subcontractingOrderId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "subcontracting_receipt_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "orderItemId" uuid NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "warehouseId" uuid NOT NULL, "rmCostPerQty" numeric(18,4) NOT NULL, "serviceCostPerQty" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, CONSTRAINT "PK_4f39f6b93cabb55ab0ab31a01ff" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_subcontracting_receipt_items_company_parent" ON "subcontracting_receipt_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "subcontracting_receipt_supplied_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, CONSTRAINT "PK_348d3b0c607a7685c4c0678eb9f" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_subcontracting_receipt_supplied_items_company_parent" ON "subcontracting_receipt_supplied_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "blanket_orders" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "blanketOrderType" character varying NOT NULL, "customerId" uuid, "supplierId" uuid, "fromDate" date NOT NULL, "toDate" date NOT NULL, CONSTRAINT "PK_c8202cf2119fdcdd0a388f03325" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_blanket_orders_company_dates" ON "blanket_orders" ("companyId", "fromDate") `,
		);
		await queryRunner.query(
			`CREATE TABLE "blanket_order_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "rate" numeric(18,4) NOT NULL, "orderedQty" numeric(18,4) NOT NULL, CONSTRAINT "PK_c25bafea37b603ad72953f9ac2b" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_blanket_order_items_company_parent" ON "blanket_order_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "sales_forecasts" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "fromDate" date NOT NULL, "toDate" date NOT NULL, "warehouseId" uuid, CONSTRAINT "PK_6d5670a55f987397cb68b6cab29" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_sales_forecasts_company_dates" ON "sales_forecasts" ("companyId", "fromDate") `,
		);
		await queryRunner.query(
			`CREATE TABLE "sales_forecast_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "deliveryDate" date NOT NULL, "forecastQty" numeric(18,4) NOT NULL, CONSTRAINT "PK_ef30bd9440d2b758e564ddc4d8e" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_sales_forecast_items_company_parent" ON "sales_forecast_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "master_production_schedules" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "fromDate" date NOT NULL, "toDate" date NOT NULL, "warehouseId" uuid, CONSTRAINT "PK_7d9234b9e4a6940d1d4fc2e0b84" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_master_production_schedules_company_dates" ON "master_production_schedules" ("companyId", "fromDate") `,
		);
		await queryRunner.query(
			`CREATE TABLE "master_production_schedule_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "deliveryDate" date NOT NULL, "salesOrderQty" numeric(18,4) NOT NULL, "forecastQty" numeric(18,4) NOT NULL, "plannedQty" numeric(18,4) NOT NULL, "bomId" uuid, CONSTRAINT "PK_79ea785f418e71cd0fd8b960129" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_master_production_schedule_items_company_parent" ON "master_production_schedule_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(`ALTER TABLE "workstations" ADD "workstationTypeId" uuid`);
		await queryRunner.query(`ALTER TABLE "workstations" ADD "plantFloorId" uuid`);
		await queryRunner.query(`ALTER TABLE "purchase_order_items" ADD "blanketOrderId" uuid`);
		await queryRunner.query(`ALTER TABLE "sales_order_items" ADD "blanketOrderId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "boms" ADD "processLossPercentage" numeric(18,4) NOT NULL DEFAULT 0`,
		);
		await queryRunner.query(`ALTER TABLE "boms" ALTER COLUMN "processLossPercentage" DROP DEFAULT`);
		await queryRunner.query(`ALTER TABLE "boms" ADD "isPhantomBom" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(
			`ALTER TABLE "bom_items" ADD "allowAlternativeItem" boolean NOT NULL DEFAULT false`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD "processLossQty" numeric(18,4) NOT NULL DEFAULT 0`,
		);
		await queryRunner.query(`ALTER TABLE "work_orders" ALTER COLUMN "processLossQty" DROP DEFAULT`);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD "consumedMaterialCost" numeric(18,4) NOT NULL DEFAULT 0`,
		);
		await queryRunner.query(`ALTER TABLE "work_orders" ALTER COLUMN "consumedMaterialCost" DROP DEFAULT`);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD "capitalizedMaterialCost" numeric(18,4) NOT NULL DEFAULT 0`,
		);
		await queryRunner.query(`ALTER TABLE "work_orders" ALTER COLUMN "capitalizedMaterialCost" DROP DEFAULT`);
		await queryRunner.query(`ALTER TABLE "work_orders" ADD "closed" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "work_orders" ADD "materialRequestItemId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "work_order_operations" ADD "actualOperatingCost" numeric(18,4) NOT NULL DEFAULT 0`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_operations" ALTER COLUMN "actualOperatingCost" DROP DEFAULT`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_operations" ADD "plannedStartTime" TIMESTAMP WITH TIME ZONE`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_operations" ADD "plannedEndTime" TIMESTAMP WITH TIME ZONE`,
		);
		await queryRunner.query(`ALTER TABLE "job_cards" ADD "expectedStartTime" TIMESTAMP WITH TIME ZONE`);
		await queryRunner.query(`ALTER TABLE "job_cards" ADD "expectedEndTime" TIMESTAMP WITH TIME ZONE`);
		await queryRunner.query(`ALTER TABLE "stock_entries" ADD "subcontractingOrderId" uuid`);
		await queryRunner.query(`ALTER TABLE "stock_entry_items" ADD "originalItemId" uuid`);
		await queryRunner.query(`ALTER TABLE "stock_entry_items" ADD "materialRequestItemId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "plant_floors" ADD CONSTRAINT "FK_9357691bdb276802af662a26b0c" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workstations" ADD CONSTRAINT "FK_0799ad4d8eb05c3aba1da57c979" FOREIGN KEY ("workstationTypeId") REFERENCES "workstation_types"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workstations" ADD CONSTRAINT "FK_a0b67ee98e63fcea3b4544a0ef3" FOREIGN KEY ("plantFloorId") REFERENCES "plant_floors"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workstation_working_hours" ADD CONSTRAINT "FK_17513ca4dc7b29ffa7c8278e53d" FOREIGN KEY ("parentId") REFERENCES "workstations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "operation_sub_operations" ADD CONSTRAINT "FK_2660e073ed77a2cf35c9a4dfca0" FOREIGN KEY ("parentId") REFERENCES "operations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "operation_sub_operations" ADD CONSTRAINT "FK_affdd42750ab9adf47a2a5c800d" FOREIGN KEY ("operationId") REFERENCES "operations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "item_alternatives" ADD CONSTRAINT "FK_5edc2e9a758315fb7fb919590bf" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "item_alternatives" ADD CONSTRAINT "FK_d9ab2b5ba418eae9755c1ea6db1" FOREIGN KEY ("alternativeItemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "downtime_entries" ADD CONSTRAINT "FK_e167a055758242bc5aa7075b5e4" FOREIGN KEY ("workstationId") REFERENCES "workstations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "downtime_entries" ADD CONSTRAINT "FK_17f32129d2708e63aa67aed3a8a" FOREIGN KEY ("operatorId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_orders" ADD CONSTRAINT "FK_9b82ac69100e8760c0768d34786" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_orders" ADD CONSTRAINT "FK_713a8bc14167163648c7bf4990d" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_orders" ADD CONSTRAINT "FK_c92f1abeddd134a57f8e3d434cd" FOREIGN KEY ("supplierWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_items" ADD CONSTRAINT "FK_5619745b5e80a8ebe1bcbcc1196" FOREIGN KEY ("parentId") REFERENCES "subcontracting_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_items" ADD CONSTRAINT "FK_4283734901fa06cddb55932e39e" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_items" ADD CONSTRAINT "FK_850a6661038e7daa3240f256a51" FOREIGN KEY ("bomId") REFERENCES "boms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_items" ADD CONSTRAINT "FK_3b73603f879a4c5a0743562c22d" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_supplied_items" ADD CONSTRAINT "FK_d74c2518cb48479cc88c6450ac0" FOREIGN KEY ("parentId") REFERENCES "subcontracting_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_supplied_items" ADD CONSTRAINT "FK_56309603b1c6e0cab3deaef9a85" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_supplied_items" ADD CONSTRAINT "FK_59bed692fac166bf1359165d0fa" FOREIGN KEY ("sourceWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipts" ADD CONSTRAINT "FK_42c416e4ca133961359a2bf4d55" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipts" ADD CONSTRAINT "FK_0a9162ac26b966b46123cbe7b73" FOREIGN KEY ("subcontractingOrderId") REFERENCES "subcontracting_orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipt_items" ADD CONSTRAINT "FK_ee2e75d9d12a990d6edfe9d1955" FOREIGN KEY ("parentId") REFERENCES "subcontracting_receipts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipt_items" ADD CONSTRAINT "FK_a26c3b3ecf1306042f9aaa6bc66" FOREIGN KEY ("orderItemId") REFERENCES "subcontracting_order_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipt_items" ADD CONSTRAINT "FK_84ac844964a248149cf846822be" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipt_supplied_items" ADD CONSTRAINT "FK_b8d941b48daee33e3f8fc54d8ad" FOREIGN KEY ("parentId") REFERENCES "subcontracting_receipts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipt_supplied_items" ADD CONSTRAINT "FK_2e4231f6f625a1c8b33741816e0" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "blanket_orders" ADD CONSTRAINT "FK_c8202cf2119fdcdd0a388f03325" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "blanket_orders" ADD CONSTRAINT "FK_137a45977de6301ca7a1d640b94" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "blanket_orders" ADD CONSTRAINT "FK_e9e2bb3ca274c071dfe0ba90fd7" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "blanket_order_items" ADD CONSTRAINT "FK_665dd630962347a16a17ae8dd1e" FOREIGN KEY ("parentId") REFERENCES "blanket_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "blanket_order_items" ADD CONSTRAINT "FK_e27a84d3653242224b186bb305f" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_forecasts" ADD CONSTRAINT "FK_6d5670a55f987397cb68b6cab29" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_forecasts" ADD CONSTRAINT "FK_edaf971316543953741e197defe" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_forecast_items" ADD CONSTRAINT "FK_ff064921a42532093ae68b60c49" FOREIGN KEY ("parentId") REFERENCES "sales_forecasts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_forecast_items" ADD CONSTRAINT "FK_7c3d640b252cce876942cd1e44d" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "master_production_schedules" ADD CONSTRAINT "FK_7d9234b9e4a6940d1d4fc2e0b84" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "master_production_schedules" ADD CONSTRAINT "FK_39a3c3faa5e046551ddac2d749c" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "master_production_schedule_items" ADD CONSTRAINT "FK_18098652eea17d4eef0e54e9bc4" FOREIGN KEY ("parentId") REFERENCES "master_production_schedules"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "master_production_schedule_items" ADD CONSTRAINT "FK_64836de2b5a62ca3aed2684f3ed" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "master_production_schedule_items" DROP CONSTRAINT "FK_64836de2b5a62ca3aed2684f3ed"`,
		);
		await queryRunner.query(
			`ALTER TABLE "master_production_schedule_items" DROP CONSTRAINT "FK_18098652eea17d4eef0e54e9bc4"`,
		);
		await queryRunner.query(
			`ALTER TABLE "master_production_schedules" DROP CONSTRAINT "FK_39a3c3faa5e046551ddac2d749c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "master_production_schedules" DROP CONSTRAINT "FK_7d9234b9e4a6940d1d4fc2e0b84"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_forecast_items" DROP CONSTRAINT "FK_7c3d640b252cce876942cd1e44d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_forecast_items" DROP CONSTRAINT "FK_ff064921a42532093ae68b60c49"`,
		);
		await queryRunner.query(`ALTER TABLE "sales_forecasts" DROP CONSTRAINT "FK_edaf971316543953741e197defe"`);
		await queryRunner.query(`ALTER TABLE "sales_forecasts" DROP CONSTRAINT "FK_6d5670a55f987397cb68b6cab29"`);
		await queryRunner.query(
			`ALTER TABLE "blanket_order_items" DROP CONSTRAINT "FK_e27a84d3653242224b186bb305f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "blanket_order_items" DROP CONSTRAINT "FK_665dd630962347a16a17ae8dd1e"`,
		);
		await queryRunner.query(`ALTER TABLE "blanket_orders" DROP CONSTRAINT "FK_e9e2bb3ca274c071dfe0ba90fd7"`);
		await queryRunner.query(`ALTER TABLE "blanket_orders" DROP CONSTRAINT "FK_137a45977de6301ca7a1d640b94"`);
		await queryRunner.query(`ALTER TABLE "blanket_orders" DROP CONSTRAINT "FK_c8202cf2119fdcdd0a388f03325"`);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipt_supplied_items" DROP CONSTRAINT "FK_2e4231f6f625a1c8b33741816e0"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipt_supplied_items" DROP CONSTRAINT "FK_b8d941b48daee33e3f8fc54d8ad"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipt_items" DROP CONSTRAINT "FK_84ac844964a248149cf846822be"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipt_items" DROP CONSTRAINT "FK_a26c3b3ecf1306042f9aaa6bc66"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipt_items" DROP CONSTRAINT "FK_ee2e75d9d12a990d6edfe9d1955"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipts" DROP CONSTRAINT "FK_0a9162ac26b966b46123cbe7b73"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_receipts" DROP CONSTRAINT "FK_42c416e4ca133961359a2bf4d55"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_supplied_items" DROP CONSTRAINT "FK_59bed692fac166bf1359165d0fa"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_supplied_items" DROP CONSTRAINT "FK_56309603b1c6e0cab3deaef9a85"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_supplied_items" DROP CONSTRAINT "FK_d74c2518cb48479cc88c6450ac0"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_items" DROP CONSTRAINT "FK_3b73603f879a4c5a0743562c22d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_items" DROP CONSTRAINT "FK_850a6661038e7daa3240f256a51"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_items" DROP CONSTRAINT "FK_4283734901fa06cddb55932e39e"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_order_items" DROP CONSTRAINT "FK_5619745b5e80a8ebe1bcbcc1196"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_orders" DROP CONSTRAINT "FK_c92f1abeddd134a57f8e3d434cd"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_orders" DROP CONSTRAINT "FK_713a8bc14167163648c7bf4990d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "subcontracting_orders" DROP CONSTRAINT "FK_9b82ac69100e8760c0768d34786"`,
		);
		await queryRunner.query(
			`ALTER TABLE "downtime_entries" DROP CONSTRAINT "FK_17f32129d2708e63aa67aed3a8a"`,
		);
		await queryRunner.query(
			`ALTER TABLE "downtime_entries" DROP CONSTRAINT "FK_e167a055758242bc5aa7075b5e4"`,
		);
		await queryRunner.query(
			`ALTER TABLE "item_alternatives" DROP CONSTRAINT "FK_d9ab2b5ba418eae9755c1ea6db1"`,
		);
		await queryRunner.query(
			`ALTER TABLE "item_alternatives" DROP CONSTRAINT "FK_5edc2e9a758315fb7fb919590bf"`,
		);
		await queryRunner.query(
			`ALTER TABLE "operation_sub_operations" DROP CONSTRAINT "FK_affdd42750ab9adf47a2a5c800d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "operation_sub_operations" DROP CONSTRAINT "FK_2660e073ed77a2cf35c9a4dfca0"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workstation_working_hours" DROP CONSTRAINT "FK_17513ca4dc7b29ffa7c8278e53d"`,
		);
		await queryRunner.query(`ALTER TABLE "workstations" DROP CONSTRAINT "FK_a0b67ee98e63fcea3b4544a0ef3"`);
		await queryRunner.query(`ALTER TABLE "workstations" DROP CONSTRAINT "FK_0799ad4d8eb05c3aba1da57c979"`);
		await queryRunner.query(`ALTER TABLE "plant_floors" DROP CONSTRAINT "FK_9357691bdb276802af662a26b0c"`);
		await queryRunner.query(`ALTER TABLE "stock_entry_items" DROP COLUMN "materialRequestItemId"`);
		await queryRunner.query(`ALTER TABLE "stock_entry_items" DROP COLUMN "originalItemId"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP COLUMN "subcontractingOrderId"`);
		await queryRunner.query(`ALTER TABLE "job_cards" DROP COLUMN "expectedEndTime"`);
		await queryRunner.query(`ALTER TABLE "job_cards" DROP COLUMN "expectedStartTime"`);
		await queryRunner.query(`ALTER TABLE "work_order_operations" DROP COLUMN "plannedEndTime"`);
		await queryRunner.query(`ALTER TABLE "work_order_operations" DROP COLUMN "plannedStartTime"`);
		await queryRunner.query(`ALTER TABLE "work_order_operations" DROP COLUMN "actualOperatingCost"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP COLUMN "materialRequestItemId"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP COLUMN "closed"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP COLUMN "capitalizedMaterialCost"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP COLUMN "consumedMaterialCost"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP COLUMN "processLossQty"`);
		await queryRunner.query(`ALTER TABLE "bom_items" DROP COLUMN "allowAlternativeItem"`);
		await queryRunner.query(`ALTER TABLE "boms" DROP COLUMN "isPhantomBom"`);
		await queryRunner.query(`ALTER TABLE "boms" DROP COLUMN "processLossPercentage"`);
		await queryRunner.query(`ALTER TABLE "sales_order_items" DROP COLUMN "blanketOrderId"`);
		await queryRunner.query(`ALTER TABLE "purchase_order_items" DROP COLUMN "blanketOrderId"`);
		await queryRunner.query(`ALTER TABLE "workstations" DROP COLUMN "plantFloorId"`);
		await queryRunner.query(`ALTER TABLE "workstations" DROP COLUMN "workstationTypeId"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_master_production_schedule_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "master_production_schedule_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_master_production_schedules_company_dates"`);
		await queryRunner.query(`DROP TABLE "master_production_schedules"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_sales_forecast_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "sales_forecast_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_sales_forecasts_company_dates"`);
		await queryRunner.query(`DROP TABLE "sales_forecasts"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_blanket_order_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "blanket_order_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_blanket_orders_company_dates"`);
		await queryRunner.query(`DROP TABLE "blanket_orders"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_subcontracting_receipt_supplied_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "subcontracting_receipt_supplied_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_subcontracting_receipt_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "subcontracting_receipt_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_subcontracting_receipts_company_order"`);
		await queryRunner.query(`DROP TABLE "subcontracting_receipts"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_subcontracting_order_supplied_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "subcontracting_order_supplied_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_subcontracting_order_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "subcontracting_order_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_subcontracting_orders_company_supplier"`);
		await queryRunner.query(`DROP TABLE "subcontracting_orders"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_downtime_entries_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_downtime_entries_company_workstation"`);
		await queryRunner.query(`DROP TABLE "downtime_entries"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_item_alternatives_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_item_alternatives_company_item"`);
		await queryRunner.query(`DROP TABLE "item_alternatives"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_operation_sub_operations_company_parent"`);
		await queryRunner.query(`DROP TABLE "operation_sub_operations"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_workstation_working_hours_company_parent"`);
		await queryRunner.query(`DROP TABLE "workstation_working_hours"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_plant_floors_company_name"`);
		await queryRunner.query(`DROP TABLE "plant_floors"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_workstation_types_company_name"`);
		await queryRunner.query(`DROP TABLE "workstation_types"`);
	}
}

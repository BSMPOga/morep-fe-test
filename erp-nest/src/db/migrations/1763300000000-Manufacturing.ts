import { MigrationInterface, QueryRunner } from "typeorm";

// Manufacturing: workstations, operations and routings (masters); BOMs, work orders, job cards, production plans and
// material requests (documents); work order fields on stock entries; material request rows on purchase orders; and
// the company's Default Operating Cost Account. Existing companies get that account (Expenses Included In Valuation)
// and ERPNext's manufacturing and purchasing rights on stock documents.

export class Manufacturing1763300000000 implements MigrationInterface {
	name = "Manufacturing1763300000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "workstations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "hourRateElectricity" numeric(18,4) NOT NULL, "hourRateConsumable" numeric(18,4) NOT NULL, "hourRateRent" numeric(18,4) NOT NULL, "hourRateLabour" numeric(18,4) NOT NULL, "hourRate" numeric(18,4) NOT NULL, "productionCapacity" integer NOT NULL DEFAULT '1', CONSTRAINT "PK_c852259b42e003d954c6c9b7a02" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_workstations_company_name" ON "workstations" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "operations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "workstationId" uuid, "description" text, CONSTRAINT "PK_7b62d84d6f9912b975987165856" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_operations_company_name" ON "operations" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "routings" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "disabled" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_4d414cfafdc1d9a189a9989e30f" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_routings_company_name" ON "routings" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "routing_operations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "operationId" uuid NOT NULL, "workstationId" uuid NOT NULL, "timeInMins" numeric(18,4) NOT NULL, "sequenceId" integer, CONSTRAINT "PK_f462c7607db9899f203f4d68064" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_routing_operations_company_parent" ON "routing_operations" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "material_requests" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "materialRequestType" character varying NOT NULL, "transactionDate" date NOT NULL, "scheduleDate" date, "setWarehouseId" uuid, "productionPlanId" uuid, "perOrdered" numeric(18,4) NOT NULL, CONSTRAINT "PK_02316f941b471665a48e9659454" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_material_requests_company_date" ON "material_requests" ("companyId", "transactionDate") `,
		);
		await queryRunner.query(
			`CREATE TABLE "material_request_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "warehouseId" uuid, "scheduleDate" date, "orderedQty" numeric(18,4) NOT NULL, CONSTRAINT "PK_d978a89b84dad12899d6a080a56" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_material_request_items_company_parent" ON "material_request_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "boms" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "itemId" uuid NOT NULL, "quantity" numeric(18,4) NOT NULL, "isActive" boolean NOT NULL DEFAULT true, "isDefault" boolean NOT NULL DEFAULT false, "withOperations" boolean NOT NULL DEFAULT false, "routingId" uuid, "rmCostAsPer" character varying NOT NULL DEFAULT 'Valuation Rate', "buyingPriceListId" uuid, "rawMaterialCost" numeric(18,4) NOT NULL, "operatingCost" numeric(18,4) NOT NULL, "scrapMaterialCost" numeric(18,4) NOT NULL, "totalCost" numeric(18,4) NOT NULL, CONSTRAINT "PK_59659fde3f22d3869fee0f78822" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(`CREATE INDEX "IDX_boms_company_item" ON "boms" ("companyId", "itemId") `);
		await queryRunner.query(
			`CREATE TABLE "bom_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "bomId" uuid, "sourceWarehouseId" uuid, CONSTRAINT "PK_f88a851d4f3c46533a354229e15" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_bom_items_company_parent" ON "bom_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "bom_operations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "operationId" uuid NOT NULL, "workstationId" uuid NOT NULL, "timeInMins" numeric(18,4) NOT NULL, "hourRate" numeric(18,4) NOT NULL, "operatingCost" numeric(18,4) NOT NULL, CONSTRAINT "PK_a8179eb6e301a963a810e8e0186" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_bom_operations_company_parent" ON "bom_operations" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "bom_scrap_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "stockQty" numeric(18,4) NOT NULL, "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, CONSTRAINT "PK_b8922d378316997b3021961659a" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_bom_scrap_items_company_parent" ON "bom_scrap_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "production_plans" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "postingDate" date NOT NULL, "forWarehouseId" uuid, CONSTRAINT "PK_171d3990efc1882102b85f3b71e" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_production_plans_company_date" ON "production_plans" ("companyId", "postingDate") `,
		);
		await queryRunner.query(
			`CREATE TABLE "production_plan_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "bomId" uuid NOT NULL, "plannedQty" numeric(18,4) NOT NULL, "warehouseId" uuid, "plannedStartDate" date, "salesOrderItemId" uuid, CONSTRAINT "PK_842c9d4488680d9eef6e74799c0" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_production_plan_items_company_parent" ON "production_plan_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "production_plan_material_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "warehouseId" uuid, "requiredQty" numeric(18,4) NOT NULL, "projectedQty" numeric(18,4) NOT NULL, "quantity" numeric(18,4) NOT NULL, CONSTRAINT "PK_5b6eec6f2e094bd15ea2b6ce034" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_production_plan_material_items_company_parent" ON "production_plan_material_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "work_orders" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "productionItemId" uuid NOT NULL, "bomId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "useMultiLevelBom" boolean NOT NULL DEFAULT true, "sourceWarehouseId" uuid, "wipWarehouseId" uuid, "fgWarehouseId" uuid, "scrapWarehouseId" uuid, "plannedStartDate" date NOT NULL, "salesOrderItemId" uuid, "productionPlanItemId" uuid, "producedQty" numeric(18,4) NOT NULL, "materialTransferredForManufacturing" numeric(18,4) NOT NULL, "plannedOperatingCost" numeric(18,4) NOT NULL, "stopped" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_29f6c1884082ee6f535aed93660" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_work_orders_company_item" ON "work_orders" ("companyId", "productionItemId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "work_order_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "sourceWarehouseId" uuid, "requiredQty" numeric(18,4) NOT NULL, "transferredQty" numeric(18,4) NOT NULL, "consumedQty" numeric(18,4) NOT NULL, "rate" numeric(18,4) NOT NULL, CONSTRAINT "PK_857f8e431138c3ef8c2febe6ebf" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_work_order_items_company_parent" ON "work_order_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "work_order_operations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "operationId" uuid NOT NULL, "workstationId" uuid NOT NULL, "timeInMins" numeric(18,4) NOT NULL, "hourRate" numeric(18,4) NOT NULL, "plannedOperatingCost" numeric(18,4) NOT NULL, "completedQty" numeric(18,4) NOT NULL, "actualTimeInMins" numeric(18,4) NOT NULL, CONSTRAINT "PK_8610d0dbf2b2145d9933bad5263" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_work_order_operations_company_parent" ON "work_order_operations" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "job_cards" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "workOrderId" uuid NOT NULL, "workOrderOperationId" uuid NOT NULL, "operationId" uuid NOT NULL, "workstationId" uuid NOT NULL, "forQuantity" numeric(18,4) NOT NULL, "totalCompletedQty" numeric(18,4) NOT NULL, "totalTimeInMins" numeric(18,4) NOT NULL, CONSTRAINT "PK_4810b52d9df46e7ef0d41beffe3" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_job_cards_company_work_order" ON "job_cards" ("companyId", "workOrderId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "job_card_time_logs" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "fromTime" TIMESTAMP WITH TIME ZONE NOT NULL, "toTime" TIMESTAMP WITH TIME ZONE NOT NULL, "timeInMins" numeric(18,4) NOT NULL, "completedQty" numeric(18,4) NOT NULL, CONSTRAINT "PK_6d71006ed265b11cadc80a16f9b" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_job_card_time_logs_company_parent" ON "job_card_time_logs" ("companyId", "parentId") `,
		);
		await queryRunner.query(`ALTER TABLE "purchase_order_items" ADD "materialRequestItemId" uuid`);
		await queryRunner.query(`ALTER TABLE "stock_entries" ADD "workOrderId" uuid`);
		await queryRunner.query(`ALTER TABLE "stock_entries" ADD "bomId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "stock_entries" ADD "fgCompletedQty" numeric(18,4) NOT NULL DEFAULT 0`,
		);
		await queryRunner.query(`ALTER TABLE "stock_entries" ALTER COLUMN "fgCompletedQty" DROP DEFAULT`);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" ADD "isFinishedItem" boolean NOT NULL DEFAULT false`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" ADD "isScrapItem" boolean NOT NULL DEFAULT false`,
		);
		await queryRunner.query(`ALTER TABLE "companies" ADD "defaultOperatingCostAccountId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "operations" ADD CONSTRAINT "FK_1eb09a21bdef50c6931e60fad62" FOREIGN KEY ("workstationId") REFERENCES "workstations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "routing_operations" ADD CONSTRAINT "FK_14ae49cb45aafb5b2835c2cd0d3" FOREIGN KEY ("parentId") REFERENCES "routings"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "routing_operations" ADD CONSTRAINT "FK_6bf9b34c4adac121773f5e8f4eb" FOREIGN KEY ("operationId") REFERENCES "operations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "routing_operations" ADD CONSTRAINT "FK_ccc9038c66991faf08a8cfcf866" FOREIGN KEY ("workstationId") REFERENCES "workstations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_requests" ADD CONSTRAINT "FK_02316f941b471665a48e9659454" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_requests" ADD CONSTRAINT "FK_c1ef1fc43f83e4e36417a6e28fe" FOREIGN KEY ("setWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_request_items" ADD CONSTRAINT "FK_bee2fce8e6874392202fa9e9da3" FOREIGN KEY ("parentId") REFERENCES "material_requests"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_request_items" ADD CONSTRAINT "FK_1075a940bab1ce8d2d131df2053" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_request_items" ADD CONSTRAINT "FK_8ba3374feb0d551c16ef9fd1940" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_request_items" ADD CONSTRAINT "FK_c9e66b1cf1b75481401e5b4a913" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" ADD CONSTRAINT "FK_c53138f75733ce2737b6ec50818" FOREIGN KEY ("materialRequestItemId") REFERENCES "material_request_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "boms" ADD CONSTRAINT "FK_59659fde3f22d3869fee0f78822" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "boms" ADD CONSTRAINT "FK_1072772e72ad72685a413b88363" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "boms" ADD CONSTRAINT "FK_5e5096507f43a9f969c080d3ab5" FOREIGN KEY ("routingId") REFERENCES "routings"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "boms" ADD CONSTRAINT "FK_e76d12e1c5a0f67495036a87d87" FOREIGN KEY ("buyingPriceListId") REFERENCES "price_lists"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bom_items" ADD CONSTRAINT "FK_b2360c8e474a42371c3c90c706b" FOREIGN KEY ("parentId") REFERENCES "boms"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bom_items" ADD CONSTRAINT "FK_9f0c5f3c5411d6271fc624392ed" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bom_items" ADD CONSTRAINT "FK_9a56a055cbf65b083dcb8cc5814" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bom_items" ADD CONSTRAINT "FK_43b33894ec24ad195df83376d5f" FOREIGN KEY ("bomId") REFERENCES "boms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bom_items" ADD CONSTRAINT "FK_2248bd78f58d55f7ee3bd969a15" FOREIGN KEY ("sourceWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bom_operations" ADD CONSTRAINT "FK_3daacc1d82b163a7b162aa7f677" FOREIGN KEY ("parentId") REFERENCES "boms"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bom_operations" ADD CONSTRAINT "FK_e9e358f8ffca1fb47c567d624c6" FOREIGN KEY ("operationId") REFERENCES "operations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bom_operations" ADD CONSTRAINT "FK_ef5522df6e42f864daf619dac9f" FOREIGN KEY ("workstationId") REFERENCES "workstations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bom_scrap_items" ADD CONSTRAINT "FK_6fb5be8c0c8c43c4c1bc9d41d77" FOREIGN KEY ("parentId") REFERENCES "boms"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "bom_scrap_items" ADD CONSTRAINT "FK_b3dc6eda2979a40657bed30fca7" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plans" ADD CONSTRAINT "FK_171d3990efc1882102b85f3b71e" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plans" ADD CONSTRAINT "FK_335ac22a7103b4138ca4d7c4a86" FOREIGN KEY ("forWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_items" ADD CONSTRAINT "FK_b396ca198d34128783c0258c96b" FOREIGN KEY ("parentId") REFERENCES "production_plans"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_items" ADD CONSTRAINT "FK_56b74482168094dd47b8c8e2132" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_items" ADD CONSTRAINT "FK_0ffa722b23a59cacd8788b54ac9" FOREIGN KEY ("bomId") REFERENCES "boms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_items" ADD CONSTRAINT "FK_4ba8f6c8c5c9f05b30978bfe931" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_items" ADD CONSTRAINT "FK_aa6ff3462c74062eef8b56be309" FOREIGN KEY ("salesOrderItemId") REFERENCES "sales_order_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_material_items" ADD CONSTRAINT "FK_f7297cbed475cfdc372d56387f4" FOREIGN KEY ("parentId") REFERENCES "production_plans"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_material_items" ADD CONSTRAINT "FK_f66a52d45980ac19ba88c4dbae8" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_material_items" ADD CONSTRAINT "FK_cc8e1ec9570f649ceabe79f85f6" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD CONSTRAINT "FK_29f6c1884082ee6f535aed93660" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD CONSTRAINT "FK_3b84599407f3b29effc8a325be0" FOREIGN KEY ("productionItemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD CONSTRAINT "FK_25951d6f023e6728c53c71ee6b4" FOREIGN KEY ("bomId") REFERENCES "boms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD CONSTRAINT "FK_283b4105120f569eec56331233f" FOREIGN KEY ("sourceWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD CONSTRAINT "FK_97d87474effdcb1e5acd4c35556" FOREIGN KEY ("wipWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD CONSTRAINT "FK_3eb66f2fc5bb1cce8a8c83ac316" FOREIGN KEY ("fgWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD CONSTRAINT "FK_e0fab299a73826643b2e6cedc71" FOREIGN KEY ("scrapWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD CONSTRAINT "FK_737df62e9d8b58e876ad0d2ecac" FOREIGN KEY ("salesOrderItemId") REFERENCES "sales_order_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD CONSTRAINT "FK_2e3aeaaa92c42f8a55a0b0bf927" FOREIGN KEY ("productionPlanItemId") REFERENCES "production_plan_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_items" ADD CONSTRAINT "FK_d0462dbef0a53d258447c32039d" FOREIGN KEY ("parentId") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_items" ADD CONSTRAINT "FK_7c5d5ad4322f9ddd296b14f9cc7" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_items" ADD CONSTRAINT "FK_49fd19c9fef08b958df4e877770" FOREIGN KEY ("sourceWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_operations" ADD CONSTRAINT "FK_a10cb66cb94358d14621d49ba2f" FOREIGN KEY ("parentId") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_operations" ADD CONSTRAINT "FK_fa346b5622f281dd8534007cdba" FOREIGN KEY ("operationId") REFERENCES "operations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_operations" ADD CONSTRAINT "FK_88f0be10feb4f5961dbbdeb4cd6" FOREIGN KEY ("workstationId") REFERENCES "workstations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "job_cards" ADD CONSTRAINT "FK_4810b52d9df46e7ef0d41beffe3" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "job_cards" ADD CONSTRAINT "FK_7c823e09b46f112d3be1f1b99d1" FOREIGN KEY ("workOrderId") REFERENCES "work_orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "job_cards" ADD CONSTRAINT "FK_1854eab1d1036c24c1a1a02b513" FOREIGN KEY ("workOrderOperationId") REFERENCES "work_order_operations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "job_cards" ADD CONSTRAINT "FK_431e6d92d5ac90e131abb21ec72" FOREIGN KEY ("operationId") REFERENCES "operations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "job_cards" ADD CONSTRAINT "FK_97e8c2405da431db81781f0f1ac" FOREIGN KEY ("workstationId") REFERENCES "workstations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "job_card_time_logs" ADD CONSTRAINT "FK_255e89f138caca99dbeac9536f5" FOREIGN KEY ("parentId") REFERENCES "job_cards"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entries" ADD CONSTRAINT "FK_2cad8c1f44046060b9003880ec4" FOREIGN KEY ("workOrderId") REFERENCES "work_orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entries" ADD CONSTRAINT "FK_b50bdaa9b1080aa417fbeb8b6d1" FOREIGN KEY ("bomId") REFERENCES "boms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "companies" ADD CONSTRAINT "FK_886be43699545a979a55fabd39c" FOREIGN KEY ("defaultOperatingCostAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(`UPDATE "companies" c SET "defaultOperatingCostAccountId" = (SELECT id FROM accounts a
			WHERE a."companyId" = c.id AND a.name = 'Expenses Included In Valuation' AND NOT a."isGroup" LIMIT 1)`);
		await queryRunner.query(`INSERT INTO "role_permissions" ("companyId", "roleId", "resource", "action")
			SELECT r."companyId", r.id, x.resource, x.action FROM roles r
			JOIN (VALUES ('Manufacturing User', 'manufacturing', 'submit'), ('Manufacturing User', 'manufacturing', 'cancel'),
				('Manufacturing User', 'stock', 'read'), ('Manufacturing User', 'stock', 'create'), ('Manufacturing User', 'stock', 'write'),
				('Manufacturing User', 'stock', 'submit'), ('Manufacturing User', 'stock', 'cancel'), ('Manufacturing User', 'setup', 'read'),
				('Manufacturing Manager', 'stock', 'create'), ('Manufacturing Manager', 'stock', 'write'),
				('Manufacturing Manager', 'stock', 'submit'), ('Manufacturing Manager', 'stock', 'cancel'),
				('Purchase User', 'stock', 'read'), ('Purchase Manager', 'stock', 'read')) AS x(role, resource, action)
			ON x.role = r.name ON CONFLICT DO NOTHING`);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DELETE FROM "role_permissions" p USING roles r WHERE r.id = p."roleId" AND (
			(r.name = 'Manufacturing User' AND (p.resource = 'stock' OR p.action IN ('submit', 'cancel') OR p.resource = 'setup'))
			OR (r.name = 'Manufacturing Manager' AND p.resource = 'stock' AND p.action <> 'read')
			OR (r.name IN ('Purchase User', 'Purchase Manager') AND p.resource = 'stock'))`);
		await queryRunner.query(`ALTER TABLE "companies" DROP CONSTRAINT "FK_886be43699545a979a55fabd39c"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP CONSTRAINT "FK_b50bdaa9b1080aa417fbeb8b6d1"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP CONSTRAINT "FK_2cad8c1f44046060b9003880ec4"`);
		await queryRunner.query(
			`ALTER TABLE "job_card_time_logs" DROP CONSTRAINT "FK_255e89f138caca99dbeac9536f5"`,
		);
		await queryRunner.query(`ALTER TABLE "job_cards" DROP CONSTRAINT "FK_97e8c2405da431db81781f0f1ac"`);
		await queryRunner.query(`ALTER TABLE "job_cards" DROP CONSTRAINT "FK_431e6d92d5ac90e131abb21ec72"`);
		await queryRunner.query(`ALTER TABLE "job_cards" DROP CONSTRAINT "FK_1854eab1d1036c24c1a1a02b513"`);
		await queryRunner.query(`ALTER TABLE "job_cards" DROP CONSTRAINT "FK_7c823e09b46f112d3be1f1b99d1"`);
		await queryRunner.query(`ALTER TABLE "job_cards" DROP CONSTRAINT "FK_4810b52d9df46e7ef0d41beffe3"`);
		await queryRunner.query(
			`ALTER TABLE "work_order_operations" DROP CONSTRAINT "FK_88f0be10feb4f5961dbbdeb4cd6"`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_operations" DROP CONSTRAINT "FK_fa346b5622f281dd8534007cdba"`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_operations" DROP CONSTRAINT "FK_a10cb66cb94358d14621d49ba2f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_items" DROP CONSTRAINT "FK_49fd19c9fef08b958df4e877770"`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_items" DROP CONSTRAINT "FK_7c5d5ad4322f9ddd296b14f9cc7"`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_order_items" DROP CONSTRAINT "FK_d0462dbef0a53d258447c32039d"`,
		);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP CONSTRAINT "FK_2e3aeaaa92c42f8a55a0b0bf927"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP CONSTRAINT "FK_737df62e9d8b58e876ad0d2ecac"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP CONSTRAINT "FK_e0fab299a73826643b2e6cedc71"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP CONSTRAINT "FK_3eb66f2fc5bb1cce8a8c83ac316"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP CONSTRAINT "FK_97d87474effdcb1e5acd4c35556"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP CONSTRAINT "FK_283b4105120f569eec56331233f"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP CONSTRAINT "FK_25951d6f023e6728c53c71ee6b4"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP CONSTRAINT "FK_3b84599407f3b29effc8a325be0"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP CONSTRAINT "FK_29f6c1884082ee6f535aed93660"`);
		await queryRunner.query(
			`ALTER TABLE "production_plan_material_items" DROP CONSTRAINT "FK_cc8e1ec9570f649ceabe79f85f6"`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_material_items" DROP CONSTRAINT "FK_f66a52d45980ac19ba88c4dbae8"`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_material_items" DROP CONSTRAINT "FK_f7297cbed475cfdc372d56387f4"`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_items" DROP CONSTRAINT "FK_aa6ff3462c74062eef8b56be309"`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_items" DROP CONSTRAINT "FK_4ba8f6c8c5c9f05b30978bfe931"`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_items" DROP CONSTRAINT "FK_0ffa722b23a59cacd8788b54ac9"`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_items" DROP CONSTRAINT "FK_56b74482168094dd47b8c8e2132"`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plan_items" DROP CONSTRAINT "FK_b396ca198d34128783c0258c96b"`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plans" DROP CONSTRAINT "FK_335ac22a7103b4138ca4d7c4a86"`,
		);
		await queryRunner.query(
			`ALTER TABLE "production_plans" DROP CONSTRAINT "FK_171d3990efc1882102b85f3b71e"`,
		);
		await queryRunner.query(`ALTER TABLE "bom_scrap_items" DROP CONSTRAINT "FK_b3dc6eda2979a40657bed30fca7"`);
		await queryRunner.query(`ALTER TABLE "bom_scrap_items" DROP CONSTRAINT "FK_6fb5be8c0c8c43c4c1bc9d41d77"`);
		await queryRunner.query(`ALTER TABLE "bom_operations" DROP CONSTRAINT "FK_ef5522df6e42f864daf619dac9f"`);
		await queryRunner.query(`ALTER TABLE "bom_operations" DROP CONSTRAINT "FK_e9e358f8ffca1fb47c567d624c6"`);
		await queryRunner.query(`ALTER TABLE "bom_operations" DROP CONSTRAINT "FK_3daacc1d82b163a7b162aa7f677"`);
		await queryRunner.query(`ALTER TABLE "bom_items" DROP CONSTRAINT "FK_2248bd78f58d55f7ee3bd969a15"`);
		await queryRunner.query(`ALTER TABLE "bom_items" DROP CONSTRAINT "FK_43b33894ec24ad195df83376d5f"`);
		await queryRunner.query(`ALTER TABLE "bom_items" DROP CONSTRAINT "FK_9a56a055cbf65b083dcb8cc5814"`);
		await queryRunner.query(`ALTER TABLE "bom_items" DROP CONSTRAINT "FK_9f0c5f3c5411d6271fc624392ed"`);
		await queryRunner.query(`ALTER TABLE "bom_items" DROP CONSTRAINT "FK_b2360c8e474a42371c3c90c706b"`);
		await queryRunner.query(`ALTER TABLE "boms" DROP CONSTRAINT "FK_e76d12e1c5a0f67495036a87d87"`);
		await queryRunner.query(`ALTER TABLE "boms" DROP CONSTRAINT "FK_5e5096507f43a9f969c080d3ab5"`);
		await queryRunner.query(`ALTER TABLE "boms" DROP CONSTRAINT "FK_1072772e72ad72685a413b88363"`);
		await queryRunner.query(`ALTER TABLE "boms" DROP CONSTRAINT "FK_59659fde3f22d3869fee0f78822"`);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" DROP CONSTRAINT "FK_c53138f75733ce2737b6ec50818"`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_request_items" DROP CONSTRAINT "FK_c9e66b1cf1b75481401e5b4a913"`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_request_items" DROP CONSTRAINT "FK_8ba3374feb0d551c16ef9fd1940"`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_request_items" DROP CONSTRAINT "FK_1075a940bab1ce8d2d131df2053"`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_request_items" DROP CONSTRAINT "FK_bee2fce8e6874392202fa9e9da3"`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_requests" DROP CONSTRAINT "FK_c1ef1fc43f83e4e36417a6e28fe"`,
		);
		await queryRunner.query(
			`ALTER TABLE "material_requests" DROP CONSTRAINT "FK_02316f941b471665a48e9659454"`,
		);
		await queryRunner.query(
			`ALTER TABLE "routing_operations" DROP CONSTRAINT "FK_ccc9038c66991faf08a8cfcf866"`,
		);
		await queryRunner.query(
			`ALTER TABLE "routing_operations" DROP CONSTRAINT "FK_6bf9b34c4adac121773f5e8f4eb"`,
		);
		await queryRunner.query(
			`ALTER TABLE "routing_operations" DROP CONSTRAINT "FK_14ae49cb45aafb5b2835c2cd0d3"`,
		);
		await queryRunner.query(`ALTER TABLE "operations" DROP CONSTRAINT "FK_1eb09a21bdef50c6931e60fad62"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "defaultOperatingCostAccountId"`);
		await queryRunner.query(`ALTER TABLE "stock_entry_items" DROP COLUMN "isScrapItem"`);
		await queryRunner.query(`ALTER TABLE "stock_entry_items" DROP COLUMN "isFinishedItem"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP COLUMN "fgCompletedQty"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP COLUMN "bomId"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP COLUMN "workOrderId"`);
		await queryRunner.query(`ALTER TABLE "purchase_order_items" DROP COLUMN "materialRequestItemId"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_job_card_time_logs_company_parent"`);
		await queryRunner.query(`DROP TABLE "job_card_time_logs"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_job_cards_company_work_order"`);
		await queryRunner.query(`DROP TABLE "job_cards"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_work_order_operations_company_parent"`);
		await queryRunner.query(`DROP TABLE "work_order_operations"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_work_order_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "work_order_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_work_orders_company_item"`);
		await queryRunner.query(`DROP TABLE "work_orders"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_production_plan_material_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "production_plan_material_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_production_plan_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "production_plan_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_production_plans_company_date"`);
		await queryRunner.query(`DROP TABLE "production_plans"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_bom_scrap_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "bom_scrap_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_bom_operations_company_parent"`);
		await queryRunner.query(`DROP TABLE "bom_operations"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_bom_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "bom_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_boms_company_item"`);
		await queryRunner.query(`DROP TABLE "boms"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_material_request_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "material_request_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_material_requests_company_date"`);
		await queryRunner.query(`DROP TABLE "material_requests"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_routing_operations_company_parent"`);
		await queryRunner.query(`DROP TABLE "routing_operations"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_routings_company_name"`);
		await queryRunner.query(`DROP TABLE "routings"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_operations_company_name"`);
		await queryRunner.query(`DROP TABLE "operations"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_workstations_company_name"`);
		await queryRunner.query(`DROP TABLE "workstations"`);
	}
}

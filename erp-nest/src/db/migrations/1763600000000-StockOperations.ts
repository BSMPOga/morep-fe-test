import { MigrationInterface, QueryRunner } from "typeorm";

// Stock operations: quality inspections (with parameters and templates), landed cost vouchers, putaway rules, pick
// lists, packing slips and shipments. Items gain inspection and weight fields; receipts and stock entries gain Apply
// Putaway Rule; sales order rows their picked quantity (0 for existing rows); stock ledger rows `adjustsId` for
// value-only landed cost rows.

export class StockOperations1763600000000 implements MigrationInterface {
	name = "StockOperations1763600000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "quality_inspection_parameters" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "description" text, CONSTRAINT "PK_ab0ccaffd65476db70f205867d0" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_quality_inspection_parameters_company_name" ON "quality_inspection_parameters" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "quality_inspection_templates" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_928a99d7261fb224322097e150f" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_quality_inspection_templates_company_name" ON "quality_inspection_templates" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "quality_inspection_template_parameters" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "parameterId" uuid NOT NULL, "numeric" boolean NOT NULL DEFAULT true, "minValue" numeric(18,4), "maxValue" numeric(18,4), "value" character varying, CONSTRAINT "PK_36e3890a13b2f471234d3de9248" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_quality_inspection_template_parameters_company_parent" ON "quality_inspection_template_parameters" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "putaway_rules" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "itemId" uuid NOT NULL, "warehouseId" uuid NOT NULL, "capacity" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockCapacity" numeric(18,4) NOT NULL, "priority" integer NOT NULL DEFAULT '1', "disable" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_7e90c0474b0fe128ced8cdc1315" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_putaway_rules_company_item_warehouse" ON "putaway_rules" ("companyId", "itemId", "warehouseId") `,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_putaway_rules_company_name" ON "putaway_rules" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "quality_inspections" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "referenceType" character varying NOT NULL, "referenceId" uuid NOT NULL, "itemId" uuid NOT NULL, "batchId" uuid, "reportDate" date NOT NULL, "sampleSize" numeric(18,4) NOT NULL, "inspectedBy" character varying, "templateId" uuid, "manualInspection" boolean NOT NULL DEFAULT false, "status" character varying NOT NULL, "remarks" text, CONSTRAINT "PK_95d9caed0d2abaff779a8fd4300" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_quality_inspections_company_reference" ON "quality_inspections" ("companyId", "referenceId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "quality_inspection_readings" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "parameterId" uuid NOT NULL, "numeric" boolean NOT NULL DEFAULT true, "minValue" numeric(18,4), "maxValue" numeric(18,4), "value" character varying, "reading" text, "manualInspection" boolean NOT NULL DEFAULT false, "status" character varying, CONSTRAINT "PK_69d15c9e0214c203d7752a328fd" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_quality_inspection_readings_company_parent" ON "quality_inspection_readings" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "landed_cost_vouchers" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "postingDate" date NOT NULL, "distributeChargesBasedOn" character varying NOT NULL, "totalTaxesAndCharges" numeric(18,4) NOT NULL, CONSTRAINT "PK_4d9a7dba29f272a57724794da58" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_landed_cost_vouchers_company_date" ON "landed_cost_vouchers" ("companyId", "postingDate") `,
		);
		await queryRunner.query(
			`CREATE TABLE "landed_cost_receipts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "receiptDocumentType" character varying NOT NULL, "receiptDocumentId" uuid NOT NULL, "supplierId" uuid NOT NULL, "postingDate" date NOT NULL, "grandTotal" numeric(18,4) NOT NULL, CONSTRAINT "PK_6fa00c2ab4fcc05f2af02c66674" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_landed_cost_receipts_company_receipt" ON "landed_cost_receipts" ("companyId", "receiptDocumentId") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_landed_cost_receipts_company_parent" ON "landed_cost_receipts" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "landed_cost_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "receiptDocumentType" character varying NOT NULL, "receiptDocumentId" uuid NOT NULL, "receiptItemId" uuid NOT NULL, "itemId" uuid NOT NULL, "warehouseId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "applicableCharges" numeric(18,4) NOT NULL, "costCenterId" uuid, "onHandCharges" numeric(18,4) NOT NULL, "usedCharges" numeric(18,4) NOT NULL, CONSTRAINT "PK_2f9ff08ae832bbffc8b2a249194" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_landed_cost_items_company_parent" ON "landed_cost_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "landed_cost_taxes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "expenseAccountId" uuid NOT NULL, "description" text, "amount" numeric(18,4) NOT NULL, CONSTRAINT "PK_e63a9af5d99ba796f560ea558a2" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_landed_cost_taxes_company_parent" ON "landed_cost_taxes" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "pick_lists" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "purpose" character varying NOT NULL, "customerId" uuid, "parentWarehouseId" uuid, "pickManually" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_b2f47c787eadd2d040726f21f83" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_pick_lists_company_customer" ON "pick_lists" ("companyId", "customerId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "pick_list_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "warehouseId" uuid, "batchId" uuid, "serialNos" text array, "salesOrderItemId" uuid, "pickedQty" numeric(18,4) NOT NULL, "deliveredQty" numeric(18,4) NOT NULL, CONSTRAINT "PK_9dcc76a43d958a92f4471eb4b32" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_pick_list_items_company_item" ON "pick_list_items" ("companyId", "itemId") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_pick_list_items_company_parent" ON "pick_list_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "packing_slips" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "deliveryNoteId" uuid NOT NULL, "fromCaseNo" integer NOT NULL, "toCaseNo" integer NOT NULL, "netWeightPkg" numeric(18,4) NOT NULL, "grossWeightPkg" numeric(18,4), "weightUomId" uuid, CONSTRAINT "PK_f794f999913c7f8c07080a03ac4" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_packing_slips_company_delivery_note" ON "packing_slips" ("companyId", "deliveryNoteId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "packing_slip_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "netWeight" numeric(18,4) NOT NULL, "weightUomId" uuid, "description" text, CONSTRAINT "PK_c893449630d41699c16c1b84673" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_packing_slip_items_company_parent" ON "packing_slip_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "shipments" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "pickupFromType" character varying NOT NULL, "pickupPartyId" uuid, "pickupAddress" text, "pickupContactName" character varying, "pickupContactPhone" character varying, "pickupContactEmail" character varying, "deliveryToType" character varying NOT NULL, "deliveryPartyId" uuid, "deliveryAddress" text, "deliveryContactName" character varying, "deliveryContactPhone" character varying, "deliveryContactEmail" character varying, "pickupDate" date NOT NULL, "pickupFrom" TIME NOT NULL, "pickupTo" TIME NOT NULL, "shipmentType" character varying NOT NULL, "pickupType" character varying NOT NULL, "descriptionOfContent" text, "valueOfGoods" numeric(18,4) NOT NULL, "totalWeight" numeric(18,4) NOT NULL, "booked" boolean NOT NULL DEFAULT false, "serviceProvider" character varying, "carrier" character varying, "carrierService" character varying, "awbNumber" character varying, "shipmentAmount" numeric(18,4), "trackingUrl" text, "trackingStatus" character varying, "trackingStatusInfo" text, CONSTRAINT "PK_6deda4532ac542a93eab214b564" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_shipments_company_pickup_date" ON "shipments" ("companyId", "pickupDate") `,
		);
		await queryRunner.query(
			`CREATE TABLE "shipment_delivery_notes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "deliveryNoteId" uuid NOT NULL, "grandTotal" numeric(18,4) NOT NULL, CONSTRAINT "PK_9a56f7e7b28bdb084398419ea3c" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_shipment_delivery_notes_company_parent" ON "shipment_delivery_notes" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "shipment_parcels" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "length" numeric(18,4) NOT NULL, "width" numeric(18,4) NOT NULL, "height" numeric(18,4) NOT NULL, "weight" numeric(18,4) NOT NULL, "count" integer NOT NULL DEFAULT '1', CONSTRAINT "PK_a702b4f77f46bbbc0cb7aa89a5a" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_shipment_parcels_company_parent" ON "shipment_parcels" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`ALTER TABLE "items" ADD "inspectionRequiredBeforePurchase" boolean NOT NULL DEFAULT false`,
		);
		await queryRunner.query(
			`ALTER TABLE "items" ADD "inspectionRequiredBeforeDelivery" boolean NOT NULL DEFAULT false`,
		);
		await queryRunner.query(`ALTER TABLE "items" ADD "qualityInspectionTemplateId" uuid`);
		await queryRunner.query(`ALTER TABLE "items" ADD "weightPerUnit" numeric(18,4)`);
		await queryRunner.query(`ALTER TABLE "items" ADD "weightUomId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" ADD "applyPutawayRule" boolean NOT NULL DEFAULT false`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" ADD "pickedQty" numeric(18,4) NOT NULL DEFAULT 0`,
		);
		await queryRunner.query(`ALTER TABLE "sales_order_items" ALTER COLUMN "pickedQty" DROP DEFAULT`);
		await queryRunner.query(`ALTER TABLE "delivery_note_items" ADD "pickListItemId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "stock_entries" ADD "applyPutawayRule" boolean NOT NULL DEFAULT false`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entries" ADD "inspectionRequired" boolean NOT NULL DEFAULT false`,
		);
		await queryRunner.query(`ALTER TABLE "stock_entry_items" ADD "pickListItemId" uuid`);
		await queryRunner.query(`ALTER TABLE "stock_ledger_entries" ADD "adjustsId" bigint`);
		await queryRunner.query(
			`ALTER TABLE "quality_inspection_template_parameters" ADD CONSTRAINT "FK_295de78fa0b97b6288c52dc1ec5" FOREIGN KEY ("parentId") REFERENCES "quality_inspection_templates"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspection_template_parameters" ADD CONSTRAINT "FK_d648098764c45e7ce93ea940140" FOREIGN KEY ("parameterId") REFERENCES "quality_inspection_parameters"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "items" ADD CONSTRAINT "FK_cf0336d072a6508e578bce5e0b9" FOREIGN KEY ("qualityInspectionTemplateId") REFERENCES "quality_inspection_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "items" ADD CONSTRAINT "FK_0653fd3d2520569d3cb6da6a7c9" FOREIGN KEY ("weightUomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "putaway_rules" ADD CONSTRAINT "FK_0849f94df792530f9c800dce5f0" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "putaway_rules" ADD CONSTRAINT "FK_268caa836c1618d72be3df9b2cc" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "putaway_rules" ADD CONSTRAINT "FK_d44218c9505904294d3841442e1" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_78a6fe5548ef6c7e0f25afd9d55" FOREIGN KEY ("pickListItemId") REFERENCES "pick_list_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspections" ADD CONSTRAINT "FK_95d9caed0d2abaff779a8fd4300" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspections" ADD CONSTRAINT "FK_36dc08f6f63e78c178dd014bd01" FOREIGN KEY ("referenceId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspections" ADD CONSTRAINT "FK_5f976dc0382e3c06306ebf4d674" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspections" ADD CONSTRAINT "FK_069142060c2231c3f5230b4aa0e" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspections" ADD CONSTRAINT "FK_0662a01e37ff7d5bcaf110d72db" FOREIGN KEY ("templateId") REFERENCES "quality_inspection_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspection_readings" ADD CONSTRAINT "FK_f2394abf4804d9b9e0c9be6e96d" FOREIGN KEY ("parentId") REFERENCES "quality_inspections"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspection_readings" ADD CONSTRAINT "FK_fa35b4c062d7d3a8ae793e4fa85" FOREIGN KEY ("parameterId") REFERENCES "quality_inspection_parameters"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_vouchers" ADD CONSTRAINT "FK_4d9a7dba29f272a57724794da58" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_receipts" ADD CONSTRAINT "FK_2f3b4f7600d5b75f80ce0c8dab7" FOREIGN KEY ("parentId") REFERENCES "landed_cost_vouchers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_receipts" ADD CONSTRAINT "FK_9270218854aa036a19224ef489d" FOREIGN KEY ("receiptDocumentId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_items" ADD CONSTRAINT "FK_2a1f1c3f2e4f9e192abf79701c8" FOREIGN KEY ("parentId") REFERENCES "landed_cost_vouchers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_items" ADD CONSTRAINT "FK_1a996345f968c824a8a16f4d407" FOREIGN KEY ("receiptDocumentId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_items" ADD CONSTRAINT "FK_7773cf268b793e0908dd0d64778" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_items" ADD CONSTRAINT "FK_3d3b5cc7a1f3f487eb2afffba45" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_items" ADD CONSTRAINT "FK_91658385d82b97758d234307b53" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_taxes" ADD CONSTRAINT "FK_a6d636e09f9cfc6f7502702a3ee" FOREIGN KEY ("parentId") REFERENCES "landed_cost_vouchers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_taxes" ADD CONSTRAINT "FK_e88db37d50c7a7f6ff9235ab1b2" FOREIGN KEY ("expenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pick_lists" ADD CONSTRAINT "FK_b2f47c787eadd2d040726f21f83" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pick_lists" ADD CONSTRAINT "FK_1cddc21f68ec8931e1504a7ad0a" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pick_lists" ADD CONSTRAINT "FK_a0d9141dea005008f576448e340" FOREIGN KEY ("parentWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pick_list_items" ADD CONSTRAINT "FK_aa95fd1e8507a558ce969907bca" FOREIGN KEY ("parentId") REFERENCES "pick_lists"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pick_list_items" ADD CONSTRAINT "FK_710869200dc49bffd1ef9168beb" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pick_list_items" ADD CONSTRAINT "FK_42493238bb5f5d860a4a3743337" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pick_list_items" ADD CONSTRAINT "FK_fd1dcfbfe3213a5ccb070fc717b" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pick_list_items" ADD CONSTRAINT "FK_a7b8b8ac2672868c366a2abb043" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pick_list_items" ADD CONSTRAINT "FK_899c2e65957670932a757195ed5" FOREIGN KEY ("salesOrderItemId") REFERENCES "sales_order_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "packing_slips" ADD CONSTRAINT "FK_f794f999913c7f8c07080a03ac4" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "packing_slips" ADD CONSTRAINT "FK_59b945a3c4fe41f7e00753cbd73" FOREIGN KEY ("deliveryNoteId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "packing_slips" ADD CONSTRAINT "FK_c2889e82f47782456e7d59486d9" FOREIGN KEY ("weightUomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "packing_slip_items" ADD CONSTRAINT "FK_fe48ee59dfda5faeb8b210e497f" FOREIGN KEY ("parentId") REFERENCES "packing_slips"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "packing_slip_items" ADD CONSTRAINT "FK_740ef9cb21d59efa4d0660d9f04" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "packing_slip_items" ADD CONSTRAINT "FK_f60c31dc72cd795c16f11f4ed4c" FOREIGN KEY ("weightUomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "shipments" ADD CONSTRAINT "FK_6deda4532ac542a93eab214b564" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "shipment_delivery_notes" ADD CONSTRAINT "FK_add7458923bf0c9b790bc7695c9" FOREIGN KEY ("parentId") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "shipment_delivery_notes" ADD CONSTRAINT "FK_20719b3ab45e7569e11c8e5e343" FOREIGN KEY ("deliveryNoteId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "shipment_parcels" ADD CONSTRAINT "FK_94bd3044df904c576edc32421dd" FOREIGN KEY ("parentId") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" ADD CONSTRAINT "FK_b283169757e51f469d79253bacf" FOREIGN KEY ("pickListItemId") REFERENCES "pick_list_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" DROP CONSTRAINT "FK_b283169757e51f469d79253bacf"`,
		);
		await queryRunner.query(
			`ALTER TABLE "shipment_parcels" DROP CONSTRAINT "FK_94bd3044df904c576edc32421dd"`,
		);
		await queryRunner.query(
			`ALTER TABLE "shipment_delivery_notes" DROP CONSTRAINT "FK_20719b3ab45e7569e11c8e5e343"`,
		);
		await queryRunner.query(
			`ALTER TABLE "shipment_delivery_notes" DROP CONSTRAINT "FK_add7458923bf0c9b790bc7695c9"`,
		);
		await queryRunner.query(`ALTER TABLE "shipments" DROP CONSTRAINT "FK_6deda4532ac542a93eab214b564"`);
		await queryRunner.query(
			`ALTER TABLE "packing_slip_items" DROP CONSTRAINT "FK_f60c31dc72cd795c16f11f4ed4c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "packing_slip_items" DROP CONSTRAINT "FK_740ef9cb21d59efa4d0660d9f04"`,
		);
		await queryRunner.query(
			`ALTER TABLE "packing_slip_items" DROP CONSTRAINT "FK_fe48ee59dfda5faeb8b210e497f"`,
		);
		await queryRunner.query(`ALTER TABLE "packing_slips" DROP CONSTRAINT "FK_c2889e82f47782456e7d59486d9"`);
		await queryRunner.query(`ALTER TABLE "packing_slips" DROP CONSTRAINT "FK_59b945a3c4fe41f7e00753cbd73"`);
		await queryRunner.query(`ALTER TABLE "packing_slips" DROP CONSTRAINT "FK_f794f999913c7f8c07080a03ac4"`);
		await queryRunner.query(`ALTER TABLE "pick_list_items" DROP CONSTRAINT "FK_899c2e65957670932a757195ed5"`);
		await queryRunner.query(`ALTER TABLE "pick_list_items" DROP CONSTRAINT "FK_a7b8b8ac2672868c366a2abb043"`);
		await queryRunner.query(`ALTER TABLE "pick_list_items" DROP CONSTRAINT "FK_fd1dcfbfe3213a5ccb070fc717b"`);
		await queryRunner.query(`ALTER TABLE "pick_list_items" DROP CONSTRAINT "FK_42493238bb5f5d860a4a3743337"`);
		await queryRunner.query(`ALTER TABLE "pick_list_items" DROP CONSTRAINT "FK_710869200dc49bffd1ef9168beb"`);
		await queryRunner.query(`ALTER TABLE "pick_list_items" DROP CONSTRAINT "FK_aa95fd1e8507a558ce969907bca"`);
		await queryRunner.query(`ALTER TABLE "pick_lists" DROP CONSTRAINT "FK_a0d9141dea005008f576448e340"`);
		await queryRunner.query(`ALTER TABLE "pick_lists" DROP CONSTRAINT "FK_1cddc21f68ec8931e1504a7ad0a"`);
		await queryRunner.query(`ALTER TABLE "pick_lists" DROP CONSTRAINT "FK_b2f47c787eadd2d040726f21f83"`);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_taxes" DROP CONSTRAINT "FK_e88db37d50c7a7f6ff9235ab1b2"`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_taxes" DROP CONSTRAINT "FK_a6d636e09f9cfc6f7502702a3ee"`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_items" DROP CONSTRAINT "FK_91658385d82b97758d234307b53"`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_items" DROP CONSTRAINT "FK_3d3b5cc7a1f3f487eb2afffba45"`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_items" DROP CONSTRAINT "FK_7773cf268b793e0908dd0d64778"`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_items" DROP CONSTRAINT "FK_1a996345f968c824a8a16f4d407"`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_items" DROP CONSTRAINT "FK_2a1f1c3f2e4f9e192abf79701c8"`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_receipts" DROP CONSTRAINT "FK_9270218854aa036a19224ef489d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_receipts" DROP CONSTRAINT "FK_2f3b4f7600d5b75f80ce0c8dab7"`,
		);
		await queryRunner.query(
			`ALTER TABLE "landed_cost_vouchers" DROP CONSTRAINT "FK_4d9a7dba29f272a57724794da58"`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspection_readings" DROP CONSTRAINT "FK_fa35b4c062d7d3a8ae793e4fa85"`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspection_readings" DROP CONSTRAINT "FK_f2394abf4804d9b9e0c9be6e96d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspections" DROP CONSTRAINT "FK_0662a01e37ff7d5bcaf110d72db"`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspections" DROP CONSTRAINT "FK_069142060c2231c3f5230b4aa0e"`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspections" DROP CONSTRAINT "FK_5f976dc0382e3c06306ebf4d674"`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspections" DROP CONSTRAINT "FK_36dc08f6f63e78c178dd014bd01"`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspections" DROP CONSTRAINT "FK_95d9caed0d2abaff779a8fd4300"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_78a6fe5548ef6c7e0f25afd9d55"`,
		);
		await queryRunner.query(`ALTER TABLE "putaway_rules" DROP CONSTRAINT "FK_d44218c9505904294d3841442e1"`);
		await queryRunner.query(`ALTER TABLE "putaway_rules" DROP CONSTRAINT "FK_268caa836c1618d72be3df9b2cc"`);
		await queryRunner.query(`ALTER TABLE "putaway_rules" DROP CONSTRAINT "FK_0849f94df792530f9c800dce5f0"`);
		await queryRunner.query(`ALTER TABLE "items" DROP CONSTRAINT "FK_0653fd3d2520569d3cb6da6a7c9"`);
		await queryRunner.query(`ALTER TABLE "items" DROP CONSTRAINT "FK_cf0336d072a6508e578bce5e0b9"`);
		await queryRunner.query(
			`ALTER TABLE "quality_inspection_template_parameters" DROP CONSTRAINT "FK_d648098764c45e7ce93ea940140"`,
		);
		await queryRunner.query(
			`ALTER TABLE "quality_inspection_template_parameters" DROP CONSTRAINT "FK_295de78fa0b97b6288c52dc1ec5"`,
		);
		await queryRunner.query(`ALTER TABLE "stock_ledger_entries" DROP COLUMN "adjustsId"`);
		await queryRunner.query(`ALTER TABLE "stock_entry_items" DROP COLUMN "pickListItemId"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP COLUMN "inspectionRequired"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP COLUMN "applyPutawayRule"`);
		await queryRunner.query(`ALTER TABLE "delivery_note_items" DROP COLUMN "pickListItemId"`);
		await queryRunner.query(`ALTER TABLE "sales_order_items" DROP COLUMN "pickedQty"`);
		await queryRunner.query(`ALTER TABLE "purchase_receipts" DROP COLUMN "applyPutawayRule"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "weightUomId"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "weightPerUnit"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "qualityInspectionTemplateId"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "inspectionRequiredBeforeDelivery"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "inspectionRequiredBeforePurchase"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_shipment_parcels_company_parent"`);
		await queryRunner.query(`DROP TABLE "shipment_parcels"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_shipment_delivery_notes_company_parent"`);
		await queryRunner.query(`DROP TABLE "shipment_delivery_notes"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_shipments_company_pickup_date"`);
		await queryRunner.query(`DROP TABLE "shipments"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_packing_slip_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "packing_slip_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_packing_slips_company_delivery_note"`);
		await queryRunner.query(`DROP TABLE "packing_slips"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_pick_list_items_company_parent"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_pick_list_items_company_item"`);
		await queryRunner.query(`DROP TABLE "pick_list_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_pick_lists_company_customer"`);
		await queryRunner.query(`DROP TABLE "pick_lists"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_landed_cost_taxes_company_parent"`);
		await queryRunner.query(`DROP TABLE "landed_cost_taxes"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_landed_cost_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "landed_cost_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_landed_cost_receipts_company_parent"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_landed_cost_receipts_company_receipt"`);
		await queryRunner.query(`DROP TABLE "landed_cost_receipts"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_landed_cost_vouchers_company_date"`);
		await queryRunner.query(`DROP TABLE "landed_cost_vouchers"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_quality_inspection_readings_company_parent"`);
		await queryRunner.query(`DROP TABLE "quality_inspection_readings"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_quality_inspections_company_reference"`);
		await queryRunner.query(`DROP TABLE "quality_inspections"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_putaway_rules_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_putaway_rules_company_item_warehouse"`);
		await queryRunner.query(`DROP TABLE "putaway_rules"`);
		await queryRunner.query(
			`DROP INDEX "public"."IDX_quality_inspection_template_parameters_company_parent"`,
		);
		await queryRunner.query(`DROP TABLE "quality_inspection_template_parameters"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_quality_inspection_templates_company_name"`);
		await queryRunner.query(`DROP TABLE "quality_inspection_templates"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_quality_inspection_parameters_company_name"`);
		await queryRunner.query(`DROP TABLE "quality_inspection_parameters"`);
	}
}

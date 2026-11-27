import { MigrationInterface, QueryRunner } from "typeorm";

// Stock: purchase receipts, delivery notes, the typed stock entry, stock reconciliations, batches and serial numbers
// (on the stock ledger too), receipt and delivery note links on invoices, CWIP and asset receipts, asset
// capitalizations and repair spare parts. Existing companies get their CWIP and Asset Received But Not Billed accounts
// and ERPNext's Stock User submit rights; stock entries saved in the old payload form move into the new tables.

export class Stock1763200000000 implements MigrationInterface {
	name = "Stock1763200000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "batches" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "itemId" uuid NOT NULL, "manufacturingDate" date NOT NULL, "expiryDate" date, "description" text, "disabled" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_55e7ff646e969b61d37eea5be7a" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(`CREATE INDEX "IDX_batches_company_item" ON "batches" ("companyId", "itemId") `);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_batches_company_name" ON "batches" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "serial_nos" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "itemId" uuid NOT NULL, "warehouseId" uuid, "batchId" uuid, "status" character varying NOT NULL DEFAULT 'Inactive', "description" text, CONSTRAINT "PK_353b0693094a7d4145cd1e85e7e" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_serial_nos_company_item_warehouse" ON "serial_nos" ("companyId", "itemId", "warehouseId") `,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_serial_nos_company_name" ON "serial_nos" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "stock_entries" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "purpose" character varying NOT NULL, "postingDate" date NOT NULL, "fromWarehouseId" uuid, "toWarehouseId" uuid, "remarks" text, "totalOutgoingValue" numeric(18,4) NOT NULL, "totalIncomingValue" numeric(18,4) NOT NULL, "valueDifference" numeric(18,4) NOT NULL, "totalAdditionalCosts" numeric(18,4) NOT NULL, CONSTRAINT "PK_a1fd9172ea87dc2940230c57f48" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_stock_entries_company_date" ON "stock_entries" ("companyId", "postingDate") `,
		);
		await queryRunner.query(
			`CREATE TABLE "stock_entry_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "sWarehouseId" uuid, "tWarehouseId" uuid, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "transferQty" numeric(18,4) NOT NULL, "basicRate" numeric(21,9) NOT NULL, "basicAmount" numeric(18,4) NOT NULL, "additionalCost" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "valuationRate" numeric(21,9) NOT NULL, "allowZeroValuationRate" boolean NOT NULL DEFAULT false, "expenseAccountId" uuid NOT NULL, "costCenterId" uuid, "batchId" uuid, "serialNos" text array, CONSTRAINT "PK_a37beefcd5af8fa9a8cf030dedf" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_stock_entry_items_company_parent" ON "stock_entry_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "stock_entry_additional_costs" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "expenseAccountId" uuid NOT NULL, "description" text, "amount" numeric(18,4) NOT NULL, CONSTRAINT "PK_a4165ccf45e394b781b85a43309" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_stock_entry_additional_costs_company_parent" ON "stock_entry_additional_costs" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "stock_reconciliations" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "purpose" character varying NOT NULL, "postingDate" date NOT NULL, "expenseAccountId" uuid NOT NULL, "costCenterId" uuid, "differenceAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_1c665b5819a413bd70a5165c744" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_stock_reconciliations_company_date" ON "stock_reconciliations" ("companyId", "postingDate") `,
		);
		await queryRunner.query(
			`CREATE TABLE "stock_reconciliation_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "warehouseId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "valuationRate" numeric(21,9) NOT NULL, "currentQty" numeric(18,4) NOT NULL, "currentValuationRate" numeric(21,9) NOT NULL, "amountDifference" numeric(18,4) NOT NULL, "batchId" uuid, "serialNos" text array, CONSTRAINT "PK_fd4893c9b59f77c62e9a1963816" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_stock_reconciliation_items_company_parent" ON "stock_reconciliation_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "purchase_receipts" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "currency" character varying(3) NOT NULL, "conversionRate" numeric(21,9) NOT NULL, "setWarehouseId" uuid, "disableRoundedTotal" boolean NOT NULL DEFAULT false, "remarks" text, "totalQty" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "netTotal" numeric(18,4) NOT NULL, "baseNetTotal" numeric(18,4) NOT NULL, "taxesAndChargesAdded" numeric(18,4) NOT NULL, "baseTaxesAndChargesAdded" numeric(18,4) NOT NULL, "taxesAndChargesDeducted" numeric(18,4) NOT NULL, "baseTaxesAndChargesDeducted" numeric(18,4) NOT NULL, "totalTaxesAndCharges" numeric(18,4) NOT NULL, "baseTotalTaxesAndCharges" numeric(18,4) NOT NULL, "grandTotal" numeric(18,4) NOT NULL, "baseGrandTotal" numeric(18,4) NOT NULL, "roundingAdjustment" numeric(18,4) NOT NULL, "baseRoundingAdjustment" numeric(18,4) NOT NULL, "roundedTotal" numeric(18,4) NOT NULL, "baseRoundedTotal" numeric(18,4) NOT NULL, "supplierId" uuid NOT NULL, "buyingPriceListId" uuid, "taxesAndChargesTemplateId" uuid, "postingDate" date NOT NULL, "isReturn" boolean NOT NULL DEFAULT false, "returnAgainstId" uuid, "perBilled" numeric(18,4) NOT NULL, "perReturned" numeric(18,4) NOT NULL, CONSTRAINT "PK_e98baf4459530343eebf88fdbdf" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_purchase_receipts_company_supplier" ON "purchase_receipts" ("companyId", "supplierId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "purchase_receipt_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "priceListRate" numeric(18,4), "discountPercentage" numeric(18,4), "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "netRate" numeric(18,4) NOT NULL, "netAmount" numeric(18,4) NOT NULL, "baseRate" numeric(18,4) NOT NULL, "baseAmount" numeric(18,4) NOT NULL, "baseNetRate" numeric(18,4) NOT NULL, "baseNetAmount" numeric(18,4) NOT NULL, "itemTaxAmount" numeric(18,4) NOT NULL, "valuationRate" numeric(21,9) NOT NULL, "itemTaxTemplateId" uuid, "warehouseId" uuid, "costCenterId" uuid, "description" text, "purchaseOrderItemId" uuid, "returnAgainstItemId" uuid, "batchId" uuid, "serialNos" text array, "billedAmount" numeric(18,4) NOT NULL, "returnedQty" numeric(18,4) NOT NULL, CONSTRAINT "PK_000b04e972179f3d46825f00011" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_purchase_receipt_items_company_parent" ON "purchase_receipt_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "purchase_receipt_taxes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "chargeType" character varying NOT NULL, "accountHeadId" uuid NOT NULL, "rate" numeric(18,4), "taxAmount" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTaxAmount" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "rowId" integer, "includedInPrintRate" boolean NOT NULL DEFAULT false, "category" character varying NOT NULL DEFAULT 'Total', "addDeductTax" character varying NOT NULL DEFAULT 'Add', "costCenterId" uuid, "description" text, CONSTRAINT "PK_dc9ca0906435db15b50e3847554" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_purchase_receipt_taxes_company_parent" ON "purchase_receipt_taxes" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_repair_stock_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "warehouseId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "batchId" uuid, "serialNos" text array, "valuationRate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, CONSTRAINT "PK_d926dec11f378a359cb9d099ac7" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_repair_stock_items_company_parent" ON "asset_repair_stock_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_capitalizations" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "targetAssetId" uuid NOT NULL, "postingDate" date NOT NULL, "costCenterId" uuid, "stockItemsTotal" numeric(18,4) NOT NULL, "assetItemsTotal" numeric(18,4) NOT NULL, "serviceItemsTotal" numeric(18,4) NOT NULL, "totalValue" numeric(18,4) NOT NULL, CONSTRAINT "PK_df576fdf1028a4e6c84bfa74587" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_capitalizations_company_target" ON "asset_capitalizations" ("companyId", "targetAssetId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_capitalization_stock_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "warehouseId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "batchId" uuid, "serialNos" text array, "valuationRate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, CONSTRAINT "PK_158286d8a0d0fa6d1b1d85f6ff8" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_capitalization_stock_items_company_parent" ON "asset_capitalization_stock_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_capitalization_asset_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "assetId" uuid NOT NULL, "assetValue" numeric(18,4) NOT NULL, CONSTRAINT "PK_bf9da07e25fe2f271d919587449" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_capitalization_asset_items_company_parent" ON "asset_capitalization_asset_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "asset_capitalization_service_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "expenseAccountId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, CONSTRAINT "PK_720c6ccd08028b6234d21cbde02" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_asset_capitalization_service_items_company_parent" ON "asset_capitalization_service_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "delivery_notes" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "currency" character varying(3) NOT NULL, "conversionRate" numeric(21,9) NOT NULL, "setWarehouseId" uuid, "disableRoundedTotal" boolean NOT NULL DEFAULT false, "remarks" text, "totalQty" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "netTotal" numeric(18,4) NOT NULL, "baseNetTotal" numeric(18,4) NOT NULL, "taxesAndChargesAdded" numeric(18,4) NOT NULL, "baseTaxesAndChargesAdded" numeric(18,4) NOT NULL, "taxesAndChargesDeducted" numeric(18,4) NOT NULL, "baseTaxesAndChargesDeducted" numeric(18,4) NOT NULL, "totalTaxesAndCharges" numeric(18,4) NOT NULL, "baseTotalTaxesAndCharges" numeric(18,4) NOT NULL, "grandTotal" numeric(18,4) NOT NULL, "baseGrandTotal" numeric(18,4) NOT NULL, "roundingAdjustment" numeric(18,4) NOT NULL, "baseRoundingAdjustment" numeric(18,4) NOT NULL, "roundedTotal" numeric(18,4) NOT NULL, "baseRoundedTotal" numeric(18,4) NOT NULL, "customerId" uuid NOT NULL, "sellingPriceListId" uuid, "taxesAndChargesTemplateId" uuid, "ignorePricingRule" boolean NOT NULL DEFAULT false, "postingDate" date NOT NULL, "isReturn" boolean NOT NULL DEFAULT false, "returnAgainstId" uuid, "perBilled" numeric(18,4) NOT NULL, "perReturned" numeric(18,4) NOT NULL, CONSTRAINT "PK_8ba22b28b7392ac676c680dd5d2" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_delivery_notes_company_customer" ON "delivery_notes" ("companyId", "customerId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "delivery_note_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "priceListRate" numeric(18,4), "discountPercentage" numeric(18,4), "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "netRate" numeric(18,4) NOT NULL, "netAmount" numeric(18,4) NOT NULL, "baseRate" numeric(18,4) NOT NULL, "baseAmount" numeric(18,4) NOT NULL, "baseNetRate" numeric(18,4) NOT NULL, "baseNetAmount" numeric(18,4) NOT NULL, "itemTaxAmount" numeric(18,4) NOT NULL, "valuationRate" numeric(21,9) NOT NULL, "itemTaxTemplateId" uuid, "warehouseId" uuid, "costCenterId" uuid, "description" text, "discountAmount" numeric(18,4), "pricingRuleId" uuid, "expenseAccountId" uuid, "salesOrderItemId" uuid, "returnAgainstItemId" uuid, "batchId" uuid, "serialNos" text array, "incomingRate" numeric(21,9), "billedAmount" numeric(18,4) NOT NULL, "returnedQty" numeric(18,4) NOT NULL, CONSTRAINT "PK_d0093bd2efb0757f8142f11f027" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_delivery_note_items_company_parent" ON "delivery_note_items" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "delivery_note_taxes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "chargeType" character varying NOT NULL, "accountHeadId" uuid NOT NULL, "rate" numeric(18,4), "taxAmount" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTaxAmount" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "rowId" integer, "includedInPrintRate" boolean NOT NULL DEFAULT false, "category" character varying NOT NULL DEFAULT 'Total', "addDeductTax" character varying NOT NULL DEFAULT 'Add', "costCenterId" uuid, "description" text, CONSTRAINT "PK_9570a05fbd54cd26d51bae20d8f" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_delivery_note_taxes_company_parent" ON "delivery_note_taxes" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_categories" ADD "enableCwipAccounting" boolean NOT NULL DEFAULT false`,
		);
		await queryRunner.query(`ALTER TABLE "asset_categories" ADD "capitalWorkInProgressAccountId" uuid`);
		await queryRunner.query(`ALTER TABLE "items" ADD "hasBatchNo" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "items" ADD "createNewBatch" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "items" ADD "batchNumberSeries" character varying`);
		await queryRunner.query(`ALTER TABLE "items" ADD "hasExpiryDate" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "items" ADD "shelfLifeInDays" integer`);
		await queryRunner.query(`ALTER TABLE "items" ADD "hasSerialNo" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "items" ADD "serialNoSeries" character varying`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "capitalWorkInProgressAccountId" uuid`);
		await queryRunner.query(`ALTER TABLE "companies" ADD "assetReceivedButNotBilledId" uuid`);
		await queryRunner.query(`ALTER TABLE "purchase_invoice_items" ADD "purchaseReceiptItemId" uuid`);
		await queryRunner.query(`ALTER TABLE "assets" ADD "purchaseReceiptId" uuid`);
		await queryRunner.query(`ALTER TABLE "assets" ADD "purchaseReceiptItemId" uuid`);
		await queryRunner.query(`ALTER TABLE "assets" ADD "isCompositeAsset" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "assets" ADD "capitalizationId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "asset_repairs" ADD "consumedItemsCost" numeric(18,4) NOT NULL DEFAULT 0`,
		);
		await queryRunner.query(`ALTER TABLE "asset_repairs" ALTER COLUMN "consumedItemsCost" DROP DEFAULT`);
		await queryRunner.query(`ALTER TABLE "sales_invoice_items" ADD "deliveryNoteItemId" uuid`);
		await queryRunner.query(`ALTER TABLE "stock_ledger_entries" ADD "batchId" uuid`);
		await queryRunner.query(`ALTER TABLE "stock_ledger_entries" ADD "serialNos" text array`);
		await queryRunner.query(
			`ALTER TABLE "asset_categories" ADD CONSTRAINT "FK_8bdc73d7d3dc62b8dc0b1b60a10" FOREIGN KEY ("capitalWorkInProgressAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "batches" ADD CONSTRAINT "FK_23e02d09e6d8916e30c64469acf" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "serial_nos" ADD CONSTRAINT "FK_296000c8746966aa4f989ebf9f0" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "serial_nos" ADD CONSTRAINT "FK_7bef6fc827ecaa2aa6985874be1" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "serial_nos" ADD CONSTRAINT "FK_e8e82e02cbf212d6e9eb3c4a0b1" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entries" ADD CONSTRAINT "FK_a1fd9172ea87dc2940230c57f48" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entries" ADD CONSTRAINT "FK_34529f547b433dc60215e22845b" FOREIGN KEY ("fromWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entries" ADD CONSTRAINT "FK_d2d408a94fcaf1c382114e296cf" FOREIGN KEY ("toWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" ADD CONSTRAINT "FK_c393af0bed028abeb5eccc03b2e" FOREIGN KEY ("parentId") REFERENCES "stock_entries"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" ADD CONSTRAINT "FK_d777870e1a5c80d06b0ecd91222" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" ADD CONSTRAINT "FK_e8fb78109a7d03d0f04a0fa5561" FOREIGN KEY ("sWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" ADD CONSTRAINT "FK_cfbf166133912b2716b17c2b8a5" FOREIGN KEY ("tWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" ADD CONSTRAINT "FK_9092df394f3352b22aa1bbc0509" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" ADD CONSTRAINT "FK_7eeed3a2dbe2ce174dcfa9e9583" FOREIGN KEY ("expenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" ADD CONSTRAINT "FK_7d0a7a42061254e692f5d862f4f" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" ADD CONSTRAINT "FK_882b9028dc7162361dd861e1ccb" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_additional_costs" ADD CONSTRAINT "FK_8422fed819d03e4045ff01dae66" FOREIGN KEY ("parentId") REFERENCES "stock_entries"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_additional_costs" ADD CONSTRAINT "FK_79fb8c807bf48fb073da56a9c6a" FOREIGN KEY ("expenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliations" ADD CONSTRAINT "FK_1c665b5819a413bd70a5165c744" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliations" ADD CONSTRAINT "FK_cf8da826c1e3e790ea6e3f8c035" FOREIGN KEY ("expenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliations" ADD CONSTRAINT "FK_c9c955e2d53e800ea504b6ba134" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliation_items" ADD CONSTRAINT "FK_abf3e13e4e79777070dccc995f5" FOREIGN KEY ("parentId") REFERENCES "stock_reconciliations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliation_items" ADD CONSTRAINT "FK_5ecfdcadc7d5c3f32b039c0ba9d" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliation_items" ADD CONSTRAINT "FK_67087e3a7adf4262d0d70e33e92" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliation_items" ADD CONSTRAINT "FK_2f19da741a53fab8e6989f25edf" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "companies" ADD CONSTRAINT "FK_488d908cdf48ee27e72b67aa662" FOREIGN KEY ("capitalWorkInProgressAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "companies" ADD CONSTRAINT "FK_abfe69afd5867004ba0fa0dd7ce" FOREIGN KEY ("assetReceivedButNotBilledId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" ADD CONSTRAINT "FK_e98baf4459530343eebf88fdbdf" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" ADD CONSTRAINT "FK_c3f7b90a40f479ea9e073003f1c" FOREIGN KEY ("setWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" ADD CONSTRAINT "FK_d50c3b1f0ffc59d5116d8e3247f" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" ADD CONSTRAINT "FK_152ecede83328cb3b211d2e0b3c" FOREIGN KEY ("buyingPriceListId") REFERENCES "price_lists"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" ADD CONSTRAINT "FK_af0cd8aad27f5d9773a971d01e8" FOREIGN KEY ("taxesAndChargesTemplateId") REFERENCES "purchase_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" ADD CONSTRAINT "FK_7950c499abc81c0d8289c4bd453" FOREIGN KEY ("returnAgainstId") REFERENCES "purchase_receipts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "FK_ee3656bdd4181a83735c7cde7e4" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "FK_3a1a73e0561777721d57cfbd768" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "FK_b59b1e0e6cecb2cb0039eef2b3e" FOREIGN KEY ("itemTaxTemplateId") REFERENCES "item_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "FK_9c716b84075482a700ba301420a" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "FK_0046510d6607604eeb1e19ff8aa" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "FK_bfdfa94b9d4f5d986ecd2cda6db" FOREIGN KEY ("parentId") REFERENCES "purchase_receipts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "FK_003940b149b7327e5ddb856e67a" FOREIGN KEY ("purchaseOrderItemId") REFERENCES "purchase_order_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "FK_fe409684f09919e860e1f8f012d" FOREIGN KEY ("returnAgainstItemId") REFERENCES "purchase_receipt_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "FK_846439ae65ff720d5c999e22718" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_taxes" ADD CONSTRAINT "FK_2cea1c18e1df7d699576d50562d" FOREIGN KEY ("accountHeadId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_taxes" ADD CONSTRAINT "FK_51a640ce2bef6b1a5500551d51a" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_taxes" ADD CONSTRAINT "FK_c25acd66a0b8fad7baa578c8b39" FOREIGN KEY ("parentId") REFERENCES "purchase_receipts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "FK_160df6dea836af8ca798aee4710" FOREIGN KEY ("purchaseReceiptItemId") REFERENCES "purchase_receipt_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "assets" ADD CONSTRAINT "FK_d5dc859617fd27663edfd06cd47" FOREIGN KEY ("purchaseReceiptId") REFERENCES "purchase_receipts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "assets" ADD CONSTRAINT "FK_e06194376a9dee3800e56748a9d" FOREIGN KEY ("purchaseReceiptItemId") REFERENCES "purchase_receipt_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_stock_items" ADD CONSTRAINT "FK_e1d69c74a4b06d7b9b3ee14f9b7" FOREIGN KEY ("parentId") REFERENCES "asset_repairs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_stock_items" ADD CONSTRAINT "FK_da480a719119fc3569cc29eb787" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_stock_items" ADD CONSTRAINT "FK_965a8bd257943352b88cb627e63" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_stock_items" ADD CONSTRAINT "FK_f262026d7c7b862928b15ac674f" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalizations" ADD CONSTRAINT "FK_df576fdf1028a4e6c84bfa74587" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalizations" ADD CONSTRAINT "FK_63607d2a62f9af56222f8e2d1df" FOREIGN KEY ("targetAssetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalizations" ADD CONSTRAINT "FK_7bb8362a2f64f1cf2117ba86089" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_stock_items" ADD CONSTRAINT "FK_f2cf49ba23e6d05f5393583de98" FOREIGN KEY ("parentId") REFERENCES "asset_capitalizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_stock_items" ADD CONSTRAINT "FK_f5ba7a1c45e2ebd00d9a21267d1" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_stock_items" ADD CONSTRAINT "FK_ba81723dc6a4a5006abf3417624" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_stock_items" ADD CONSTRAINT "FK_1b55ebc3c45f13dfe35bbbd19e7" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_asset_items" ADD CONSTRAINT "FK_3cf1784efa632a8cd182764ddd0" FOREIGN KEY ("parentId") REFERENCES "asset_capitalizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_asset_items" ADD CONSTRAINT "FK_4f94ab5e3f3dfa562b624d2e710" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_service_items" ADD CONSTRAINT "FK_c58cfa93cc8337ac76c73ae723d" FOREIGN KEY ("parentId") REFERENCES "asset_capitalizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_service_items" ADD CONSTRAINT "FK_f51bb09a09a88084cd7d24044ba" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_service_items" ADD CONSTRAINT "FK_1d1cfdda32f48ccca00834f9b0c" FOREIGN KEY ("expenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_notes" ADD CONSTRAINT "FK_8ba22b28b7392ac676c680dd5d2" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_notes" ADD CONSTRAINT "FK_de6eb9a211f852472ef9a517b8b" FOREIGN KEY ("setWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_notes" ADD CONSTRAINT "FK_f5c9dbf55d00344cb4593071d2f" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_notes" ADD CONSTRAINT "FK_806a86bc84aa1211223385cb012" FOREIGN KEY ("sellingPriceListId") REFERENCES "price_lists"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_notes" ADD CONSTRAINT "FK_b755c0e417ebcc284652b4df810" FOREIGN KEY ("taxesAndChargesTemplateId") REFERENCES "sales_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_notes" ADD CONSTRAINT "FK_8695b85784be868ecbaf9065073" FOREIGN KEY ("returnAgainstId") REFERENCES "delivery_notes"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_dc1a9c3aa8030ed5ceee7f67e03" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_fd7e151b0af86fd326fa03ebdfe" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_0abbaea0df8dce5547734477ca2" FOREIGN KEY ("itemTaxTemplateId") REFERENCES "item_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_ccf4e79a36666676c64e4c606a3" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_fb635648050872fda31f6a279f7" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_9bf5e42b76e4fab8e7033e15806" FOREIGN KEY ("pricingRuleId") REFERENCES "pricing_rules"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_3eabd093cce76156e8367e984bf" FOREIGN KEY ("parentId") REFERENCES "delivery_notes"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_d24a030cb86226d180918ddb266" FOREIGN KEY ("expenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_fa0833e839bf27d40e5a8453b9b" FOREIGN KEY ("salesOrderItemId") REFERENCES "sales_order_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_4fc95e3248cd0ad3bcdbcd1a575" FOREIGN KEY ("returnAgainstItemId") REFERENCES "delivery_note_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" ADD CONSTRAINT "FK_484fa98a0ca81cf15c980d7ced8" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_taxes" ADD CONSTRAINT "FK_4fae657cfc1db99915d1606bbdc" FOREIGN KEY ("accountHeadId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_taxes" ADD CONSTRAINT "FK_bce332abb9fafb0808361b98198" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_taxes" ADD CONSTRAINT "FK_29ae8a16966f93f59d396e96d02" FOREIGN KEY ("parentId") REFERENCES "delivery_notes"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_cd7be14d14eff5af44f21e48b45" FOREIGN KEY ("deliveryNoteItemId") REFERENCES "delivery_note_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_ledger_entries" ADD CONSTRAINT "FK_ace77bc5516be6c38fd52e41b29" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(`UPDATE "companies" c SET
			"capitalWorkInProgressAccountId" = (SELECT id FROM accounts a WHERE a."companyId" = c.id AND a."accountType" = 'Capital Work in Progress' AND NOT a."isGroup" ORDER BY a.name LIMIT 1),
			"assetReceivedButNotBilledId" = (SELECT id FROM accounts a WHERE a."companyId" = c.id AND a."accountType" = 'Asset Received But Not Billed' AND NOT a."isGroup" ORDER BY a.name LIMIT 1)`);
		await queryRunner.query(`INSERT INTO "role_permissions" ("companyId", "roleId", "resource", "action")
			SELECT r."companyId", r.id, 'stock', x.action FROM roles r
			JOIN (VALUES ('submit'), ('cancel')) AS x(action) ON r.name = 'Stock User'
			ON CONFLICT DO NOTHING`);
		// Old stock entries: a payload of signed lines. All receipts become a Material Receipt, all issues a Material
		// Issue, a mix a Material Transfer whose rows keep their one warehouse.
		await queryRunner.query(`INSERT INTO "stock_entries" ("id", "companyId", "purpose", "postingDate", "remarks",
				"totalOutgoingValue", "totalIncomingValue", "valueDifference", "totalAdditionalCosts")
			SELECT d.id, d."companyId",
				CASE WHEN bool_and((l->>'qty')::numeric > 0) THEN 'Material Receipt'
					WHEN bool_and((l->>'qty')::numeric < 0) THEN 'Material Issue' ELSE 'Material Transfer' END,
				(d.payload->>'postingDate')::date, NULL, 0, 0, 0, 0
			FROM documents d CROSS JOIN jsonb_array_elements(d.payload->'lines') l
			WHERE d.doctype = 'Stock Entry' AND jsonb_typeof(d.payload->'lines') = 'array'
			GROUP BY d.id`);
		await queryRunner.query(`INSERT INTO "stock_entry_items" ("companyId", "parentId", "idx", "itemId", "sWarehouseId",
				"tWarehouseId", "qty", "uomId", "conversionFactor", "transferQty", "basicRate", "basicAmount",
				"additionalCost", "amount", "valuationRate", "allowZeroValuationRate", "expenseAccountId")
			SELECT d."companyId", d.id, l.n, (l.line->>'itemId')::uuid,
				CASE WHEN (l.line->>'qty')::numeric < 0 THEN (l.line->>'warehouseId')::uuid END,
				CASE WHEN (l.line->>'qty')::numeric > 0 THEN (l.line->>'warehouseId')::uuid END,
				abs((l.line->>'qty')::numeric), i."stockUomId", 1, abs((l.line->>'qty')::numeric),
				COALESCE((l.line->>'rate')::numeric, 0), abs((l.line->>'qty')::numeric) * COALESCE((l.line->>'rate')::numeric, 0),
				0, abs((l.line->>'qty')::numeric) * COALESCE((l.line->>'rate')::numeric, 0), COALESCE((l.line->>'rate')::numeric, 0),
				false, c."stockAdjustmentAccountId"
			FROM documents d JOIN companies c ON c.id = d."companyId"
			CROSS JOIN jsonb_array_elements(d.payload->'lines') WITH ORDINALITY AS l(line, n)
			JOIN items i ON i.id = (l.line->>'itemId')::uuid
			WHERE d.doctype = 'Stock Entry' AND jsonb_typeof(d.payload->'lines') = 'array'`);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DELETE FROM "role_permissions" p USING roles r WHERE r.id = p."roleId"
			AND r.name = 'Stock User' AND p.resource = 'stock' AND p.action IN ('submit', 'cancel')`);
		await queryRunner.query(
			`ALTER TABLE "stock_ledger_entries" DROP CONSTRAINT "FK_ace77bc5516be6c38fd52e41b29"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_cd7be14d14eff5af44f21e48b45"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_taxes" DROP CONSTRAINT "FK_29ae8a16966f93f59d396e96d02"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_taxes" DROP CONSTRAINT "FK_bce332abb9fafb0808361b98198"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_taxes" DROP CONSTRAINT "FK_4fae657cfc1db99915d1606bbdc"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_484fa98a0ca81cf15c980d7ced8"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_4fc95e3248cd0ad3bcdbcd1a575"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_fa0833e839bf27d40e5a8453b9b"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_d24a030cb86226d180918ddb266"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_3eabd093cce76156e8367e984bf"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_9bf5e42b76e4fab8e7033e15806"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_fb635648050872fda31f6a279f7"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_ccf4e79a36666676c64e4c606a3"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_0abbaea0df8dce5547734477ca2"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_fd7e151b0af86fd326fa03ebdfe"`,
		);
		await queryRunner.query(
			`ALTER TABLE "delivery_note_items" DROP CONSTRAINT "FK_dc1a9c3aa8030ed5ceee7f67e03"`,
		);
		await queryRunner.query(`ALTER TABLE "delivery_notes" DROP CONSTRAINT "FK_8695b85784be868ecbaf9065073"`);
		await queryRunner.query(`ALTER TABLE "delivery_notes" DROP CONSTRAINT "FK_b755c0e417ebcc284652b4df810"`);
		await queryRunner.query(`ALTER TABLE "delivery_notes" DROP CONSTRAINT "FK_806a86bc84aa1211223385cb012"`);
		await queryRunner.query(`ALTER TABLE "delivery_notes" DROP CONSTRAINT "FK_f5c9dbf55d00344cb4593071d2f"`);
		await queryRunner.query(`ALTER TABLE "delivery_notes" DROP CONSTRAINT "FK_de6eb9a211f852472ef9a517b8b"`);
		await queryRunner.query(`ALTER TABLE "delivery_notes" DROP CONSTRAINT "FK_8ba22b28b7392ac676c680dd5d2"`);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_service_items" DROP CONSTRAINT "FK_1d1cfdda32f48ccca00834f9b0c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_service_items" DROP CONSTRAINT "FK_f51bb09a09a88084cd7d24044ba"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_service_items" DROP CONSTRAINT "FK_c58cfa93cc8337ac76c73ae723d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_asset_items" DROP CONSTRAINT "FK_4f94ab5e3f3dfa562b624d2e710"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_asset_items" DROP CONSTRAINT "FK_3cf1784efa632a8cd182764ddd0"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_stock_items" DROP CONSTRAINT "FK_1b55ebc3c45f13dfe35bbbd19e7"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_stock_items" DROP CONSTRAINT "FK_ba81723dc6a4a5006abf3417624"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_stock_items" DROP CONSTRAINT "FK_f5ba7a1c45e2ebd00d9a21267d1"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalization_stock_items" DROP CONSTRAINT "FK_f2cf49ba23e6d05f5393583de98"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalizations" DROP CONSTRAINT "FK_7bb8362a2f64f1cf2117ba86089"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalizations" DROP CONSTRAINT "FK_63607d2a62f9af56222f8e2d1df"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_capitalizations" DROP CONSTRAINT "FK_df576fdf1028a4e6c84bfa74587"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_stock_items" DROP CONSTRAINT "FK_f262026d7c7b862928b15ac674f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_stock_items" DROP CONSTRAINT "FK_965a8bd257943352b88cb627e63"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_stock_items" DROP CONSTRAINT "FK_da480a719119fc3569cc29eb787"`,
		);
		await queryRunner.query(
			`ALTER TABLE "asset_repair_stock_items" DROP CONSTRAINT "FK_e1d69c74a4b06d7b9b3ee14f9b7"`,
		);
		await queryRunner.query(`ALTER TABLE "assets" DROP CONSTRAINT "FK_e06194376a9dee3800e56748a9d"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP CONSTRAINT "FK_d5dc859617fd27663edfd06cd47"`);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" DROP CONSTRAINT "FK_160df6dea836af8ca798aee4710"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_taxes" DROP CONSTRAINT "FK_c25acd66a0b8fad7baa578c8b39"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_taxes" DROP CONSTRAINT "FK_51a640ce2bef6b1a5500551d51a"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_taxes" DROP CONSTRAINT "FK_2cea1c18e1df7d699576d50562d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" DROP CONSTRAINT "FK_846439ae65ff720d5c999e22718"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" DROP CONSTRAINT "FK_fe409684f09919e860e1f8f012d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" DROP CONSTRAINT "FK_003940b149b7327e5ddb856e67a"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" DROP CONSTRAINT "FK_bfdfa94b9d4f5d986ecd2cda6db"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" DROP CONSTRAINT "FK_0046510d6607604eeb1e19ff8aa"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" DROP CONSTRAINT "FK_9c716b84075482a700ba301420a"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" DROP CONSTRAINT "FK_b59b1e0e6cecb2cb0039eef2b3e"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" DROP CONSTRAINT "FK_3a1a73e0561777721d57cfbd768"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipt_items" DROP CONSTRAINT "FK_ee3656bdd4181a83735c7cde7e4"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" DROP CONSTRAINT "FK_7950c499abc81c0d8289c4bd453"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" DROP CONSTRAINT "FK_af0cd8aad27f5d9773a971d01e8"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" DROP CONSTRAINT "FK_152ecede83328cb3b211d2e0b3c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" DROP CONSTRAINT "FK_d50c3b1f0ffc59d5116d8e3247f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" DROP CONSTRAINT "FK_c3f7b90a40f479ea9e073003f1c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_receipts" DROP CONSTRAINT "FK_e98baf4459530343eebf88fdbdf"`,
		);
		await queryRunner.query(`ALTER TABLE "companies" DROP CONSTRAINT "FK_abfe69afd5867004ba0fa0dd7ce"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP CONSTRAINT "FK_488d908cdf48ee27e72b67aa662"`);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliation_items" DROP CONSTRAINT "FK_2f19da741a53fab8e6989f25edf"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliation_items" DROP CONSTRAINT "FK_67087e3a7adf4262d0d70e33e92"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliation_items" DROP CONSTRAINT "FK_5ecfdcadc7d5c3f32b039c0ba9d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliation_items" DROP CONSTRAINT "FK_abf3e13e4e79777070dccc995f5"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliations" DROP CONSTRAINT "FK_c9c955e2d53e800ea504b6ba134"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliations" DROP CONSTRAINT "FK_cf8da826c1e3e790ea6e3f8c035"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_reconciliations" DROP CONSTRAINT "FK_1c665b5819a413bd70a5165c744"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_additional_costs" DROP CONSTRAINT "FK_79fb8c807bf48fb073da56a9c6a"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_additional_costs" DROP CONSTRAINT "FK_8422fed819d03e4045ff01dae66"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" DROP CONSTRAINT "FK_882b9028dc7162361dd861e1ccb"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" DROP CONSTRAINT "FK_7d0a7a42061254e692f5d862f4f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" DROP CONSTRAINT "FK_7eeed3a2dbe2ce174dcfa9e9583"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" DROP CONSTRAINT "FK_9092df394f3352b22aa1bbc0509"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" DROP CONSTRAINT "FK_cfbf166133912b2716b17c2b8a5"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" DROP CONSTRAINT "FK_e8fb78109a7d03d0f04a0fa5561"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" DROP CONSTRAINT "FK_d777870e1a5c80d06b0ecd91222"`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entry_items" DROP CONSTRAINT "FK_c393af0bed028abeb5eccc03b2e"`,
		);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP CONSTRAINT "FK_d2d408a94fcaf1c382114e296cf"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP CONSTRAINT "FK_34529f547b433dc60215e22845b"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP CONSTRAINT "FK_a1fd9172ea87dc2940230c57f48"`);
		await queryRunner.query(`ALTER TABLE "serial_nos" DROP CONSTRAINT "FK_e8e82e02cbf212d6e9eb3c4a0b1"`);
		await queryRunner.query(`ALTER TABLE "serial_nos" DROP CONSTRAINT "FK_7bef6fc827ecaa2aa6985874be1"`);
		await queryRunner.query(`ALTER TABLE "serial_nos" DROP CONSTRAINT "FK_296000c8746966aa4f989ebf9f0"`);
		await queryRunner.query(`ALTER TABLE "batches" DROP CONSTRAINT "FK_23e02d09e6d8916e30c64469acf"`);
		await queryRunner.query(
			`ALTER TABLE "asset_categories" DROP CONSTRAINT "FK_8bdc73d7d3dc62b8dc0b1b60a10"`,
		);
		await queryRunner.query(`ALTER TABLE "stock_ledger_entries" DROP COLUMN "serialNos"`);
		await queryRunner.query(`ALTER TABLE "stock_ledger_entries" DROP COLUMN "batchId"`);
		await queryRunner.query(`ALTER TABLE "sales_invoice_items" DROP COLUMN "deliveryNoteItemId"`);
		await queryRunner.query(`ALTER TABLE "asset_repairs" DROP COLUMN "consumedItemsCost"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP COLUMN "capitalizationId"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP COLUMN "isCompositeAsset"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP COLUMN "purchaseReceiptItemId"`);
		await queryRunner.query(`ALTER TABLE "assets" DROP COLUMN "purchaseReceiptId"`);
		await queryRunner.query(`ALTER TABLE "purchase_invoice_items" DROP COLUMN "purchaseReceiptItemId"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "assetReceivedButNotBilledId"`);
		await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN "capitalWorkInProgressAccountId"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "serialNoSeries"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "hasSerialNo"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "shelfLifeInDays"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "hasExpiryDate"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "batchNumberSeries"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "createNewBatch"`);
		await queryRunner.query(`ALTER TABLE "items" DROP COLUMN "hasBatchNo"`);
		await queryRunner.query(`ALTER TABLE "asset_categories" DROP COLUMN "capitalWorkInProgressAccountId"`);
		await queryRunner.query(`ALTER TABLE "asset_categories" DROP COLUMN "enableCwipAccounting"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_delivery_note_taxes_company_parent"`);
		await queryRunner.query(`DROP TABLE "delivery_note_taxes"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_delivery_note_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "delivery_note_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_delivery_notes_company_customer"`);
		await queryRunner.query(`DROP TABLE "delivery_notes"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_capitalization_service_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "asset_capitalization_service_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_capitalization_asset_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "asset_capitalization_asset_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_capitalization_stock_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "asset_capitalization_stock_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_capitalizations_company_target"`);
		await queryRunner.query(`DROP TABLE "asset_capitalizations"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_asset_repair_stock_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "asset_repair_stock_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_purchase_receipt_taxes_company_parent"`);
		await queryRunner.query(`DROP TABLE "purchase_receipt_taxes"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_purchase_receipt_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "purchase_receipt_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_purchase_receipts_company_supplier"`);
		await queryRunner.query(`DROP TABLE "purchase_receipts"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_stock_reconciliation_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "stock_reconciliation_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_stock_reconciliations_company_date"`);
		await queryRunner.query(`DROP TABLE "stock_reconciliations"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_stock_entry_additional_costs_company_parent"`);
		await queryRunner.query(`DROP TABLE "stock_entry_additional_costs"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_stock_entry_items_company_parent"`);
		await queryRunner.query(`DROP TABLE "stock_entry_items"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_stock_entries_company_date"`);
		await queryRunner.query(`DROP TABLE "stock_entries"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_serial_nos_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_serial_nos_company_item_warehouse"`);
		await queryRunner.query(`DROP TABLE "serial_nos"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_batches_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_batches_company_item"`);
		await queryRunner.query(`DROP TABLE "batches"`);
	}
}

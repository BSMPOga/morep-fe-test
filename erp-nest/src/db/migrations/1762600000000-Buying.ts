import { MigrationInterface, QueryRunner } from "typeorm";

// Buying: request for quotation, supplier quotation, purchase order and purchase invoice in typed tables (each header
// shares its id with its row in documents), supplier groups and the supplier's buying fields, and the supplier and
// invoice on GL rows. Existing companies get ERPNext's supplier groups, and their System Manager and Purchase Manager
// roles get the new approve permission.
const SUPPLIER_GROUPS = [
	"Services",
	"Local",
	"Raw Material",
	"Electrical",
	"Hardware",
	"Pharmaceutical",
	"Distributor",
];

export class Buying1762600000000 implements MigrationInterface {
	name = "Buying1762600000000";

	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "supplier_groups" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "parentSupplierGroupId" uuid, "isGroup" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_9bca109206fc7c524db10dc7427" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_supplier_groups_company_name" ON "supplier_groups" ("companyId", "name")`,
		);
		await queryRunner.query(
			`CREATE TABLE "request_for_quotations" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "transactionDate" date NOT NULL, "scheduleDate" date, "messageForSupplier" text, CONSTRAINT "PK_5e1c1e0356e3bce948c6c7f886a" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_request_for_quotations_company" ON "request_for_quotations" ("companyId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "request_for_quotation_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "warehouseId" uuid, "scheduleDate" date, "description" text, CONSTRAINT "PK_b6ea38e7d6dd1a2d187e602aaf2" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_request_for_quotation_items_company_parent" ON "request_for_quotation_items" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "request_for_quotation_suppliers" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "supplierId" uuid NOT NULL, "email" character varying, "sendEmail" boolean NOT NULL DEFAULT true, "quoteStatus" character varying NOT NULL DEFAULT 'Pending', CONSTRAINT "PK_38777f36a692e850854268f2c5b" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_request_for_quotation_suppliers_company_parent" ON "request_for_quotation_suppliers" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "supplier_quotations" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "supplierId" uuid NOT NULL, "currency" character varying(3) NOT NULL, "conversionRate" numeric(21,9) NOT NULL, "buyingPriceListId" uuid, "setWarehouseId" uuid, "taxesAndChargesTemplateId" uuid, "disableRoundedTotal" boolean NOT NULL DEFAULT false, "remarks" text, "totalQty" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "netTotal" numeric(18,4) NOT NULL, "baseNetTotal" numeric(18,4) NOT NULL, "taxesAndChargesAdded" numeric(18,4) NOT NULL, "baseTaxesAndChargesAdded" numeric(18,4) NOT NULL, "taxesAndChargesDeducted" numeric(18,4) NOT NULL, "baseTaxesAndChargesDeducted" numeric(18,4) NOT NULL, "totalTaxesAndCharges" numeric(18,4) NOT NULL, "baseTotalTaxesAndCharges" numeric(18,4) NOT NULL, "grandTotal" numeric(18,4) NOT NULL, "baseGrandTotal" numeric(18,4) NOT NULL, "roundingAdjustment" numeric(18,4) NOT NULL, "baseRoundingAdjustment" numeric(18,4) NOT NULL, "roundedTotal" numeric(18,4) NOT NULL, "baseRoundedTotal" numeric(18,4) NOT NULL, "transactionDate" date NOT NULL, "validTill" date, "quotationNumber" character varying, CONSTRAINT "PK_f4881b13652b853aac7b348476f" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_supplier_quotations_company_supplier" ON "supplier_quotations" ("companyId", "supplierId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "supplier_quotation_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "priceListRate" numeric(18,4), "discountPercentage" numeric(18,4), "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "netRate" numeric(18,4) NOT NULL, "netAmount" numeric(18,4) NOT NULL, "baseRate" numeric(18,4) NOT NULL, "baseAmount" numeric(18,4) NOT NULL, "baseNetRate" numeric(18,4) NOT NULL, "baseNetAmount" numeric(18,4) NOT NULL, "itemTaxAmount" numeric(18,4) NOT NULL, "valuationRate" numeric(21,9) NOT NULL, "itemTaxTemplateId" uuid, "warehouseId" uuid, "costCenterId" uuid, "description" text, "requestForQuotationItemId" uuid, CONSTRAINT "PK_6c946dda37492a50b7d93de3d5d" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_supplier_quotation_items_company_parent" ON "supplier_quotation_items" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "supplier_quotation_taxes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "chargeType" character varying NOT NULL, "accountHeadId" uuid NOT NULL, "rate" numeric(18,4), "taxAmount" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTaxAmount" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "rowId" integer, "includedInPrintRate" boolean NOT NULL DEFAULT false, "category" character varying NOT NULL DEFAULT 'Total', "addDeductTax" character varying NOT NULL DEFAULT 'Add', "costCenterId" uuid, "description" text, CONSTRAINT "PK_0434126e2f405f659eab281b20b" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_supplier_quotation_taxes_company_parent" ON "supplier_quotation_taxes" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "purchase_orders" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "supplierId" uuid NOT NULL, "currency" character varying(3) NOT NULL, "conversionRate" numeric(21,9) NOT NULL, "buyingPriceListId" uuid, "setWarehouseId" uuid, "taxesAndChargesTemplateId" uuid, "disableRoundedTotal" boolean NOT NULL DEFAULT false, "remarks" text, "totalQty" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "netTotal" numeric(18,4) NOT NULL, "baseNetTotal" numeric(18,4) NOT NULL, "taxesAndChargesAdded" numeric(18,4) NOT NULL, "baseTaxesAndChargesAdded" numeric(18,4) NOT NULL, "taxesAndChargesDeducted" numeric(18,4) NOT NULL, "baseTaxesAndChargesDeducted" numeric(18,4) NOT NULL, "totalTaxesAndCharges" numeric(18,4) NOT NULL, "baseTotalTaxesAndCharges" numeric(18,4) NOT NULL, "grandTotal" numeric(18,4) NOT NULL, "baseGrandTotal" numeric(18,4) NOT NULL, "roundingAdjustment" numeric(18,4) NOT NULL, "baseRoundingAdjustment" numeric(18,4) NOT NULL, "roundedTotal" numeric(18,4) NOT NULL, "baseRoundedTotal" numeric(18,4) NOT NULL, "transactionDate" date NOT NULL, "scheduleDate" date NOT NULL, "approvalState" character varying NOT NULL DEFAULT 'Draft', "onHold" boolean NOT NULL DEFAULT false, "closed" boolean NOT NULL DEFAULT false, "perReceived" numeric(18,4) NOT NULL, "perBilled" numeric(18,4) NOT NULL, CONSTRAINT "PK_05148947415204a897e8beb2553" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_purchase_orders_company_supplier" ON "purchase_orders" ("companyId", "supplierId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "purchase_order_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "priceListRate" numeric(18,4), "discountPercentage" numeric(18,4), "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "netRate" numeric(18,4) NOT NULL, "netAmount" numeric(18,4) NOT NULL, "baseRate" numeric(18,4) NOT NULL, "baseAmount" numeric(18,4) NOT NULL, "baseNetRate" numeric(18,4) NOT NULL, "baseNetAmount" numeric(18,4) NOT NULL, "itemTaxAmount" numeric(18,4) NOT NULL, "valuationRate" numeric(21,9) NOT NULL, "itemTaxTemplateId" uuid, "warehouseId" uuid, "costCenterId" uuid, "description" text, "scheduleDate" date NOT NULL, "supplierQuotationItemId" uuid, "receivedQty" numeric(18,4) NOT NULL, "billedAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_e8b7568d25c41e3290db596b312" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_purchase_order_items_company_parent" ON "purchase_order_items" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "purchase_order_taxes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "chargeType" character varying NOT NULL, "accountHeadId" uuid NOT NULL, "rate" numeric(18,4), "taxAmount" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTaxAmount" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "rowId" integer, "includedInPrintRate" boolean NOT NULL DEFAULT false, "category" character varying NOT NULL DEFAULT 'Total', "addDeductTax" character varying NOT NULL DEFAULT 'Add', "costCenterId" uuid, "description" text, CONSTRAINT "PK_0fa758dbf1d0b3cf38adda1b183" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_purchase_order_taxes_company_parent" ON "purchase_order_taxes" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "purchase_invoices" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "supplierId" uuid NOT NULL, "currency" character varying(3) NOT NULL, "conversionRate" numeric(21,9) NOT NULL, "buyingPriceListId" uuid, "setWarehouseId" uuid, "taxesAndChargesTemplateId" uuid, "disableRoundedTotal" boolean NOT NULL DEFAULT false, "remarks" text, "totalQty" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "netTotal" numeric(18,4) NOT NULL, "baseNetTotal" numeric(18,4) NOT NULL, "taxesAndChargesAdded" numeric(18,4) NOT NULL, "baseTaxesAndChargesAdded" numeric(18,4) NOT NULL, "taxesAndChargesDeducted" numeric(18,4) NOT NULL, "baseTaxesAndChargesDeducted" numeric(18,4) NOT NULL, "totalTaxesAndCharges" numeric(18,4) NOT NULL, "baseTotalTaxesAndCharges" numeric(18,4) NOT NULL, "grandTotal" numeric(18,4) NOT NULL, "baseGrandTotal" numeric(18,4) NOT NULL, "roundingAdjustment" numeric(18,4) NOT NULL, "baseRoundingAdjustment" numeric(18,4) NOT NULL, "roundedTotal" numeric(18,4) NOT NULL, "baseRoundedTotal" numeric(18,4) NOT NULL, "postingDate" date NOT NULL, "dueDate" date NOT NULL, "billNo" character varying, "billDate" date, "updateStock" boolean NOT NULL DEFAULT false, "isReturn" boolean NOT NULL DEFAULT false, "returnAgainstId" uuid, "creditToId" uuid NOT NULL, "outstandingAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_efa8a22a9bf7685952deba65c30" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_purchase_invoices_company_supplier" ON "purchase_invoices" ("companyId", "supplierId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "purchase_invoice_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "priceListRate" numeric(18,4), "discountPercentage" numeric(18,4), "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "netRate" numeric(18,4) NOT NULL, "netAmount" numeric(18,4) NOT NULL, "baseRate" numeric(18,4) NOT NULL, "baseAmount" numeric(18,4) NOT NULL, "baseNetRate" numeric(18,4) NOT NULL, "baseNetAmount" numeric(18,4) NOT NULL, "itemTaxAmount" numeric(18,4) NOT NULL, "valuationRate" numeric(21,9) NOT NULL, "itemTaxTemplateId" uuid, "warehouseId" uuid, "costCenterId" uuid, "description" text, "expenseAccountId" uuid, "purchaseOrderItemId" uuid, "returnAgainstItemId" uuid, "returnedQty" numeric(18,4) NOT NULL, CONSTRAINT "PK_58ee6edea797913186eb5f3b329" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_purchase_invoice_items_company_parent" ON "purchase_invoice_items" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "purchase_invoice_taxes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "chargeType" character varying NOT NULL, "accountHeadId" uuid NOT NULL, "rate" numeric(18,4), "taxAmount" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTaxAmount" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "rowId" integer, "includedInPrintRate" boolean NOT NULL DEFAULT false, "category" character varying NOT NULL DEFAULT 'Total', "addDeductTax" character varying NOT NULL DEFAULT 'Add', "costCenterId" uuid, "description" text, CONSTRAINT "PK_a7241ab820142d7a488b692e90e" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_purchase_invoice_taxes_company_parent" ON "purchase_invoice_taxes" ("companyId", "parentId")`,
		);
		await queryRunner.query(`ALTER TABLE "suppliers" ADD "supplierGroupId" uuid`);
		await queryRunner.query(`ALTER TABLE "suppliers" ADD "country" character varying(2)`);
		await queryRunner.query(`ALTER TABLE "suppliers" ADD "payableAccountId" uuid`);
		await queryRunner.query(`ALTER TABLE "suppliers" ADD "onHold" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "suppliers" ADD "holdType" character varying`);
		await queryRunner.query(`ALTER TABLE "suppliers" ADD "releaseDate" date`);
		await queryRunner.query(`ALTER TABLE "gl_entries" ADD "supplierId" uuid`);
		await queryRunner.query(`ALTER TABLE "gl_entries" ADD "againstVoucherType" character varying`);
		await queryRunner.query(`ALTER TABLE "gl_entries" ADD "againstVoucherNo" character varying`);
		await queryRunner.query(
			`ALTER TABLE "supplier_groups" ADD CONSTRAINT "FK_0a176ec4a404006b63779708afe" FOREIGN KEY ("parentSupplierGroupId") REFERENCES "supplier_groups"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "suppliers" ADD CONSTRAINT "FK_3e7a726ae4d37902c45669e01af" FOREIGN KEY ("supplierGroupId") REFERENCES "supplier_groups"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "suppliers" ADD CONSTRAINT "FK_c5e35517a012a0c89a0d31a9fdc" FOREIGN KEY ("payableAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "gl_entries" ADD CONSTRAINT "FK_c791d093b2a15288200ce74fc0e" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotations" ADD CONSTRAINT "FK_5e1c1e0356e3bce948c6c7f886a" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_items" ADD CONSTRAINT "FK_6a1f8a378f7d654894e7fa65cd2" FOREIGN KEY ("parentId") REFERENCES "request_for_quotations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_items" ADD CONSTRAINT "FK_61c16a348346b4fc59f20442cb6" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_items" ADD CONSTRAINT "FK_4a02736f542795a51d5c7eafd45" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_items" ADD CONSTRAINT "FK_396828b00c3d30cf4e7a4d20c17" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_suppliers" ADD CONSTRAINT "FK_14c6c80b1ceae582a88ea2cd5e4" FOREIGN KEY ("parentId") REFERENCES "request_for_quotations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_suppliers" ADD CONSTRAINT "FK_6ab8376004a89cb06fc8d77ca02" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotations" ADD CONSTRAINT "FK_f4881b13652b853aac7b348476f" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotations" ADD CONSTRAINT "FK_a4cbe82393e3d52ed02dde397ae" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotations" ADD CONSTRAINT "FK_bc713b9413fc504cd9d51a5ef74" FOREIGN KEY ("buyingPriceListId") REFERENCES "price_lists"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotations" ADD CONSTRAINT "FK_4e91e665fb8cb2d21f2feb58409" FOREIGN KEY ("setWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotations" ADD CONSTRAINT "FK_768e5aea616c99b61c77589f270" FOREIGN KEY ("taxesAndChargesTemplateId") REFERENCES "purchase_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "FK_d9cd0a9d944bb8c73c0f24d1a92" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "FK_900876213260d344c5af950def8" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "FK_48f2d1a7d010376fe7018758464" FOREIGN KEY ("itemTaxTemplateId") REFERENCES "item_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "FK_7901908274eb3ee8cfe90c13ba9" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "FK_c661536d47f823812b89dd47f22" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "FK_3a4320c610acf268f3af41ea662" FOREIGN KEY ("parentId") REFERENCES "supplier_quotations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "FK_bf04023d8b61ce7ee23cfcab740" FOREIGN KEY ("requestForQuotationItemId") REFERENCES "request_for_quotation_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_taxes" ADD CONSTRAINT "FK_896cbfe822a9d8329171124cf6e" FOREIGN KEY ("accountHeadId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_taxes" ADD CONSTRAINT "FK_846a85fd3f06a19ed3b3f06c1c8" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_taxes" ADD CONSTRAINT "FK_9473ae65e5f332e7d67e5440935" FOREIGN KEY ("parentId") REFERENCES "supplier_quotations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_orders" ADD CONSTRAINT "FK_05148947415204a897e8beb2553" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_orders" ADD CONSTRAINT "FK_0c3ff892a9f2ed16f59d31cccae" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_orders" ADD CONSTRAINT "FK_600650f3da317052051777d3a44" FOREIGN KEY ("buyingPriceListId") REFERENCES "price_lists"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_orders" ADD CONSTRAINT "FK_ee08756abc7554c3fb9939cdf82" FOREIGN KEY ("setWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_orders" ADD CONSTRAINT "FK_9da81ef6aa1cff87958112a2a7a" FOREIGN KEY ("taxesAndChargesTemplateId") REFERENCES "purchase_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" ADD CONSTRAINT "FK_fe5b0e9db9479afaa7320cb836f" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" ADD CONSTRAINT "FK_ddb317285e379919a9ebc0d011b" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" ADD CONSTRAINT "FK_1d644fdb4c06d19334b955fc567" FOREIGN KEY ("itemTaxTemplateId") REFERENCES "item_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" ADD CONSTRAINT "FK_9a6587e0fa3153943ef23d759ed" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" ADD CONSTRAINT "FK_218ed4101f8c741b48e7c0fef09" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" ADD CONSTRAINT "FK_782f17d0d0a1d40cf8ce9715cf7" FOREIGN KEY ("parentId") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" ADD CONSTRAINT "FK_4940c1448a38522d5aaa031aabe" FOREIGN KEY ("supplierQuotationItemId") REFERENCES "supplier_quotation_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_taxes" ADD CONSTRAINT "FK_b244bb161ddfc255be833f54d81" FOREIGN KEY ("accountHeadId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_taxes" ADD CONSTRAINT "FK_1c1bf982428268addec7c4c9b9d" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_taxes" ADD CONSTRAINT "FK_cb6d69f8ffe3736ea419e452fb4" FOREIGN KEY ("parentId") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" ADD CONSTRAINT "FK_efa8a22a9bf7685952deba65c30" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" ADD CONSTRAINT "FK_4f6a26a09f42a06f4ab7174238c" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" ADD CONSTRAINT "FK_7937e6e907cfabf6c6a5a974ded" FOREIGN KEY ("buyingPriceListId") REFERENCES "price_lists"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" ADD CONSTRAINT "FK_1657a1e813171f539a54abe4344" FOREIGN KEY ("setWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" ADD CONSTRAINT "FK_5037815f3ef6531d42b27bb33f9" FOREIGN KEY ("taxesAndChargesTemplateId") REFERENCES "purchase_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" ADD CONSTRAINT "FK_3a0c662b9943be3127afb1cfb44" FOREIGN KEY ("returnAgainstId") REFERENCES "purchase_invoices"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" ADD CONSTRAINT "FK_6a4ade29837efefcdb774d32b1c" FOREIGN KEY ("creditToId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "FK_6a73585fd42caa23a6402dc7891" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "FK_19e328cab8d924eede96c1e51e4" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "FK_a4fa980096d16310fa8a23b9a72" FOREIGN KEY ("itemTaxTemplateId") REFERENCES "item_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "FK_6b006a4ec28bbd22062f7a385b6" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "FK_cfbade1791ba80808ff985a3bd5" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "FK_3c7a6b1482c8b5531b44e43cf6f" FOREIGN KEY ("parentId") REFERENCES "purchase_invoices"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "FK_9f917b417d820c8a4d05cb7b2cc" FOREIGN KEY ("expenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "FK_50686d2a82c692862ac03fc0b50" FOREIGN KEY ("purchaseOrderItemId") REFERENCES "purchase_order_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "FK_820541ae0bb2bc030b7192bc73c" FOREIGN KEY ("returnAgainstItemId") REFERENCES "purchase_invoice_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_taxes" ADD CONSTRAINT "FK_d1484b5672d18cade6eec6b0a62" FOREIGN KEY ("accountHeadId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_taxes" ADD CONSTRAINT "FK_6d0762b08c13cc90df28f624fbe" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_taxes" ADD CONSTRAINT "FK_365c200b186f98c0fbc45404204" FOREIGN KEY ("parentId") REFERENCES "purchase_invoices"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);

		await queryRunner.query(`INSERT INTO "supplier_groups" ("companyId", "name", "isGroup")
			SELECT id, 'All Supplier Groups', true FROM companies`);
		await queryRunner.query(`INSERT INTO "supplier_groups" ("companyId", "name", "parentSupplierGroupId")
			SELECT g."companyId", child.name, g.id FROM "supplier_groups" g
			CROSS JOIN (VALUES ${SUPPLIER_GROUPS.map((name) => `('${name}')`).join(", ")}) AS child(name)
			WHERE g.name = 'All Supplier Groups'`);
		await queryRunner.query(`INSERT INTO "role_permissions" ("companyId", "roleId", "resource", "action")
			SELECT r."companyId", r.id, p.resource, 'approve' FROM roles r
			JOIN (SELECT DISTINCT "roleId", resource FROM role_permissions) p ON p."roleId" = r.id
			WHERE r.name = 'System Manager' OR (r.name = 'Purchase Manager' AND p.resource = 'buying')
			ON CONFLICT DO NOTHING`);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DELETE FROM "role_permissions" WHERE action = 'approve'`);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_taxes" DROP CONSTRAINT "FK_365c200b186f98c0fbc45404204"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_taxes" DROP CONSTRAINT "FK_6d0762b08c13cc90df28f624fbe"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_taxes" DROP CONSTRAINT "FK_d1484b5672d18cade6eec6b0a62"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" DROP CONSTRAINT "FK_820541ae0bb2bc030b7192bc73c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" DROP CONSTRAINT "FK_50686d2a82c692862ac03fc0b50"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" DROP CONSTRAINT "FK_9f917b417d820c8a4d05cb7b2cc"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" DROP CONSTRAINT "FK_3c7a6b1482c8b5531b44e43cf6f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" DROP CONSTRAINT "FK_cfbade1791ba80808ff985a3bd5"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" DROP CONSTRAINT "FK_6b006a4ec28bbd22062f7a385b6"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" DROP CONSTRAINT "FK_a4fa980096d16310fa8a23b9a72"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" DROP CONSTRAINT "FK_19e328cab8d924eede96c1e51e4"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" DROP CONSTRAINT "FK_6a73585fd42caa23a6402dc7891"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" DROP CONSTRAINT "FK_6a4ade29837efefcdb774d32b1c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" DROP CONSTRAINT "FK_3a0c662b9943be3127afb1cfb44"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" DROP CONSTRAINT "FK_5037815f3ef6531d42b27bb33f9"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" DROP CONSTRAINT "FK_1657a1e813171f539a54abe4344"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" DROP CONSTRAINT "FK_7937e6e907cfabf6c6a5a974ded"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" DROP CONSTRAINT "FK_4f6a26a09f42a06f4ab7174238c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoices" DROP CONSTRAINT "FK_efa8a22a9bf7685952deba65c30"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_taxes" DROP CONSTRAINT "FK_cb6d69f8ffe3736ea419e452fb4"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_taxes" DROP CONSTRAINT "FK_1c1bf982428268addec7c4c9b9d"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_taxes" DROP CONSTRAINT "FK_b244bb161ddfc255be833f54d81"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" DROP CONSTRAINT "FK_4940c1448a38522d5aaa031aabe"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" DROP CONSTRAINT "FK_782f17d0d0a1d40cf8ce9715cf7"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" DROP CONSTRAINT "FK_218ed4101f8c741b48e7c0fef09"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" DROP CONSTRAINT "FK_9a6587e0fa3153943ef23d759ed"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" DROP CONSTRAINT "FK_1d644fdb4c06d19334b955fc567"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" DROP CONSTRAINT "FK_ddb317285e379919a9ebc0d011b"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_items" DROP CONSTRAINT "FK_fe5b0e9db9479afaa7320cb836f"`,
		);
		await queryRunner.query(`ALTER TABLE "purchase_orders" DROP CONSTRAINT "FK_9da81ef6aa1cff87958112a2a7a"`);
		await queryRunner.query(`ALTER TABLE "purchase_orders" DROP CONSTRAINT "FK_ee08756abc7554c3fb9939cdf82"`);
		await queryRunner.query(`ALTER TABLE "purchase_orders" DROP CONSTRAINT "FK_600650f3da317052051777d3a44"`);
		await queryRunner.query(`ALTER TABLE "purchase_orders" DROP CONSTRAINT "FK_0c3ff892a9f2ed16f59d31cccae"`);
		await queryRunner.query(`ALTER TABLE "purchase_orders" DROP CONSTRAINT "FK_05148947415204a897e8beb2553"`);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_taxes" DROP CONSTRAINT "FK_9473ae65e5f332e7d67e5440935"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_taxes" DROP CONSTRAINT "FK_846a85fd3f06a19ed3b3f06c1c8"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_taxes" DROP CONSTRAINT "FK_896cbfe822a9d8329171124cf6e"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" DROP CONSTRAINT "FK_bf04023d8b61ce7ee23cfcab740"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" DROP CONSTRAINT "FK_3a4320c610acf268f3af41ea662"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" DROP CONSTRAINT "FK_c661536d47f823812b89dd47f22"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" DROP CONSTRAINT "FK_7901908274eb3ee8cfe90c13ba9"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" DROP CONSTRAINT "FK_48f2d1a7d010376fe7018758464"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" DROP CONSTRAINT "FK_900876213260d344c5af950def8"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotation_items" DROP CONSTRAINT "FK_d9cd0a9d944bb8c73c0f24d1a92"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotations" DROP CONSTRAINT "FK_768e5aea616c99b61c77589f270"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotations" DROP CONSTRAINT "FK_4e91e665fb8cb2d21f2feb58409"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotations" DROP CONSTRAINT "FK_bc713b9413fc504cd9d51a5ef74"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotations" DROP CONSTRAINT "FK_a4cbe82393e3d52ed02dde397ae"`,
		);
		await queryRunner.query(
			`ALTER TABLE "supplier_quotations" DROP CONSTRAINT "FK_f4881b13652b853aac7b348476f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_suppliers" DROP CONSTRAINT "FK_6ab8376004a89cb06fc8d77ca02"`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_suppliers" DROP CONSTRAINT "FK_14c6c80b1ceae582a88ea2cd5e4"`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_items" DROP CONSTRAINT "FK_396828b00c3d30cf4e7a4d20c17"`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_items" DROP CONSTRAINT "FK_4a02736f542795a51d5c7eafd45"`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_items" DROP CONSTRAINT "FK_61c16a348346b4fc59f20442cb6"`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotation_items" DROP CONSTRAINT "FK_6a1f8a378f7d654894e7fa65cd2"`,
		);
		await queryRunner.query(
			`ALTER TABLE "request_for_quotations" DROP CONSTRAINT "FK_5e1c1e0356e3bce948c6c7f886a"`,
		);
		await queryRunner.query(`ALTER TABLE "gl_entries" DROP CONSTRAINT "FK_c791d093b2a15288200ce74fc0e"`);
		await queryRunner.query(`ALTER TABLE "suppliers" DROP CONSTRAINT "FK_c5e35517a012a0c89a0d31a9fdc"`);
		await queryRunner.query(`ALTER TABLE "suppliers" DROP CONSTRAINT "FK_3e7a726ae4d37902c45669e01af"`);
		await queryRunner.query(`ALTER TABLE "supplier_groups" DROP CONSTRAINT "FK_0a176ec4a404006b63779708afe"`);
		await queryRunner.query(`ALTER TABLE "gl_entries" DROP COLUMN "againstVoucherNo"`);
		await queryRunner.query(`ALTER TABLE "gl_entries" DROP COLUMN "againstVoucherType"`);
		await queryRunner.query(`ALTER TABLE "gl_entries" DROP COLUMN "supplierId"`);
		await queryRunner.query(`ALTER TABLE "suppliers" DROP COLUMN "releaseDate"`);
		await queryRunner.query(`ALTER TABLE "suppliers" DROP COLUMN "holdType"`);
		await queryRunner.query(`ALTER TABLE "suppliers" DROP COLUMN "onHold"`);
		await queryRunner.query(`ALTER TABLE "suppliers" DROP COLUMN "payableAccountId"`);
		await queryRunner.query(`ALTER TABLE "suppliers" DROP COLUMN "country"`);
		await queryRunner.query(`ALTER TABLE "suppliers" DROP COLUMN "supplierGroupId"`);
		await queryRunner.query(`DROP TABLE "purchase_invoice_taxes"`);
		await queryRunner.query(`DROP TABLE "purchase_invoice_items"`);
		await queryRunner.query(`DROP TABLE "purchase_invoices"`);
		await queryRunner.query(`DROP TABLE "purchase_order_taxes"`);
		await queryRunner.query(`DROP TABLE "purchase_order_items"`);
		await queryRunner.query(`DROP TABLE "purchase_orders"`);
		await queryRunner.query(`DROP TABLE "supplier_quotation_taxes"`);
		await queryRunner.query(`DROP TABLE "supplier_quotation_items"`);
		await queryRunner.query(`DROP TABLE "supplier_quotations"`);
		await queryRunner.query(`DROP TABLE "request_for_quotation_suppliers"`);
		await queryRunner.query(`DROP TABLE "request_for_quotation_items"`);
		await queryRunner.query(`DROP TABLE "request_for_quotations"`);
		await queryRunner.query(`DROP TABLE "supplier_groups"`);
	}
}

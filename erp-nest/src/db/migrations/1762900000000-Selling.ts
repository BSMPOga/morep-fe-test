import { MigrationInterface, QueryRunner } from "typeorm";

// Selling: quotation, sales order and sales invoice in typed tables; customer groups, the customer's selling fields,
// pricing rules, currency exchange rates, company preferences, and the customer on GL rows. Existing companies get
// ERPNext's customer groups, and their Sales Manager and Accounts Manager roles get the approve permission.
const CUSTOMER_GROUPS = ["Commercial", "Government", "Individual", "Non Profit"];

export class Selling1762900000000 implements MigrationInterface {
	name = "Selling1762900000000";

	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "customer_groups" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "parentCustomerGroupId" uuid, "isGroup" boolean NOT NULL DEFAULT false, "creditLimit" numeric(18,4), CONSTRAINT "PK_e5017659e48fc8c387ed5e453e8" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_customer_groups_company_name" ON "customer_groups" ("companyId", "name")`,
		);
		await queryRunner.query(
			`CREATE TABLE "pricing_rules" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "title" character varying NOT NULL, "applyOn" character varying NOT NULL, "applicableFor" character varying, "customerId" uuid, "customerGroupId" uuid, "minQty" numeric(18,4), "maxQty" numeric(18,4), "validFrom" date, "validUpto" date, "priority" integer, "rateOrDiscount" character varying NOT NULL, "rate" numeric(18,4), "discountPercentage" numeric(18,4), "discountAmount" numeric(18,4), "disabled" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_fda27bb8db4630894decda61ff6" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_pricing_rules_company_name" ON "pricing_rules" ("companyId", "name")`,
		);
		await queryRunner.query(
			`CREATE TABLE "pricing_rule_details" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid, "itemGroupId" uuid, CONSTRAINT "PK_2f70b79bc71bbcd4a71f3513272" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_pricing_rule_details_company_parent" ON "pricing_rule_details" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "currency_exchanges" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "date" date NOT NULL, "fromCurrency" character varying(3) NOT NULL, "toCurrency" character varying(3) NOT NULL, "exchangeRate" numeric(21,9) NOT NULL, "forBuying" boolean NOT NULL DEFAULT true, "forSelling" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_f7681fedf48710a0f0fd01265cb" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_currency_exchanges_company_pair_date" ON "currency_exchanges" ("companyId", "fromCurrency", "toCurrency", "date")`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_currency_exchanges_company_name" ON "currency_exchanges" ("companyId", "name")`,
		);
		await queryRunner.query(
			`CREATE TABLE "company_preferences" ("companyId" uuid NOT NULL, "salesOrderApproval" character varying NOT NULL DEFAULT 'None', "salesOrderApprovalAmount" numeric(18,4), "exchangeRateSource" character varying NOT NULL DEFAULT 'Manual', "enforceCreditLimit" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_55aa1fd02a96a91f87935d1d34b" PRIMARY KEY ("companyId"))`,
		);
		await queryRunner.query(
			`CREATE TABLE "quotations" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "currency" character varying(3) NOT NULL, "conversionRate" numeric(21,9) NOT NULL, "setWarehouseId" uuid, "disableRoundedTotal" boolean NOT NULL DEFAULT false, "remarks" text, "totalQty" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "netTotal" numeric(18,4) NOT NULL, "baseNetTotal" numeric(18,4) NOT NULL, "taxesAndChargesAdded" numeric(18,4) NOT NULL, "baseTaxesAndChargesAdded" numeric(18,4) NOT NULL, "taxesAndChargesDeducted" numeric(18,4) NOT NULL, "baseTaxesAndChargesDeducted" numeric(18,4) NOT NULL, "totalTaxesAndCharges" numeric(18,4) NOT NULL, "baseTotalTaxesAndCharges" numeric(18,4) NOT NULL, "grandTotal" numeric(18,4) NOT NULL, "baseGrandTotal" numeric(18,4) NOT NULL, "roundingAdjustment" numeric(18,4) NOT NULL, "baseRoundingAdjustment" numeric(18,4) NOT NULL, "roundedTotal" numeric(18,4) NOT NULL, "baseRoundedTotal" numeric(18,4) NOT NULL, "customerId" uuid NOT NULL, "sellingPriceListId" uuid, "taxesAndChargesTemplateId" uuid, "ignorePricingRule" boolean NOT NULL DEFAULT false, "transactionDate" date NOT NULL, "validTill" date, CONSTRAINT "PK_6c00eb8ba181f28c21ffba7ecb1" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_quotations_company_customer" ON "quotations" ("companyId", "customerId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "quotation_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "priceListRate" numeric(18,4), "discountPercentage" numeric(18,4), "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "netRate" numeric(18,4) NOT NULL, "netAmount" numeric(18,4) NOT NULL, "baseRate" numeric(18,4) NOT NULL, "baseAmount" numeric(18,4) NOT NULL, "baseNetRate" numeric(18,4) NOT NULL, "baseNetAmount" numeric(18,4) NOT NULL, "itemTaxAmount" numeric(18,4) NOT NULL, "valuationRate" numeric(21,9) NOT NULL, "itemTaxTemplateId" uuid, "warehouseId" uuid, "costCenterId" uuid, "description" text, "discountAmount" numeric(18,4), "pricingRuleId" uuid, CONSTRAINT "PK_a5ff0786836b65d12bafd0ac91e" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_quotation_items_company_parent" ON "quotation_items" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "quotation_taxes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "chargeType" character varying NOT NULL, "accountHeadId" uuid NOT NULL, "rate" numeric(18,4), "taxAmount" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTaxAmount" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "rowId" integer, "includedInPrintRate" boolean NOT NULL DEFAULT false, "category" character varying NOT NULL DEFAULT 'Total', "addDeductTax" character varying NOT NULL DEFAULT 'Add', "costCenterId" uuid, "description" text, CONSTRAINT "PK_9f6a7c66351dbdf5c9f8e5bb81d" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_quotation_taxes_company_parent" ON "quotation_taxes" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "sales_orders" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "currency" character varying(3) NOT NULL, "conversionRate" numeric(21,9) NOT NULL, "setWarehouseId" uuid, "disableRoundedTotal" boolean NOT NULL DEFAULT false, "remarks" text, "totalQty" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "netTotal" numeric(18,4) NOT NULL, "baseNetTotal" numeric(18,4) NOT NULL, "taxesAndChargesAdded" numeric(18,4) NOT NULL, "baseTaxesAndChargesAdded" numeric(18,4) NOT NULL, "taxesAndChargesDeducted" numeric(18,4) NOT NULL, "baseTaxesAndChargesDeducted" numeric(18,4) NOT NULL, "totalTaxesAndCharges" numeric(18,4) NOT NULL, "baseTotalTaxesAndCharges" numeric(18,4) NOT NULL, "grandTotal" numeric(18,4) NOT NULL, "baseGrandTotal" numeric(18,4) NOT NULL, "roundingAdjustment" numeric(18,4) NOT NULL, "baseRoundingAdjustment" numeric(18,4) NOT NULL, "roundedTotal" numeric(18,4) NOT NULL, "baseRoundedTotal" numeric(18,4) NOT NULL, "customerId" uuid NOT NULL, "sellingPriceListId" uuid, "taxesAndChargesTemplateId" uuid, "ignorePricingRule" boolean NOT NULL DEFAULT false, "transactionDate" date NOT NULL, "deliveryDate" date NOT NULL, "approvalState" character varying NOT NULL DEFAULT 'Draft', "onHold" boolean NOT NULL DEFAULT false, "closed" boolean NOT NULL DEFAULT false, "perDelivered" numeric(18,4) NOT NULL, "perBilled" numeric(18,4) NOT NULL, CONSTRAINT "PK_5328297e067ca929fbe7cf989dd" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_sales_orders_company_customer" ON "sales_orders" ("companyId", "customerId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "sales_order_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "priceListRate" numeric(18,4), "discountPercentage" numeric(18,4), "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "netRate" numeric(18,4) NOT NULL, "netAmount" numeric(18,4) NOT NULL, "baseRate" numeric(18,4) NOT NULL, "baseAmount" numeric(18,4) NOT NULL, "baseNetRate" numeric(18,4) NOT NULL, "baseNetAmount" numeric(18,4) NOT NULL, "itemTaxAmount" numeric(18,4) NOT NULL, "valuationRate" numeric(21,9) NOT NULL, "itemTaxTemplateId" uuid, "warehouseId" uuid, "costCenterId" uuid, "description" text, "discountAmount" numeric(18,4), "pricingRuleId" uuid, "deliveryDate" date NOT NULL, "quotationItemId" uuid, "deliveredQty" numeric(18,4) NOT NULL, "billedAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_a5f8d983ae4db44dcc923faf2ef" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_sales_order_items_company_parent" ON "sales_order_items" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "sales_order_taxes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "chargeType" character varying NOT NULL, "accountHeadId" uuid NOT NULL, "rate" numeric(18,4), "taxAmount" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTaxAmount" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "rowId" integer, "includedInPrintRate" boolean NOT NULL DEFAULT false, "category" character varying NOT NULL DEFAULT 'Total', "addDeductTax" character varying NOT NULL DEFAULT 'Add', "costCenterId" uuid, "description" text, CONSTRAINT "PK_ea3509a492f2214556edd3e8a4e" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_sales_order_taxes_company_parent" ON "sales_order_taxes" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "sales_invoices" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "currency" character varying(3) NOT NULL, "conversionRate" numeric(21,9) NOT NULL, "setWarehouseId" uuid, "disableRoundedTotal" boolean NOT NULL DEFAULT false, "remarks" text, "totalQty" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "netTotal" numeric(18,4) NOT NULL, "baseNetTotal" numeric(18,4) NOT NULL, "taxesAndChargesAdded" numeric(18,4) NOT NULL, "baseTaxesAndChargesAdded" numeric(18,4) NOT NULL, "taxesAndChargesDeducted" numeric(18,4) NOT NULL, "baseTaxesAndChargesDeducted" numeric(18,4) NOT NULL, "totalTaxesAndCharges" numeric(18,4) NOT NULL, "baseTotalTaxesAndCharges" numeric(18,4) NOT NULL, "grandTotal" numeric(18,4) NOT NULL, "baseGrandTotal" numeric(18,4) NOT NULL, "roundingAdjustment" numeric(18,4) NOT NULL, "baseRoundingAdjustment" numeric(18,4) NOT NULL, "roundedTotal" numeric(18,4) NOT NULL, "baseRoundedTotal" numeric(18,4) NOT NULL, "customerId" uuid NOT NULL, "sellingPriceListId" uuid, "taxesAndChargesTemplateId" uuid, "ignorePricingRule" boolean NOT NULL DEFAULT false, "postingDate" date NOT NULL, "dueDate" date NOT NULL, "updateStock" boolean NOT NULL DEFAULT false, "isReturn" boolean NOT NULL DEFAULT false, "returnAgainstId" uuid, "debitToId" uuid NOT NULL, "outstandingAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_be0576afbf66c353a8a4435a45b" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_sales_invoices_company_customer" ON "sales_invoices" ("companyId", "customerId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "sales_invoice_items" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "itemId" uuid NOT NULL, "qty" numeric(18,4) NOT NULL, "uomId" uuid NOT NULL, "conversionFactor" numeric(21,9) NOT NULL, "stockQty" numeric(18,4) NOT NULL, "priceListRate" numeric(18,4), "discountPercentage" numeric(18,4), "rate" numeric(18,4) NOT NULL, "amount" numeric(18,4) NOT NULL, "netRate" numeric(18,4) NOT NULL, "netAmount" numeric(18,4) NOT NULL, "baseRate" numeric(18,4) NOT NULL, "baseAmount" numeric(18,4) NOT NULL, "baseNetRate" numeric(18,4) NOT NULL, "baseNetAmount" numeric(18,4) NOT NULL, "itemTaxAmount" numeric(18,4) NOT NULL, "valuationRate" numeric(21,9) NOT NULL, "itemTaxTemplateId" uuid, "warehouseId" uuid, "costCenterId" uuid, "description" text, "discountAmount" numeric(18,4), "pricingRuleId" uuid, "incomeAccountId" uuid NOT NULL, "expenseAccountId" uuid, "salesOrderItemId" uuid, "returnAgainstItemId" uuid, "returnedQty" numeric(18,4) NOT NULL, "incomingRate" numeric(21,9), CONSTRAINT "PK_fd69cf6c3d4df27b0a62ddf8137" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_sales_invoice_items_company_parent" ON "sales_invoice_items" ("companyId", "parentId")`,
		);
		await queryRunner.query(
			`CREATE TABLE "sales_invoice_taxes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "chargeType" character varying NOT NULL, "accountHeadId" uuid NOT NULL, "rate" numeric(18,4), "taxAmount" numeric(18,4) NOT NULL, "total" numeric(18,4) NOT NULL, "baseTaxAmount" numeric(18,4) NOT NULL, "baseTotal" numeric(18,4) NOT NULL, "rowId" integer, "includedInPrintRate" boolean NOT NULL DEFAULT false, "category" character varying NOT NULL DEFAULT 'Total', "addDeductTax" character varying NOT NULL DEFAULT 'Add', "costCenterId" uuid, "description" text, CONSTRAINT "PK_a1646ca32ddb870969c4a81faa1" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_sales_invoice_taxes_company_parent" ON "sales_invoice_taxes" ("companyId", "parentId")`,
		);
		await queryRunner.query(`ALTER TABLE "customers" ADD "customerGroupId" uuid`);
		await queryRunner.query(`ALTER TABLE "customers" ADD "receivableAccountId" uuid`);
		await queryRunner.query(`ALTER TABLE "customers" ADD "creditLimit" numeric(18,4)`);
		await queryRunner.query(
			`ALTER TABLE "customers" ADD "bypassCreditLimitCheck" boolean NOT NULL DEFAULT false`,
		);
		await queryRunner.query(`ALTER TABLE "gl_entries" ADD "customerId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "customer_groups" ADD CONSTRAINT "FK_3dcd8bc3a63a51591705717fe15" FOREIGN KEY ("parentCustomerGroupId") REFERENCES "customer_groups"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "customers" ADD CONSTRAINT "FK_879b6c2f0346d8e8e0d2effdbfb" FOREIGN KEY ("customerGroupId") REFERENCES "customer_groups"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "customers" ADD CONSTRAINT "FK_30150f73bbf0205fffd456bc6de" FOREIGN KEY ("receivableAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pricing_rules" ADD CONSTRAINT "FK_e1584a786872f59c3a224c2231c" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pricing_rules" ADD CONSTRAINT "FK_2dfcf5e2ddf7e9b6c8be460dd3d" FOREIGN KEY ("customerGroupId") REFERENCES "customer_groups"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pricing_rule_details" ADD CONSTRAINT "FK_106596e5c74b8162683302ad18d" FOREIGN KEY ("parentId") REFERENCES "pricing_rules"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pricing_rule_details" ADD CONSTRAINT "FK_51ecad95f84a4668ed5e05589f4" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "pricing_rule_details" ADD CONSTRAINT "FK_50c5d79c887a19666405a24f9a3" FOREIGN KEY ("itemGroupId") REFERENCES "item_groups"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "company_preferences" ADD CONSTRAINT "FK_55aa1fd02a96a91f87935d1d34b" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotations" ADD CONSTRAINT "FK_6c00eb8ba181f28c21ffba7ecb1" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotations" ADD CONSTRAINT "FK_27f2de80baf8843b7a6f9389aa9" FOREIGN KEY ("setWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotations" ADD CONSTRAINT "FK_116e4084cf9a95beea7e502ac0d" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotations" ADD CONSTRAINT "FK_41c7ec32e35de0decf11577bf87" FOREIGN KEY ("sellingPriceListId") REFERENCES "price_lists"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotations" ADD CONSTRAINT "FK_b9330867b8a8174a19d8e00560e" FOREIGN KEY ("taxesAndChargesTemplateId") REFERENCES "sales_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_items" ADD CONSTRAINT "FK_54b3f730710b2ae4628beeb6643" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_items" ADD CONSTRAINT "FK_fd11875bcffcb4581895e51374f" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_items" ADD CONSTRAINT "FK_7421f7e63adbfbad2151fd314b0" FOREIGN KEY ("itemTaxTemplateId") REFERENCES "item_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_items" ADD CONSTRAINT "FK_ffa57a74c6fba54f24cd35f8d09" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_items" ADD CONSTRAINT "FK_5c68ca285e0bf76bf67bcd83ec8" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_items" ADD CONSTRAINT "FK_fe587284d981b00c549a644e4a6" FOREIGN KEY ("pricingRuleId") REFERENCES "pricing_rules"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_items" ADD CONSTRAINT "FK_675f8662a4cb74ec8b1506d8373" FOREIGN KEY ("parentId") REFERENCES "quotations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_taxes" ADD CONSTRAINT "FK_cb66aabdda5ce7c8beb89bfed4b" FOREIGN KEY ("accountHeadId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_taxes" ADD CONSTRAINT "FK_47c9a5fe56336ae00c8673423fb" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_taxes" ADD CONSTRAINT "FK_afbaac300f20c3c242079ee9c7b" FOREIGN KEY ("parentId") REFERENCES "quotations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_orders" ADD CONSTRAINT "FK_5328297e067ca929fbe7cf989dd" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_orders" ADD CONSTRAINT "FK_ec6cb880fc1e7da9f265e23055f" FOREIGN KEY ("setWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_orders" ADD CONSTRAINT "FK_9978ca165b4c0f27571f3d1d924" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_orders" ADD CONSTRAINT "FK_206709e3db0d929824caf691129" FOREIGN KEY ("sellingPriceListId") REFERENCES "price_lists"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_orders" ADD CONSTRAINT "FK_cf1188a2dca24b7f1573d5cb860" FOREIGN KEY ("taxesAndChargesTemplateId") REFERENCES "sales_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" ADD CONSTRAINT "FK_c1eaf5dcf01626416e3b7044000" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" ADD CONSTRAINT "FK_f70f5acae39e0f7390258c54360" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" ADD CONSTRAINT "FK_5ccf288701c8af6ed2ce365cbd2" FOREIGN KEY ("itemTaxTemplateId") REFERENCES "item_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" ADD CONSTRAINT "FK_47b0355d50d4e0a69cdf34093b7" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" ADD CONSTRAINT "FK_68b72612427750b8147cb97d08a" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" ADD CONSTRAINT "FK_3fa35ab54fc529e9f54d21b6dba" FOREIGN KEY ("pricingRuleId") REFERENCES "pricing_rules"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" ADD CONSTRAINT "FK_467ffdc9ca6a716f16100ee61c9" FOREIGN KEY ("parentId") REFERENCES "sales_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" ADD CONSTRAINT "FK_6fe936cd378a608859a8107091c" FOREIGN KEY ("quotationItemId") REFERENCES "quotation_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_taxes" ADD CONSTRAINT "FK_729b941083bf3cbdb81163c00b5" FOREIGN KEY ("accountHeadId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_taxes" ADD CONSTRAINT "FK_e9944114ceb0a81602b6599819e" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_taxes" ADD CONSTRAINT "FK_cd3c5ddf70c25face63ab59db71" FOREIGN KEY ("parentId") REFERENCES "sales_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoices" ADD CONSTRAINT "FK_be0576afbf66c353a8a4435a45b" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoices" ADD CONSTRAINT "FK_40645a32702928162c7f0b2e11c" FOREIGN KEY ("setWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoices" ADD CONSTRAINT "FK_a6c1cffd5c82f7e41f7ec95ab43" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoices" ADD CONSTRAINT "FK_41dc8e58627f4f3cea52c72b8cc" FOREIGN KEY ("sellingPriceListId") REFERENCES "price_lists"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoices" ADD CONSTRAINT "FK_3202483b7c3c41dd3f33b91eef7" FOREIGN KEY ("taxesAndChargesTemplateId") REFERENCES "sales_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoices" ADD CONSTRAINT "FK_59e553161d7b7e1f8570f85fc29" FOREIGN KEY ("returnAgainstId") REFERENCES "sales_invoices"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoices" ADD CONSTRAINT "FK_d75d823ca0c2dd4c8975a9d8c68" FOREIGN KEY ("debitToId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_2b4a3c274ad05cd71f63581756e" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_6501b7c702462afe06c657ef53f" FOREIGN KEY ("uomId") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_fabd1baac34f5a0fddd8023cc98" FOREIGN KEY ("itemTaxTemplateId") REFERENCES "item_tax_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_d75cd9acca017eef432c62ae27f" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_8f58dc0fad38b3bab84b2617352" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_df55d3b9fd5cf32481d29466794" FOREIGN KEY ("pricingRuleId") REFERENCES "pricing_rules"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_d3ad23df9a1287e2e08cd18ca1f" FOREIGN KEY ("parentId") REFERENCES "sales_invoices"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_f3d75f9d9bc86d45715ba770664" FOREIGN KEY ("incomeAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_ea2fa1f8eebc281ec662ca61fd4" FOREIGN KEY ("expenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_91df6633a39e5b7a78558d9c468" FOREIGN KEY ("salesOrderItemId") REFERENCES "sales_order_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_cb72f94552d2e47e523a84d8856" FOREIGN KEY ("returnAgainstItemId") REFERENCES "sales_invoice_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_taxes" ADD CONSTRAINT "FK_0c6edce41af514cc14eda83e94c" FOREIGN KEY ("accountHeadId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_taxes" ADD CONSTRAINT "FK_d8d4d910df84a42a4bdb8994b11" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_taxes" ADD CONSTRAINT "FK_d72fe003d0ccda585a53bd8d393" FOREIGN KEY ("parentId") REFERENCES "sales_invoices"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "gl_entries" ADD CONSTRAINT "FK_df4de4b4557cc7d80ba036f0c6b" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);

		await queryRunner.query(`INSERT INTO "customer_groups" ("companyId", "name", "isGroup")
			SELECT id, 'All Customer Groups', true FROM companies`);
		await queryRunner.query(`INSERT INTO "customer_groups" ("companyId", "name", "parentCustomerGroupId")
			SELECT g."companyId", child.name, g.id FROM "customer_groups" g
			CROSS JOIN (VALUES ${CUSTOMER_GROUPS.map((name) => `('${name}')`).join(", ")}) AS child(name)
			WHERE g.name = 'All Customer Groups'`);
		await queryRunner.query(`INSERT INTO "role_permissions" ("companyId", "roleId", "resource", "action")
			SELECT r."companyId", r.id, x.resource, 'approve' FROM roles r
			JOIN (VALUES ('Sales Manager', 'selling'), ('Accounts Manager', 'accounts')) AS x(role, resource) ON x.role = r.name
			ON CONFLICT DO NOTHING`);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DELETE FROM "role_permissions" r USING roles o WHERE o.id = r."roleId" AND r.action = 'approve'
			AND ((o.name = 'Sales Manager' AND r.resource = 'selling') OR (o.name = 'Accounts Manager' AND r.resource = 'accounts'))`);
		await queryRunner.query(`ALTER TABLE "gl_entries" DROP CONSTRAINT "FK_df4de4b4557cc7d80ba036f0c6b"`);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_taxes" DROP CONSTRAINT "FK_d72fe003d0ccda585a53bd8d393"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_taxes" DROP CONSTRAINT "FK_d8d4d910df84a42a4bdb8994b11"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_taxes" DROP CONSTRAINT "FK_0c6edce41af514cc14eda83e94c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_cb72f94552d2e47e523a84d8856"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_91df6633a39e5b7a78558d9c468"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_ea2fa1f8eebc281ec662ca61fd4"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_f3d75f9d9bc86d45715ba770664"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_d3ad23df9a1287e2e08cd18ca1f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_df55d3b9fd5cf32481d29466794"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_8f58dc0fad38b3bab84b2617352"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_d75cd9acca017eef432c62ae27f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_fabd1baac34f5a0fddd8023cc98"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_6501b7c702462afe06c657ef53f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_2b4a3c274ad05cd71f63581756e"`,
		);
		await queryRunner.query(`ALTER TABLE "sales_invoices" DROP CONSTRAINT "FK_d75d823ca0c2dd4c8975a9d8c68"`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" DROP CONSTRAINT "FK_59e553161d7b7e1f8570f85fc29"`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" DROP CONSTRAINT "FK_3202483b7c3c41dd3f33b91eef7"`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" DROP CONSTRAINT "FK_41dc8e58627f4f3cea52c72b8cc"`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" DROP CONSTRAINT "FK_a6c1cffd5c82f7e41f7ec95ab43"`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" DROP CONSTRAINT "FK_40645a32702928162c7f0b2e11c"`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" DROP CONSTRAINT "FK_be0576afbf66c353a8a4435a45b"`);
		await queryRunner.query(
			`ALTER TABLE "sales_order_taxes" DROP CONSTRAINT "FK_cd3c5ddf70c25face63ab59db71"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_taxes" DROP CONSTRAINT "FK_e9944114ceb0a81602b6599819e"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_taxes" DROP CONSTRAINT "FK_729b941083bf3cbdb81163c00b5"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" DROP CONSTRAINT "FK_6fe936cd378a608859a8107091c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" DROP CONSTRAINT "FK_467ffdc9ca6a716f16100ee61c9"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" DROP CONSTRAINT "FK_3fa35ab54fc529e9f54d21b6dba"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" DROP CONSTRAINT "FK_68b72612427750b8147cb97d08a"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" DROP CONSTRAINT "FK_47b0355d50d4e0a69cdf34093b7"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" DROP CONSTRAINT "FK_5ccf288701c8af6ed2ce365cbd2"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" DROP CONSTRAINT "FK_f70f5acae39e0f7390258c54360"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_items" DROP CONSTRAINT "FK_c1eaf5dcf01626416e3b7044000"`,
		);
		await queryRunner.query(`ALTER TABLE "sales_orders" DROP CONSTRAINT "FK_cf1188a2dca24b7f1573d5cb860"`);
		await queryRunner.query(`ALTER TABLE "sales_orders" DROP CONSTRAINT "FK_206709e3db0d929824caf691129"`);
		await queryRunner.query(`ALTER TABLE "sales_orders" DROP CONSTRAINT "FK_9978ca165b4c0f27571f3d1d924"`);
		await queryRunner.query(`ALTER TABLE "sales_orders" DROP CONSTRAINT "FK_ec6cb880fc1e7da9f265e23055f"`);
		await queryRunner.query(`ALTER TABLE "sales_orders" DROP CONSTRAINT "FK_5328297e067ca929fbe7cf989dd"`);
		await queryRunner.query(`ALTER TABLE "quotation_taxes" DROP CONSTRAINT "FK_afbaac300f20c3c242079ee9c7b"`);
		await queryRunner.query(`ALTER TABLE "quotation_taxes" DROP CONSTRAINT "FK_47c9a5fe56336ae00c8673423fb"`);
		await queryRunner.query(`ALTER TABLE "quotation_taxes" DROP CONSTRAINT "FK_cb66aabdda5ce7c8beb89bfed4b"`);
		await queryRunner.query(`ALTER TABLE "quotation_items" DROP CONSTRAINT "FK_675f8662a4cb74ec8b1506d8373"`);
		await queryRunner.query(`ALTER TABLE "quotation_items" DROP CONSTRAINT "FK_fe587284d981b00c549a644e4a6"`);
		await queryRunner.query(`ALTER TABLE "quotation_items" DROP CONSTRAINT "FK_5c68ca285e0bf76bf67bcd83ec8"`);
		await queryRunner.query(`ALTER TABLE "quotation_items" DROP CONSTRAINT "FK_ffa57a74c6fba54f24cd35f8d09"`);
		await queryRunner.query(`ALTER TABLE "quotation_items" DROP CONSTRAINT "FK_7421f7e63adbfbad2151fd314b0"`);
		await queryRunner.query(`ALTER TABLE "quotation_items" DROP CONSTRAINT "FK_fd11875bcffcb4581895e51374f"`);
		await queryRunner.query(`ALTER TABLE "quotation_items" DROP CONSTRAINT "FK_54b3f730710b2ae4628beeb6643"`);
		await queryRunner.query(`ALTER TABLE "quotations" DROP CONSTRAINT "FK_b9330867b8a8174a19d8e00560e"`);
		await queryRunner.query(`ALTER TABLE "quotations" DROP CONSTRAINT "FK_41c7ec32e35de0decf11577bf87"`);
		await queryRunner.query(`ALTER TABLE "quotations" DROP CONSTRAINT "FK_116e4084cf9a95beea7e502ac0d"`);
		await queryRunner.query(`ALTER TABLE "quotations" DROP CONSTRAINT "FK_27f2de80baf8843b7a6f9389aa9"`);
		await queryRunner.query(`ALTER TABLE "quotations" DROP CONSTRAINT "FK_6c00eb8ba181f28c21ffba7ecb1"`);
		await queryRunner.query(
			`ALTER TABLE "company_preferences" DROP CONSTRAINT "FK_55aa1fd02a96a91f87935d1d34b"`,
		);
		await queryRunner.query(
			`ALTER TABLE "pricing_rule_details" DROP CONSTRAINT "FK_50c5d79c887a19666405a24f9a3"`,
		);
		await queryRunner.query(
			`ALTER TABLE "pricing_rule_details" DROP CONSTRAINT "FK_51ecad95f84a4668ed5e05589f4"`,
		);
		await queryRunner.query(
			`ALTER TABLE "pricing_rule_details" DROP CONSTRAINT "FK_106596e5c74b8162683302ad18d"`,
		);
		await queryRunner.query(`ALTER TABLE "pricing_rules" DROP CONSTRAINT "FK_2dfcf5e2ddf7e9b6c8be460dd3d"`);
		await queryRunner.query(`ALTER TABLE "pricing_rules" DROP CONSTRAINT "FK_e1584a786872f59c3a224c2231c"`);
		await queryRunner.query(`ALTER TABLE "customers" DROP CONSTRAINT "FK_30150f73bbf0205fffd456bc6de"`);
		await queryRunner.query(`ALTER TABLE "customers" DROP CONSTRAINT "FK_879b6c2f0346d8e8e0d2effdbfb"`);
		await queryRunner.query(`ALTER TABLE "customer_groups" DROP CONSTRAINT "FK_3dcd8bc3a63a51591705717fe15"`);
		await queryRunner.query(`ALTER TABLE "gl_entries" DROP COLUMN "customerId"`);
		await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN "bypassCreditLimitCheck"`);
		await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN "creditLimit"`);
		await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN "receivableAccountId"`);
		await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN "customerGroupId"`);
		await queryRunner.query(`DROP TABLE "sales_invoice_taxes"`);
		await queryRunner.query(`DROP TABLE "sales_invoice_items"`);
		await queryRunner.query(`DROP TABLE "sales_invoices"`);
		await queryRunner.query(`DROP TABLE "sales_order_taxes"`);
		await queryRunner.query(`DROP TABLE "sales_order_items"`);
		await queryRunner.query(`DROP TABLE "sales_orders"`);
		await queryRunner.query(`DROP TABLE "quotation_taxes"`);
		await queryRunner.query(`DROP TABLE "quotation_items"`);
		await queryRunner.query(`DROP TABLE "quotations"`);
		await queryRunner.query(`DROP TABLE "company_preferences"`);
		await queryRunner.query(`DROP TABLE "currency_exchanges"`);
		await queryRunner.query(`DROP TABLE "pricing_rule_details"`);
		await queryRunner.query(`DROP TABLE "pricing_rules"`);
		await queryRunner.query(`DROP TABLE "customer_groups"`);
	}
}

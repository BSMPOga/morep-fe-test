import { MigrationInterface, QueryRunner } from "typeorm";

// Payment terms: Payment Term and Payment Terms Template masters, a default template on customers and suppliers,
// and a payment schedule on quotations, sales and purchase orders and invoices. Existing documents (not returns) get
// one schedule row for their whole amount, due on their due date (orders and quotations: their date). Payment entry
// references can name the term they pay.

export class PaymentTerms1763700000000 implements MigrationInterface {
	name = "PaymentTerms1763700000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "payment_terms" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "description" text, "invoicePortion" numeric(18,4), "dueDateBasedOn" character varying NOT NULL DEFAULT 'Day(s) after invoice date', "creditDays" integer NOT NULL DEFAULT '0', "creditMonths" integer NOT NULL DEFAULT '0', "discountType" character varying NOT NULL DEFAULT 'Percentage', "discount" numeric(18,4), "discountValidityBasedOn" character varying NOT NULL DEFAULT 'Day(s) after invoice date', "discountValidity" integer NOT NULL DEFAULT '0', CONSTRAINT "PK_a7e7ab8cabd8982c57d817b7164" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_payment_terms_company_name" ON "payment_terms" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "payment_terms_templates" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "allocatePaymentBasedOnPaymentTerms" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_1bc9b686babf5c2e754a028c948" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_payment_terms_templates_company_name" ON "payment_terms_templates" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "payment_terms_template_details" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "paymentTermId" uuid, "description" text, "invoicePortion" numeric(18,4), "dueDateBasedOn" character varying NOT NULL DEFAULT 'Day(s) after invoice date', "creditDays" integer NOT NULL DEFAULT '0', "creditMonths" integer NOT NULL DEFAULT '0', "discountType" character varying NOT NULL DEFAULT 'Percentage', "discount" numeric(18,4), "discountValidityBasedOn" character varying NOT NULL DEFAULT 'Day(s) after invoice date', "discountValidity" integer NOT NULL DEFAULT '0', CONSTRAINT "PK_e3e82447e54e6e2d3055bb34a62" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_payment_terms_template_details_company_parent" ON "payment_terms_template_details" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "purchase_order_payment_schedules" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "paymentTermId" uuid, "description" text, "dueDate" date NOT NULL, "invoicePortion" numeric(18,4) NOT NULL, "paymentAmount" numeric(18,4) NOT NULL, "basePaymentAmount" numeric(18,4) NOT NULL, "discountType" character varying NOT NULL DEFAULT 'Percentage', "discount" numeric(18,4) NOT NULL, "discountDate" date, CONSTRAINT "PK_4baa464adc3b3e28f295dc4c770" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_purchase_order_payment_schedules_company_parent" ON "purchase_order_payment_schedules" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "purchase_invoice_payment_schedules" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "paymentTermId" uuid, "description" text, "dueDate" date NOT NULL, "invoicePortion" numeric(18,4) NOT NULL, "paymentAmount" numeric(18,4) NOT NULL, "basePaymentAmount" numeric(18,4) NOT NULL, "discountType" character varying NOT NULL DEFAULT 'Percentage', "discount" numeric(18,4) NOT NULL, "discountDate" date, CONSTRAINT "PK_fb5413d6d3a71b5c0d0d1147259" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_purchase_invoice_payment_schedules_company_parent" ON "purchase_invoice_payment_schedules" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "quotation_payment_schedules" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "paymentTermId" uuid, "description" text, "dueDate" date NOT NULL, "invoicePortion" numeric(18,4) NOT NULL, "paymentAmount" numeric(18,4) NOT NULL, "basePaymentAmount" numeric(18,4) NOT NULL, "discountType" character varying NOT NULL DEFAULT 'Percentage', "discount" numeric(18,4) NOT NULL, "discountDate" date, CONSTRAINT "PK_cdae7136c5880bac117f2c5ff53" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_quotation_payment_schedules_company_parent" ON "quotation_payment_schedules" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "sales_order_payment_schedules" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "paymentTermId" uuid, "description" text, "dueDate" date NOT NULL, "invoicePortion" numeric(18,4) NOT NULL, "paymentAmount" numeric(18,4) NOT NULL, "basePaymentAmount" numeric(18,4) NOT NULL, "discountType" character varying NOT NULL DEFAULT 'Percentage', "discount" numeric(18,4) NOT NULL, "discountDate" date, CONSTRAINT "PK_86d87f5d57ff47bf3ce82fbf74a" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_sales_order_payment_schedules_company_parent" ON "sales_order_payment_schedules" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "sales_invoice_payment_schedules" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "paymentTermId" uuid, "description" text, "dueDate" date NOT NULL, "invoicePortion" numeric(18,4) NOT NULL, "paymentAmount" numeric(18,4) NOT NULL, "basePaymentAmount" numeric(18,4) NOT NULL, "discountType" character varying NOT NULL DEFAULT 'Percentage', "discount" numeric(18,4) NOT NULL, "discountDate" date, CONSTRAINT "PK_143f824efc0b94bbe03596f3fb3" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_sales_invoice_payment_schedules_company_parent" ON "sales_invoice_payment_schedules" ("companyId", "parentId") `,
		);
		await queryRunner.query(`ALTER TABLE "customers" ADD "paymentTermsTemplateId" uuid`);
		await queryRunner.query(`ALTER TABLE "suppliers" ADD "paymentTermsTemplateId" uuid`);
		await queryRunner.query(`ALTER TABLE "purchase_orders" ADD "paymentTermsTemplateId" uuid`);
		await queryRunner.query(`ALTER TABLE "purchase_invoices" ADD "paymentTermsTemplateId" uuid`);
		await queryRunner.query(`ALTER TABLE "quotations" ADD "paymentTermsTemplateId" uuid`);
		await queryRunner.query(`ALTER TABLE "sales_orders" ADD "paymentTermsTemplateId" uuid`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" ADD "paymentTermsTemplateId" uuid`);
		await queryRunner.query(`ALTER TABLE "payment_entry_references" ADD "paymentTermId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "payment_terms_template_details" ADD CONSTRAINT "FK_3ed929d06833834bed50698c05a" FOREIGN KEY ("parentId") REFERENCES "payment_terms_templates"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_terms_template_details" ADD CONSTRAINT "FK_b3327a26780b89ff31038f7eb6a" FOREIGN KEY ("paymentTermId") REFERENCES "payment_terms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "customers" ADD CONSTRAINT "FK_868f2a0a71229de456aa44bd1cb" FOREIGN KEY ("paymentTermsTemplateId") REFERENCES "payment_terms_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "suppliers" ADD CONSTRAINT "FK_c5b5fef6c8c4ccf73de840a517b" FOREIGN KEY ("paymentTermsTemplateId") REFERENCES "payment_terms_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_payment_schedules" ADD CONSTRAINT "FK_23a7f79c35a8d202d5a30445690" FOREIGN KEY ("paymentTermId") REFERENCES "payment_terms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_payment_schedules" ADD CONSTRAINT "FK_cd6e52644aabcd4d28f3f55b97a" FOREIGN KEY ("parentId") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_payment_schedules" ADD CONSTRAINT "FK_7b3f314f702f1f1a613dca87fc7" FOREIGN KEY ("paymentTermId") REFERENCES "payment_terms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_payment_schedules" ADD CONSTRAINT "FK_ee5cb9acb19d9ed48a98ea195f0" FOREIGN KEY ("parentId") REFERENCES "purchase_invoices"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_payment_schedules" ADD CONSTRAINT "FK_a3a1646c0222b8a6dd812184966" FOREIGN KEY ("paymentTermId") REFERENCES "payment_terms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_payment_schedules" ADD CONSTRAINT "FK_571736638aee0cdfb0ab14bdf02" FOREIGN KEY ("parentId") REFERENCES "quotations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_payment_schedules" ADD CONSTRAINT "FK_34039c50d622fac295751288f33" FOREIGN KEY ("paymentTermId") REFERENCES "payment_terms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_payment_schedules" ADD CONSTRAINT "FK_7dfb5b61377d8d49d1504bd249f" FOREIGN KEY ("parentId") REFERENCES "sales_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_payment_schedules" ADD CONSTRAINT "FK_70ae5b2c46d11958a44ef3b873c" FOREIGN KEY ("paymentTermId") REFERENCES "payment_terms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_payment_schedules" ADD CONSTRAINT "FK_18f836cd99ad76fb069f7d4c4b1" FOREIGN KEY ("parentId") REFERENCES "sales_invoices"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_entry_references" ADD CONSTRAINT "FK_e8a2c95196bd1ef7d8d9d67077a" FOREIGN KEY ("paymentTermId") REFERENCES "payment_terms"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`INSERT INTO sales_invoice_payment_schedules ("companyId", "parentId", idx, "dueDate", "invoicePortion", "paymentAmount", "basePaymentAmount", discount) SELECT h."companyId", h.id, 1, h."dueDate", 100, CASE WHEN h."roundingAdjustment" <> 0 AND h."roundedTotal" <> 0 THEN h."roundedTotal" ELSE h."grandTotal" END, CASE WHEN h."roundingAdjustment" <> 0 AND h."roundedTotal" <> 0 THEN h."baseRoundedTotal" ELSE h."baseGrandTotal" END, 0 FROM sales_invoices h WHERE NOT h."isReturn"`,
		);
		await queryRunner.query(
			`INSERT INTO purchase_invoice_payment_schedules ("companyId", "parentId", idx, "dueDate", "invoicePortion", "paymentAmount", "basePaymentAmount", discount) SELECT h."companyId", h.id, 1, h."dueDate", 100, CASE WHEN h."roundingAdjustment" <> 0 AND h."roundedTotal" <> 0 THEN h."roundedTotal" ELSE h."grandTotal" END, CASE WHEN h."roundingAdjustment" <> 0 AND h."roundedTotal" <> 0 THEN h."baseRoundedTotal" ELSE h."baseGrandTotal" END, 0 FROM purchase_invoices h WHERE NOT h."isReturn"`,
		);
		await queryRunner.query(
			`INSERT INTO sales_order_payment_schedules ("companyId", "parentId", idx, "dueDate", "invoicePortion", "paymentAmount", "basePaymentAmount", discount) SELECT h."companyId", h.id, 1, h."transactionDate", 100, CASE WHEN h."roundingAdjustment" <> 0 AND h."roundedTotal" <> 0 THEN h."roundedTotal" ELSE h."grandTotal" END, CASE WHEN h."roundingAdjustment" <> 0 AND h."roundedTotal" <> 0 THEN h."baseRoundedTotal" ELSE h."baseGrandTotal" END, 0 FROM sales_orders h`,
		);
		await queryRunner.query(
			`INSERT INTO purchase_order_payment_schedules ("companyId", "parentId", idx, "dueDate", "invoicePortion", "paymentAmount", "basePaymentAmount", discount) SELECT h."companyId", h.id, 1, h."transactionDate", 100, CASE WHEN h."roundingAdjustment" <> 0 AND h."roundedTotal" <> 0 THEN h."roundedTotal" ELSE h."grandTotal" END, CASE WHEN h."roundingAdjustment" <> 0 AND h."roundedTotal" <> 0 THEN h."baseRoundedTotal" ELSE h."baseGrandTotal" END, 0 FROM purchase_orders h`,
		);
		await queryRunner.query(
			`INSERT INTO quotation_payment_schedules ("companyId", "parentId", idx, "dueDate", "invoicePortion", "paymentAmount", "basePaymentAmount", discount) SELECT h."companyId", h.id, 1, h."transactionDate", 100, CASE WHEN h."roundingAdjustment" <> 0 AND h."roundedTotal" <> 0 THEN h."roundedTotal" ELSE h."grandTotal" END, CASE WHEN h."roundingAdjustment" <> 0 AND h."roundedTotal" <> 0 THEN h."baseRoundedTotal" ELSE h."baseGrandTotal" END, 0 FROM quotations h`,
		);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "payment_entry_references" DROP CONSTRAINT "FK_e8a2c95196bd1ef7d8d9d67077a"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_payment_schedules" DROP CONSTRAINT "FK_18f836cd99ad76fb069f7d4c4b1"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_payment_schedules" DROP CONSTRAINT "FK_70ae5b2c46d11958a44ef3b873c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_payment_schedules" DROP CONSTRAINT "FK_7dfb5b61377d8d49d1504bd249f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_order_payment_schedules" DROP CONSTRAINT "FK_34039c50d622fac295751288f33"`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_payment_schedules" DROP CONSTRAINT "FK_571736638aee0cdfb0ab14bdf02"`,
		);
		await queryRunner.query(
			`ALTER TABLE "quotation_payment_schedules" DROP CONSTRAINT "FK_a3a1646c0222b8a6dd812184966"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_payment_schedules" DROP CONSTRAINT "FK_ee5cb9acb19d9ed48a98ea195f0"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_payment_schedules" DROP CONSTRAINT "FK_7b3f314f702f1f1a613dca87fc7"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_payment_schedules" DROP CONSTRAINT "FK_cd6e52644aabcd4d28f3f55b97a"`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_order_payment_schedules" DROP CONSTRAINT "FK_23a7f79c35a8d202d5a30445690"`,
		);
		await queryRunner.query(`ALTER TABLE "suppliers" DROP CONSTRAINT "FK_c5b5fef6c8c4ccf73de840a517b"`);
		await queryRunner.query(`ALTER TABLE "customers" DROP CONSTRAINT "FK_868f2a0a71229de456aa44bd1cb"`);
		await queryRunner.query(
			`ALTER TABLE "payment_terms_template_details" DROP CONSTRAINT "FK_b3327a26780b89ff31038f7eb6a"`,
		);
		await queryRunner.query(
			`ALTER TABLE "payment_terms_template_details" DROP CONSTRAINT "FK_3ed929d06833834bed50698c05a"`,
		);
		await queryRunner.query(`ALTER TABLE "payment_entry_references" DROP COLUMN "paymentTermId"`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" DROP COLUMN "paymentTermsTemplateId"`);
		await queryRunner.query(`ALTER TABLE "sales_orders" DROP COLUMN "paymentTermsTemplateId"`);
		await queryRunner.query(`ALTER TABLE "quotations" DROP COLUMN "paymentTermsTemplateId"`);
		await queryRunner.query(`ALTER TABLE "purchase_invoices" DROP COLUMN "paymentTermsTemplateId"`);
		await queryRunner.query(`ALTER TABLE "purchase_orders" DROP COLUMN "paymentTermsTemplateId"`);
		await queryRunner.query(`ALTER TABLE "suppliers" DROP COLUMN "paymentTermsTemplateId"`);
		await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN "paymentTermsTemplateId"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_sales_invoice_payment_schedules_company_parent"`);
		await queryRunner.query(`DROP TABLE "sales_invoice_payment_schedules"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_sales_order_payment_schedules_company_parent"`);
		await queryRunner.query(`DROP TABLE "sales_order_payment_schedules"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_quotation_payment_schedules_company_parent"`);
		await queryRunner.query(`DROP TABLE "quotation_payment_schedules"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_purchase_invoice_payment_schedules_company_parent"`);
		await queryRunner.query(`DROP TABLE "purchase_invoice_payment_schedules"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_purchase_order_payment_schedules_company_parent"`);
		await queryRunner.query(`DROP TABLE "purchase_order_payment_schedules"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_payment_terms_template_details_company_parent"`);
		await queryRunner.query(`DROP TABLE "payment_terms_template_details"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_payment_terms_templates_company_name"`);
		await queryRunner.query(`DROP TABLE "payment_terms_templates"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_payment_terms_company_name"`);
		await queryRunner.query(`DROP TABLE "payment_terms"`);
	}
}

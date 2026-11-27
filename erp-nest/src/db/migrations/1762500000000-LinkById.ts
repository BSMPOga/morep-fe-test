import { MigrationInterface, QueryRunner } from "typeorm";

// Links become ids with foreign keys, so records can be renamed and a linked record cannot be deleted. Child rows
// kept in jsonb (item UOMs, tax rows) move to child tables so they get foreign keys too. Existing data is converted
// by name within each company; a name that matches nothing fails the migration on a required link.

// [table, old name column, new id column, target table, required, foreign key name]
const LINKS: [string, string, string, string, boolean, string][] = [
	["accounts", "parentAccount", "parentAccountId", "accounts", false, "FK_18db4cd8b57ee0227f4c000278c"],
	[
		"cost_centers",
		"parentCostCenter",
		"parentCostCenterId",
		"cost_centers",
		false,
		"FK_f10e2338f1f240e96398df8626c",
	],
	[
		"item_groups",
		"parentItemGroup",
		"parentItemGroupId",
		"item_groups",
		false,
		"FK_fbb4c8122c0435545c9b9cdf359",
	],
	[
		"warehouses",
		"parentWarehouse",
		"parentWarehouseId",
		"warehouses",
		false,
		"FK_e7821a883a041014236ae860e6d",
	],
	["items", "itemGroup", "itemGroupId", "item_groups", true, "FK_34f875bcf56f22e4370bc53f029"],
	["items", "stockUom", "stockUomId", "uoms", true, "FK_76eb8ef637436b2d21d14191798"],
	["items", "defaultWarehouse", "defaultWarehouseId", "warehouses", false, "FK_348cf8c5c5a8a73b4ef6846b920"],
	[
		"items",
		"itemTaxTemplate",
		"itemTaxTemplateId",
		"item_tax_templates",
		false,
		"FK_82fb963d3ac3eb88eaa00df4b7a",
	],
	["item_prices", "itemCode", "itemId", "items", true, "FK_f29a9596a9f540ac34880b21441"],
	["item_prices", "priceList", "priceListId", "price_lists", true, "FK_6d22e8b73c2829af9d5b2e60114"],
	["item_prices", "uom", "uomId", "uoms", true, "FK_590b901d70c561d3f3614a9d0a1"],
	[
		"customers",
		"defaultPriceList",
		"defaultPriceListId",
		"price_lists",
		false,
		"FK_fc5344811923ecb20957120c6c7",
	],
	[
		"suppliers",
		"defaultPriceList",
		"defaultPriceListId",
		"price_lists",
		false,
		"FK_97ee5e53effb69a40e26d3641bb",
	],
	["stock_ledger_entries", "itemCode", "itemId", "items", true, "FK_d6df3cd8c5d0658da2ca9d667e6"],
	["stock_ledger_entries", "warehouse", "warehouseId", "warehouses", true, "FK_32a297742ca1d2a6a0488103008"],
	["gl_entries", "account", "accountId", "accounts", true, "FK_1cb27da85923fb4a683dde416ee"],
	["gl_entries", "costCenter", "costCenterId", "cost_centers", false, "FK_c0cdf580999a609183fecae5154"],
	["companies", "costCenter", "costCenterId", "cost_centers", false, "FK_c9a312179de12360ce61d6ce3f0"],
	[
		"companies",
		"roundOffCostCenter",
		"roundOffCostCenterId",
		"cost_centers",
		false,
		"FK_72518537d0d37f2a8a521d4d381",
	],
	[
		"companies",
		"defaultBankAccount",
		"defaultBankAccountId",
		"accounts",
		false,
		"FK_3f2a422d742ab2ca3d00822a87a",
	],
	[
		"companies",
		"defaultCashAccount",
		"defaultCashAccountId",
		"accounts",
		false,
		"FK_71da3013594e033f20285ec77f3",
	],
	[
		"companies",
		"defaultReceivableAccount",
		"defaultReceivableAccountId",
		"accounts",
		false,
		"FK_965bc09825a67836700c39b40d8",
	],
	[
		"companies",
		"defaultPayableAccount",
		"defaultPayableAccountId",
		"accounts",
		false,
		"FK_2205b9c9909fa4aeff7a79698c8",
	],
	[
		"companies",
		"defaultIncomeAccount",
		"defaultIncomeAccountId",
		"accounts",
		false,
		"FK_9cc64eaa63f466a5256d1b7c4a2",
	],
	[
		"companies",
		"defaultExpenseAccount",
		"defaultExpenseAccountId",
		"accounts",
		false,
		"FK_1fd71a8fc2fe7b2e8e4aa6a05f5",
	],
	[
		"companies",
		"defaultInventoryAccount",
		"defaultInventoryAccountId",
		"accounts",
		false,
		"FK_eb786201bbc6bce1a237113ba57",
	],
	[
		"companies",
		"stockAdjustmentAccount",
		"stockAdjustmentAccountId",
		"accounts",
		false,
		"FK_c89fdbc83058f57202bd04582d5",
	],
	[
		"companies",
		"stockReceivedButNotBilled",
		"stockReceivedButNotBilledId",
		"accounts",
		false,
		"FK_72d290051ce4031d0f34bd709a0",
	],
	["companies", "roundOffAccount", "roundOffAccountId", "accounts", false, "FK_1fc3145520463e1b194ca5df061"],
	["companies", "writeOffAccount", "writeOffAccountId", "accounts", false, "FK_a05a865a27e6fe9a2e7e408cb9e"],
	[
		"companies",
		"exchangeGainLossAccount",
		"exchangeGainLossAccountId",
		"accounts",
		false,
		"FK_a61c6916fe8c0d0d41239794254",
	],
];

// [table, parent table, link columns as [column, target table, foreign key name], other columns, parent fk name]
const CHILD_TABLES: {
	table: string;
	ddl: string;
	parent: string;
	parentFk: string;
	links: [string, string, string][];
}[] = [
	{
		table: "item_uoms",
		parent: "items",
		parentFk: "FK_2a72dceb8bc7b40f30825ee4934",
		ddl: `"uomId" uuid NOT NULL, "conversionFactor" numeric(18,4) NOT NULL`,
		links: [["uomId", "uoms", "FK_dc60007f8343287d3e4379dd4f0"]],
	},
	{
		table: "sales_taxes_and_charges",
		parent: "sales_tax_templates",
		parentFk: "FK_53ee3fdf3372cf57807eaadd7dd",
		ddl: `"chargeType" character varying NOT NULL, "accountHeadId" uuid NOT NULL, "description" text,
				"rate" numeric(18,4), "taxAmount" numeric(18,4), "rowId" integer,
				"includedInPrintRate" boolean NOT NULL DEFAULT false, "costCenterId" uuid`,
		links: [
			["accountHeadId", "accounts", "FK_e96b89f212f7448a4e2f959c6f5"],
			["costCenterId", "cost_centers", "FK_b8e9f3f79ad1816d1c8951a36d0"],
		],
	},
	{
		table: "purchase_taxes_and_charges",
		parent: "purchase_tax_templates",
		parentFk: "FK_3a723f1dd44b7f04cc70ad2cbbe",
		ddl: `"chargeType" character varying NOT NULL, "accountHeadId" uuid NOT NULL, "description" text,
				"rate" numeric(18,4), "taxAmount" numeric(18,4), "rowId" integer,
				"includedInPrintRate" boolean NOT NULL DEFAULT false, "costCenterId" uuid,
				"category" character varying NOT NULL DEFAULT 'Total', "addDeductTax" character varying NOT NULL DEFAULT 'Add'`,
		links: [
			["accountHeadId", "accounts", "FK_576c2f8b253c85576bf60354908"],
			["costCenterId", "cost_centers", "FK_6946ebe1fe278ad2fd2533020f2"],
		],
	},
	{
		table: "item_tax_template_details",
		parent: "item_tax_templates",
		parentFk: "FK_4ea3709a624b9d5ce5895401405",
		ddl: `"taxTypeId" uuid NOT NULL, "taxRate" numeric(18,4) NOT NULL`,
		links: [["taxTypeId", "accounts", "FK_98028891b4fc7dd02c6297e7148"]],
	},
];

// A jsonb row's field as the id of the named row in the same company.
const idOf = (target: string, field: string) =>
	`(SELECT t.id FROM "${target}" t WHERE t."companyId" = p."companyId" AND t.name = r->>'${field}')`;
// And back: the id's name.
const nameOf = (target: string, column: string) =>
	`(SELECT t.name FROM "${target}" t WHERE t.id = c."${column}")`;

export class LinkById1762500000000 implements MigrationInterface {
	name = "LinkById1762500000000";

	async up(queryRunner: QueryRunner): Promise<void> {
		const q = (sql: string) => queryRunner.query(sql);
		// The ledgers are append-only by trigger; this one-off conversion rewrites their link columns.
		await q(`ALTER TABLE "gl_entries" DISABLE TRIGGER USER`);
		await q(`ALTER TABLE "stock_ledger_entries" DISABLE TRIGGER USER`);

		for (const child of CHILD_TABLES) {
			await q(`CREATE TABLE "${child.table}" ("id" uuid NOT NULL DEFAULT gen_random_uuid(),
				"companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, ${child.ddl},
				CONSTRAINT "PK_${child.table}" PRIMARY KEY ("id"))`);
			await q(
				`CREATE INDEX "IDX_${child.table}_company_parent" ON "${child.table}" ("companyId", "parentId")`,
			);
		}
		const rows = (parent: string, list: string) =>
			`FROM "${parent}" p, jsonb_array_elements(p."${list}") WITH ORDINALITY AS e(r, idx)`;
		await q(`INSERT INTO "item_uoms" ("companyId", "parentId", "idx", "uomId", "conversionFactor")
			SELECT p."companyId", p.id, e.idx, ${idOf("uoms", "uom")}, (r->>'conversionFactor')::numeric
			${rows("items", "uoms")}`);
		for (const [table, parent, extra, extraValues] of [
			["sales_taxes_and_charges", "sales_tax_templates", "", ""],
			[
				"purchase_taxes_and_charges",
				"purchase_tax_templates",
				`, "category", "addDeductTax"`,
				`, COALESCE(r->>'category', 'Total'), COALESCE(r->>'addDeductTax', 'Add')`,
			],
		]) {
			await q(`INSERT INTO "${table}" ("companyId", "parentId", "idx", "chargeType", "accountHeadId", "description",
				"rate", "taxAmount", "rowId", "includedInPrintRate", "costCenterId"${extra})
				SELECT p."companyId", p.id, e.idx, r->>'chargeType', ${idOf("accounts", "accountHead")}, r->>'description',
				(r->>'rate')::numeric, (r->>'taxAmount')::numeric, (r->>'rowId')::int,
				COALESCE((r->>'includedInPrintRate')::boolean, false), ${idOf("cost_centers", "costCenter")}${extraValues}
				${rows(parent, "taxes")}`);
		}
		await q(`INSERT INTO "item_tax_template_details" ("companyId", "parentId", "idx", "taxTypeId", "taxRate")
			SELECT p."companyId", p.id, e.idx, ${idOf("accounts", "taxType")}, (r->>'taxRate')::numeric
			${rows("item_tax_templates", "taxes")}`);
		await q(`ALTER TABLE "items" DROP COLUMN "uoms"`);
		for (const parent of ["sales_tax_templates", "purchase_tax_templates", "item_tax_templates"]) {
			await q(`ALTER TABLE "${parent}" DROP COLUMN "taxes"`);
		}

		await q(`DROP INDEX "IDX_item_prices_company_item_list_uom"`);
		await q(`DROP INDEX "IDX_stock_ledger_company_item_warehouse"`);
		for (const [table, old, column, target, required] of LINKS) {
			const company = table === "companies" ? `c.id` : `c."companyId"`;
			await q(`ALTER TABLE "${table}" ADD "${column}" uuid`);
			await q(`UPDATE "${table}" c SET "${column}" = t.id FROM "${target}" t
				WHERE t."companyId" = ${company} AND t.name = c."${old}"`);
			await q(`ALTER TABLE "${table}" DROP COLUMN "${old}"`);
			if (required) await q(`ALTER TABLE "${table}" ALTER COLUMN "${column}" SET NOT NULL`);
		}
		await q(`CREATE UNIQUE INDEX "IDX_item_prices_company_item_list_uom" ON "item_prices"
			("companyId", "itemId", "priceListId", "uomId")`);
		await q(`CREATE INDEX "IDX_stock_ledger_company_item_warehouse" ON "stock_ledger_entries"
			("companyId", "itemId", "warehouseId")`);

		// Draft and posted document bodies link by id too.
		await q(`UPDATE "documents" p SET payload = jsonb_set(payload, '{lines}', COALESCE((
			SELECT jsonb_agg((r - 'account' - 'costCenter')
				|| jsonb_build_object('accountId', ${idOf("accounts", "account")})
				|| jsonb_strip_nulls(jsonb_build_object('costCenterId', ${idOf("cost_centers", "costCenter")}))
				ORDER BY e.idx)
			FROM jsonb_array_elements(payload->'lines') WITH ORDINALITY AS e(r, idx)), '[]'))
			WHERE doctype = 'Journal Entry' AND jsonb_typeof(payload->'lines') = 'array'`);
		await q(`UPDATE "documents" p SET payload = jsonb_set(payload, '{lines}', COALESCE((
			SELECT jsonb_agg((r - 'itemCode' - 'warehouse')
				|| jsonb_build_object('itemId', ${idOf("items", "itemCode")}, 'warehouseId', ${idOf("warehouses", "warehouse")})
				ORDER BY e.idx)
			FROM jsonb_array_elements(payload->'lines') WITH ORDINALITY AS e(r, idx)), '[]'))
			WHERE doctype = 'Stock Entry' AND jsonb_typeof(payload->'lines') = 'array'`);

		for (const [table, , column, target, , fk] of LINKS) {
			await q(`ALTER TABLE "${table}" ADD CONSTRAINT "${fk}" FOREIGN KEY ("${column}")
				REFERENCES "${target}"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
		}
		for (const child of CHILD_TABLES) {
			await q(`ALTER TABLE "${child.table}" ADD CONSTRAINT "${child.parentFk}" FOREIGN KEY ("parentId")
				REFERENCES "${child.parent}"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
			for (const [column, target, fk] of child.links) {
				await q(`ALTER TABLE "${child.table}" ADD CONSTRAINT "${fk}" FOREIGN KEY ("${column}")
					REFERENCES "${target}"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
			}
		}

		await q(`ALTER TABLE "gl_entries" ENABLE TRIGGER USER`);
		await q(`ALTER TABLE "stock_ledger_entries" ENABLE TRIGGER USER`);
		await q(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		const q = (sql: string) => queryRunner.query(sql);
		await q(`ALTER TABLE "gl_entries" DISABLE TRIGGER USER`);
		await q(`ALTER TABLE "stock_ledger_entries" DISABLE TRIGGER USER`);

		await q(`UPDATE "documents" d SET payload = jsonb_set(payload, '{lines}', COALESCE((
			SELECT jsonb_agg((r - 'accountId' - 'costCenterId')
				|| jsonb_build_object('account', (SELECT name FROM accounts WHERE id::text = r->>'accountId'))
				|| jsonb_strip_nulls(jsonb_build_object('costCenter',
					(SELECT name FROM cost_centers WHERE id::text = r->>'costCenterId')))
				ORDER BY e.idx)
			FROM jsonb_array_elements(payload->'lines') WITH ORDINALITY AS e(r, idx)), '[]'))
			WHERE doctype = 'Journal Entry' AND jsonb_typeof(payload->'lines') = 'array'`);
		await q(`UPDATE "documents" d SET payload = jsonb_set(payload, '{lines}', COALESCE((
			SELECT jsonb_agg((r - 'itemId' - 'warehouseId') || jsonb_build_object(
				'itemCode', (SELECT name FROM items WHERE id::text = r->>'itemId'),
				'warehouse', (SELECT name FROM warehouses WHERE id::text = r->>'warehouseId'))
				ORDER BY e.idx)
			FROM jsonb_array_elements(payload->'lines') WITH ORDINALITY AS e(r, idx)), '[]'))
			WHERE doctype = 'Stock Entry' AND jsonb_typeof(payload->'lines') = 'array'`);

		await q(`DROP INDEX "IDX_item_prices_company_item_list_uom"`);
		await q(`DROP INDEX "IDX_stock_ledger_company_item_warehouse"`);
		for (const [table, old, column, , required, fk] of [...LINKS].reverse()) {
			const target = LINKS.find((link) => link[5] === fk)![3];
			await q(`ALTER TABLE "${table}" DROP CONSTRAINT "${fk}"`);
			await q(`ALTER TABLE "${table}" ADD "${old}" character varying`);
			await q(`UPDATE "${table}" c SET "${old}" = ${nameOf(target, column)}`);
			await q(`ALTER TABLE "${table}" DROP COLUMN "${column}"`);
			if (required) await q(`ALTER TABLE "${table}" ALTER COLUMN "${old}" SET NOT NULL`);
		}
		await q(`CREATE UNIQUE INDEX "IDX_item_prices_company_item_list_uom" ON "item_prices"
			("companyId", "itemCode", "priceList", "uom")`);
		await q(`CREATE INDEX "IDX_stock_ledger_company_item_warehouse" ON "stock_ledger_entries"
			("companyId", "itemCode", "warehouse")`);

		await q(`ALTER TABLE "items" ADD "uoms" jsonb NOT NULL DEFAULT '[]'`);
		await q(`UPDATE "items" p SET "uoms" = COALESCE((SELECT jsonb_agg(jsonb_build_object(
			'uom', (SELECT name FROM uoms WHERE id = c."uomId"), 'conversionFactor', c."conversionFactor"::text)
			ORDER BY c.idx) FROM "item_uoms" c WHERE c."parentId" = p.id), '[]')`);
		for (const [parent, table, extra] of [
			["sales_tax_templates", "sales_taxes_and_charges", ""],
			[
				"purchase_tax_templates",
				"purchase_taxes_and_charges",
				`, 'category', c.category, 'addDeductTax', c."addDeductTax"`,
			],
		]) {
			await q(`ALTER TABLE "${parent}" ADD "taxes" jsonb NOT NULL DEFAULT '[]'`);
			await q(`UPDATE "${parent}" p SET "taxes" = COALESCE((SELECT jsonb_agg(jsonb_build_object(
				'chargeType', c."chargeType", 'accountHead', ${nameOf("accounts", "accountHeadId")},
				'description', c.description, 'rate', c.rate::text, 'taxAmount', c."taxAmount"::text, 'rowId', c."rowId",
				'includedInPrintRate', c."includedInPrintRate", 'costCenter', ${nameOf("cost_centers", "costCenterId")}${extra})
				ORDER BY c.idx) FROM "${table}" c WHERE c."parentId" = p.id), '[]')`);
		}
		await q(`ALTER TABLE "item_tax_templates" ADD "taxes" jsonb NOT NULL DEFAULT '[]'`);
		await q(`UPDATE "item_tax_templates" p SET "taxes" = COALESCE((SELECT jsonb_agg(jsonb_build_object(
			'taxType', ${nameOf("accounts", "taxTypeId")}, 'taxRate', c."taxRate"::text) ORDER BY c.idx)
			FROM "item_tax_template_details" c WHERE c."parentId" = p.id), '[]')`);
		for (const child of [...CHILD_TABLES].reverse()) await q(`DROP TABLE "${child.table}"`);

		await q(`ALTER TABLE "gl_entries" ENABLE TRIGGER USER`);
		await q(`ALTER TABLE "stock_ledger_entries" ENABLE TRIGGER USER`);
	}
}

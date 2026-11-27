import { MigrationInterface, QueryRunner } from "typeorm";

// Projects: projects, tasks (with dependencies), activity types and costs (masters); timesheets (documents); the project
// link on sales orders and invoices, purchase invoice rows, stock entries and work orders; the timesheet a sales
// invoice row bills. Existing companies' Projects User gets ERPNext's submit and cancel on projects.

export class Projects1763400000000 implements MigrationInterface {
	name = "Projects1763400000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "projects" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "status" character varying NOT NULL DEFAULT 'Open', "priority" character varying NOT NULL DEFAULT 'Medium', "percentCompleteMethod" character varying NOT NULL DEFAULT 'Task Completion', "percentComplete" numeric(18,4), "expectedStartDate" date, "expectedEndDate" date, "customerId" uuid, "costCenterId" uuid, "estimatedCosting" numeric(18,4), "notes" text, CONSTRAINT "PK_6271df0a7aed1d6c0691ce6ac50" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_projects_company_name" ON "projects" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "tasks" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "subject" character varying NOT NULL, "projectId" uuid, "status" character varying NOT NULL DEFAULT 'Open', "priority" character varying NOT NULL DEFAULT 'Medium', "expStartDate" date, "expEndDate" date, "expectedTime" numeric(18,4), "progress" numeric(18,4), "taskWeight" numeric(18,4), "isGroup" boolean NOT NULL DEFAULT false, "parentTaskId" uuid, "completedOn" date, "description" text, CONSTRAINT "PK_8d12ff38fcc62aaba2cab748772" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_tasks_company_project" ON "tasks" ("companyId", "projectId") `,
		);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_tasks_company_name" ON "tasks" ("companyId", "name") `);
		await queryRunner.query(
			`CREATE TABLE "task_dependencies" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "taskId" uuid NOT NULL, CONSTRAINT "PK_e31de0e173af595a21c4ec8e48b" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_task_dependencies_company_parent" ON "task_dependencies" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "activity_types" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "costingRate" numeric(18,4) NOT NULL, "billingRate" numeric(18,4) NOT NULL, "disabled" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_d45d361b95e5d9736167be43f0d" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_activity_types_company_name" ON "activity_types" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "activity_costs" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "activityTypeId" uuid NOT NULL, "employeeId" uuid, "costingRate" numeric(18,4) NOT NULL, "billingRate" numeric(18,4) NOT NULL, CONSTRAINT "PK_91238865a239d4e9980f75fa16c" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_activity_costs_company_type" ON "activity_costs" ("companyId", "activityTypeId") `,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_activity_costs_company_name" ON "activity_costs" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "timesheets" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "employeeId" uuid NOT NULL, "note" text, "totalHours" numeric(18,4) NOT NULL, "totalBillableHours" numeric(18,4) NOT NULL, "totalBillableAmount" numeric(18,4) NOT NULL, "totalCostingAmount" numeric(18,4) NOT NULL, "totalBilledAmount" numeric(18,4) NOT NULL, "perBilled" numeric(18,4) NOT NULL, CONSTRAINT "PK_1dc280b68c9353ecce41a34be71" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_timesheets_company_employee" ON "timesheets" ("companyId", "employeeId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "timesheet_logs" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "activityTypeId" uuid NOT NULL, "fromTime" TIMESTAMP WITH TIME ZONE NOT NULL, "toTime" TIMESTAMP WITH TIME ZONE NOT NULL, "hours" numeric(18,4) NOT NULL, "projectId" uuid, "taskId" uuid, "isBillable" boolean NOT NULL DEFAULT false, "billingHours" numeric(18,4) NOT NULL, "billingRate" numeric(18,4) NOT NULL, "billingAmount" numeric(18,4) NOT NULL, "costingRate" numeric(18,4) NOT NULL, "costingAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_2bbe4b5ce280ddce89c7ecf5113" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_timesheet_logs_company_project" ON "timesheet_logs" ("companyId", "projectId") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_timesheet_logs_company_parent" ON "timesheet_logs" ("companyId", "parentId") `,
		);
		await queryRunner.query(`ALTER TABLE "purchase_invoice_items" ADD "projectId" uuid`);
		await queryRunner.query(`ALTER TABLE "sales_orders" ADD "projectId" uuid`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" ADD "projectId" uuid`);
		await queryRunner.query(`ALTER TABLE "sales_invoice_items" ADD "timesheetId" uuid`);
		await queryRunner.query(`ALTER TABLE "work_orders" ADD "projectId" uuid`);
		await queryRunner.query(`ALTER TABLE "stock_entries" ADD "projectId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "projects" ADD CONSTRAINT "FK_1699d6164673cbc856b9107b847" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "projects" ADD CONSTRAINT "FK_337049baea99e9ec691b442f713" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "tasks" ADD CONSTRAINT "FK_e08fca67ca8966e6b9914bf2956" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "tasks" ADD CONSTRAINT "FK_34701b0b8d466af308ba202e4ef" FOREIGN KEY ("parentTaskId") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "task_dependencies" ADD CONSTRAINT "FK_4e7f1ba7c1e450903060bbbc9ee" FOREIGN KEY ("parentId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "task_dependencies" ADD CONSTRAINT "FK_70371fdc2193845ef4feb9fb879" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "activity_costs" ADD CONSTRAINT "FK_acbef184e7ffc096fdd0a04b72a" FOREIGN KEY ("activityTypeId") REFERENCES "activity_types"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "activity_costs" ADD CONSTRAINT "FK_5caec3f85a2d92c394bf61cecb0" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "FK_d0d2888fba44262e6da828de786" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "timesheets" ADD CONSTRAINT "FK_1dc280b68c9353ecce41a34be71" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "timesheets" ADD CONSTRAINT "FK_ff114055c64570460686de37c8e" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "timesheet_logs" ADD CONSTRAINT "FK_1e2daee5f5a9bcc64e0a7bdb0ae" FOREIGN KEY ("parentId") REFERENCES "timesheets"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "timesheet_logs" ADD CONSTRAINT "FK_1467259a05795c236f85d33bb2b" FOREIGN KEY ("activityTypeId") REFERENCES "activity_types"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "timesheet_logs" ADD CONSTRAINT "FK_8e9ead9ede082cd1862cc919010" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "timesheet_logs" ADD CONSTRAINT "FK_9fe3839fd65751fb324aee85745" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_orders" ADD CONSTRAINT "FK_1f875431efad0a97aefb1a71a6a" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoices" ADD CONSTRAINT "FK_fdbcde566f8bba661a523833ea2" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "FK_a2de0b9e1c455184e184202013f" FOREIGN KEY ("timesheetId") REFERENCES "timesheets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "work_orders" ADD CONSTRAINT "FK_e4fd817df226255e3a1f028f96c" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "stock_entries" ADD CONSTRAINT "FK_ddc78ce55234129a7b562e3f02d" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(`INSERT INTO "role_permissions" ("companyId", "roleId", "resource", "action")
			SELECT r."companyId", r.id, 'projects', x.action FROM roles r
			JOIN (VALUES ('submit'), ('cancel')) AS x(action) ON r.name = 'Projects User'
			ON CONFLICT DO NOTHING`);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DELETE FROM "role_permissions" p USING roles r WHERE r.id = p."roleId"
			AND r.name = 'Projects User' AND p.resource = 'projects' AND p.action IN ('submit', 'cancel')`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP CONSTRAINT "FK_ddc78ce55234129a7b562e3f02d"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP CONSTRAINT "FK_e4fd817df226255e3a1f028f96c"`);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_items" DROP CONSTRAINT "FK_a2de0b9e1c455184e184202013f"`,
		);
		await queryRunner.query(`ALTER TABLE "sales_invoices" DROP CONSTRAINT "FK_fdbcde566f8bba661a523833ea2"`);
		await queryRunner.query(`ALTER TABLE "sales_orders" DROP CONSTRAINT "FK_1f875431efad0a97aefb1a71a6a"`);
		await queryRunner.query(`ALTER TABLE "timesheet_logs" DROP CONSTRAINT "FK_9fe3839fd65751fb324aee85745"`);
		await queryRunner.query(`ALTER TABLE "timesheet_logs" DROP CONSTRAINT "FK_8e9ead9ede082cd1862cc919010"`);
		await queryRunner.query(`ALTER TABLE "timesheet_logs" DROP CONSTRAINT "FK_1467259a05795c236f85d33bb2b"`);
		await queryRunner.query(`ALTER TABLE "timesheet_logs" DROP CONSTRAINT "FK_1e2daee5f5a9bcc64e0a7bdb0ae"`);
		await queryRunner.query(`ALTER TABLE "timesheets" DROP CONSTRAINT "FK_ff114055c64570460686de37c8e"`);
		await queryRunner.query(`ALTER TABLE "timesheets" DROP CONSTRAINT "FK_1dc280b68c9353ecce41a34be71"`);
		await queryRunner.query(
			`ALTER TABLE "purchase_invoice_items" DROP CONSTRAINT "FK_d0d2888fba44262e6da828de786"`,
		);
		await queryRunner.query(`ALTER TABLE "activity_costs" DROP CONSTRAINT "FK_5caec3f85a2d92c394bf61cecb0"`);
		await queryRunner.query(`ALTER TABLE "activity_costs" DROP CONSTRAINT "FK_acbef184e7ffc096fdd0a04b72a"`);
		await queryRunner.query(
			`ALTER TABLE "task_dependencies" DROP CONSTRAINT "FK_70371fdc2193845ef4feb9fb879"`,
		);
		await queryRunner.query(
			`ALTER TABLE "task_dependencies" DROP CONSTRAINT "FK_4e7f1ba7c1e450903060bbbc9ee"`,
		);
		await queryRunner.query(`ALTER TABLE "tasks" DROP CONSTRAINT "FK_34701b0b8d466af308ba202e4ef"`);
		await queryRunner.query(`ALTER TABLE "tasks" DROP CONSTRAINT "FK_e08fca67ca8966e6b9914bf2956"`);
		await queryRunner.query(`ALTER TABLE "projects" DROP CONSTRAINT "FK_337049baea99e9ec691b442f713"`);
		await queryRunner.query(`ALTER TABLE "projects" DROP CONSTRAINT "FK_1699d6164673cbc856b9107b847"`);
		await queryRunner.query(`ALTER TABLE "stock_entries" DROP COLUMN "projectId"`);
		await queryRunner.query(`ALTER TABLE "work_orders" DROP COLUMN "projectId"`);
		await queryRunner.query(`ALTER TABLE "sales_invoice_items" DROP COLUMN "timesheetId"`);
		await queryRunner.query(`ALTER TABLE "sales_invoices" DROP COLUMN "projectId"`);
		await queryRunner.query(`ALTER TABLE "sales_orders" DROP COLUMN "projectId"`);
		await queryRunner.query(`ALTER TABLE "purchase_invoice_items" DROP COLUMN "projectId"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_timesheet_logs_company_parent"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_timesheet_logs_company_project"`);
		await queryRunner.query(`DROP TABLE "timesheet_logs"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_timesheets_company_employee"`);
		await queryRunner.query(`DROP TABLE "timesheets"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_activity_costs_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_activity_costs_company_type"`);
		await queryRunner.query(`DROP TABLE "activity_costs"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_activity_types_company_name"`);
		await queryRunner.query(`DROP TABLE "activity_types"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_task_dependencies_company_parent"`);
		await queryRunner.query(`DROP TABLE "task_dependencies"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_tasks_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_tasks_company_project"`);
		await queryRunner.query(`DROP TABLE "tasks"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_projects_company_name"`);
		await queryRunner.query(`DROP TABLE "projects"`);
	}
}

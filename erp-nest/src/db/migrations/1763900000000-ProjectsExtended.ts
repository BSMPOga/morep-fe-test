import { MigrationInterface, QueryRunner } from "typeorm";

// Projects (extended): project types, task types, project templates, project users and updates, expense claim
// types; expense claims and timesheet-based salary slips; user-only timesheets; timesheet logs billed by invoices'
// timesheets tables (existing logs: 0 billed); the project dimension on GL entries and journal entry lines.

export class ProjectsExtended1763900000000 implements MigrationInterface {
	name = "ProjectsExtended1763900000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "project_types" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "description" text, CONSTRAINT "PK_a92511c5000b6b331876bbbce08" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_project_types_company_name" ON "project_types" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "task_types" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "weight" numeric(18,4), "description" text, CONSTRAINT "PK_232576669c4df1f0a15e1300ce2" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_task_types_company_name" ON "task_types" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "project_templates" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectTypeId" uuid, CONSTRAINT "PK_8ad4477f22e9b6e0880f1053449" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_project_templates_company_name" ON "project_templates" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "project_template_tasks" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "subject" character varying NOT NULL, "start" integer NOT NULL DEFAULT '0', "duration" integer NOT NULL DEFAULT '0', "taskWeight" numeric(18,4), "taskTypeId" uuid, "description" text, "dependsOnRow" integer, CONSTRAINT "PK_2197f62a7fe4418b205924698de" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_project_template_tasks_company_parent" ON "project_template_tasks" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "project_users" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "userId" uuid NOT NULL, CONSTRAINT "PK_fe574d521dbce2249af4ee6cbe2" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_project_users_company_parent" ON "project_users" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "project_updates" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectId" uuid NOT NULL, "date" date NOT NULL, "sent" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_2093d4d18851bc0f6ec8b1197e7" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_project_updates_company_project" ON "project_updates" ("companyId", "projectId") `,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_project_updates_company_name" ON "project_updates" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "project_update_users" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "userId" uuid NOT NULL, "progress" text, CONSTRAINT "PK_1361b6c11c5ab970fed281906b6" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_project_update_users_company_parent" ON "project_update_users" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "expense_claim_types" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "defaultAccountId" uuid NOT NULL, "description" text, CONSTRAINT "PK_8cbe119a0ad0de09a89f774465b" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_expense_claim_types_company_name" ON "expense_claim_types" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "expense_claims" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "employeeId" uuid NOT NULL, "postingDate" date NOT NULL, "expenseApproverId" uuid, "approvalStatus" character varying NOT NULL DEFAULT 'Draft', "payableAccountId" uuid NOT NULL, "costCenterId" uuid, "projectId" uuid, "remark" text, "totalClaimedAmount" numeric(18,4) NOT NULL, "totalSanctionedAmount" numeric(18,4) NOT NULL, "totalAmountReimbursed" numeric(18,4) NOT NULL, "paymentVoucherNo" character varying, CONSTRAINT "PK_df3bf7ea3a3a31e39525a322ef6" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_expense_claims_company_employee" ON "expense_claims" ("companyId", "employeeId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "expense_claim_details" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "expenseDate" date NOT NULL, "expenseTypeId" uuid NOT NULL, "description" text, "amount" numeric(18,4) NOT NULL, "sanctionedAmount" numeric(18,4) NOT NULL, "accountId" uuid NOT NULL, "costCenterId" uuid, "projectId" uuid, CONSTRAINT "PK_a99b42293c1b0cf3625811527a8" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_expense_claim_details_company_project" ON "expense_claim_details" ("companyId", "projectId") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_expense_claim_details_company_parent" ON "expense_claim_details" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "salary_slips" ("id" uuid NOT NULL, "companyId" uuid NOT NULL, "employeeId" uuid NOT NULL, "postingDate" date NOT NULL, "startDate" date NOT NULL, "endDate" date NOT NULL, "hourRate" numeric(18,4) NOT NULL, "salaryAccountId" uuid NOT NULL, "payableAccountId" uuid NOT NULL, "totalWorkingHours" numeric(18,4) NOT NULL, "grossPay" numeric(18,4) NOT NULL, "totalDeduction" numeric(18,4) NOT NULL, "netPay" numeric(18,4) NOT NULL, CONSTRAINT "PK_8b3b8f3f7362a4d09d0f3146f91" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_salary_slips_company_employee" ON "salary_slips" ("companyId", "employeeId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "salary_slip_timesheets" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "timesheetId" uuid NOT NULL, "workingHours" numeric(18,4) NOT NULL, CONSTRAINT "PK_3430d494075f2c6e87668ccc0bb" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_salary_slip_timesheets_company_parent" ON "salary_slip_timesheets" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "salary_slip_deductions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "description" text, "amount" numeric(18,4) NOT NULL, CONSTRAINT "PK_d39cc7b32e5626878baa474fa52" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_salary_slip_deductions_company_parent" ON "salary_slip_deductions" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "sales_invoice_timesheets" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "timesheetId" uuid NOT NULL, "timesheetLogId" uuid NOT NULL, "projectId" uuid, "billingHours" numeric(18,4) NOT NULL, "billingAmount" numeric(18,4) NOT NULL, CONSTRAINT "PK_4f207c5e8f39609bc23338aa268" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_sales_invoice_timesheets_company_parent" ON "sales_invoice_timesheets" ("companyId", "parentId") `,
		);
		await queryRunner.query(`ALTER TABLE "projects" ADD "projectTypeId" uuid`);
		await queryRunner.query(`ALTER TABLE "projects" ADD "projectTemplateId" uuid`);
		await queryRunner.query(`ALTER TABLE "projects" ADD "collectProgress" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(
			`ALTER TABLE "projects" ADD "frequency" character varying NOT NULL DEFAULT 'Daily'`,
		);
		await queryRunner.query(`ALTER TABLE "projects" ADD "message" text`);
		await queryRunner.query(`ALTER TABLE "tasks" ADD "taskTypeId" uuid`);
		await queryRunner.query(`ALTER TABLE "timesheets" ADD "userId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "timesheet_logs" ADD "billedAmount" numeric(18,4) NOT NULL DEFAULT 0`,
		);
		await queryRunner.query(`ALTER TABLE "timesheet_logs" ALTER COLUMN "billedAmount" DROP DEFAULT`);
		await queryRunner.query(`ALTER TABLE "timesheet_logs" ADD "salarySlipId" uuid`);
		await queryRunner.query(`ALTER TABLE "gl_entries" ADD "projectId" uuid`);
		await queryRunner.query(`ALTER TABLE "journal_entry_lines" ADD "projectId" uuid`);
		await queryRunner.query(`ALTER TABLE "timesheets" DROP CONSTRAINT "FK_ff114055c64570460686de37c8e"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_timesheets_company_employee"`);
		await queryRunner.query(`ALTER TABLE "timesheets" ALTER COLUMN "employeeId" DROP NOT NULL`);
		await queryRunner.query(
			`CREATE INDEX "IDX_timesheets_company_employee" ON "timesheets" ("companyId", "employeeId") `,
		);
		await queryRunner.query(
			`ALTER TABLE "project_templates" ADD CONSTRAINT "FK_1a4616ccd9c2f7a775e93cb172e" FOREIGN KEY ("projectTypeId") REFERENCES "project_types"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "project_template_tasks" ADD CONSTRAINT "FK_1aafb5151ad5f40c611138b481f" FOREIGN KEY ("parentId") REFERENCES "project_templates"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "project_template_tasks" ADD CONSTRAINT "FK_51ede035cd11c40f6102070332e" FOREIGN KEY ("taskTypeId") REFERENCES "task_types"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "projects" ADD CONSTRAINT "FK_13409def29f33c1f5ac44ebb7d5" FOREIGN KEY ("projectTypeId") REFERENCES "project_types"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "projects" ADD CONSTRAINT "FK_5e1a52b26c324d01ebc430ecf9f" FOREIGN KEY ("projectTemplateId") REFERENCES "project_templates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "project_users" ADD CONSTRAINT "FK_e1a3f579bb27521200313751bdb" FOREIGN KEY ("parentId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "project_users" ADD CONSTRAINT "FK_6ebc83af455ff1ed9573c823e23" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "project_updates" ADD CONSTRAINT "FK_9eb8470a1333d4a546db555a012" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "project_update_users" ADD CONSTRAINT "FK_2f4d2d4ae9fc073281976359b65" FOREIGN KEY ("parentId") REFERENCES "project_updates"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "project_update_users" ADD CONSTRAINT "FK_4225a7bd98cd935d5ee2d945c52" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_types" ADD CONSTRAINT "FK_5e9194bfb824b4df8452c6121e2" FOREIGN KEY ("defaultAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "tasks" ADD CONSTRAINT "FK_87fc96ddd3cf917315d4c69bdc3" FOREIGN KEY ("taskTypeId") REFERENCES "task_types"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "timesheets" ADD CONSTRAINT "FK_ff114055c64570460686de37c8e" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "timesheets" ADD CONSTRAINT "FK_febd9f329a975672fa9a1f4448a" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claims" ADD CONSTRAINT "FK_df3bf7ea3a3a31e39525a322ef6" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claims" ADD CONSTRAINT "FK_2b9595bf43d3baac8654156351b" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claims" ADD CONSTRAINT "FK_1faf82aaaa22669334dae782b3d" FOREIGN KEY ("expenseApproverId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claims" ADD CONSTRAINT "FK_add6ee2b2d47e27ad4868d6ea1f" FOREIGN KEY ("payableAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claims" ADD CONSTRAINT "FK_2bb88e05cc2a69a87dd3dc79f5e" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claims" ADD CONSTRAINT "FK_c16e2567b723ac1614e2c204063" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_details" ADD CONSTRAINT "FK_3b2b633b9c3bb9f9fe304a7cd53" FOREIGN KEY ("parentId") REFERENCES "expense_claims"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_details" ADD CONSTRAINT "FK_d407c7dc304a255be8a807b7a3e" FOREIGN KEY ("expenseTypeId") REFERENCES "expense_claim_types"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_details" ADD CONSTRAINT "FK_8f0e810ba7a4d1ba807d555e50b" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_details" ADD CONSTRAINT "FK_396b0cf3486d07ee654ab5b3587" FOREIGN KEY ("costCenterId") REFERENCES "cost_centers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_details" ADD CONSTRAINT "FK_a00e39c6221805809ef4d754648" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "salary_slips" ADD CONSTRAINT "FK_8b3b8f3f7362a4d09d0f3146f91" FOREIGN KEY ("id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "salary_slips" ADD CONSTRAINT "FK_59799dc871d0257d209a76fd2cb" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "salary_slips" ADD CONSTRAINT "FK_f1b959ddf0c0d4b1c766bab2c57" FOREIGN KEY ("salaryAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "salary_slips" ADD CONSTRAINT "FK_d656b2ed01babe2fc447cb41a7f" FOREIGN KEY ("payableAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "salary_slip_timesheets" ADD CONSTRAINT "FK_d4e0f12ed0d546b4a02ff774301" FOREIGN KEY ("parentId") REFERENCES "salary_slips"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "salary_slip_timesheets" ADD CONSTRAINT "FK_b7fbd767aefed8638fa7a57e2a5" FOREIGN KEY ("timesheetId") REFERENCES "timesheets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "salary_slip_deductions" ADD CONSTRAINT "FK_7407caa01b3554ff7b2622dfb38" FOREIGN KEY ("parentId") REFERENCES "salary_slips"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_timesheets" ADD CONSTRAINT "FK_817660f4220ac20907bcd92a7aa" FOREIGN KEY ("parentId") REFERENCES "sales_invoices"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_timesheets" ADD CONSTRAINT "FK_b16969b5bdf7badf1d977f89eb2" FOREIGN KEY ("timesheetLogId") REFERENCES "timesheet_logs"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "FK_66390df58540c6ed103b69714fa" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "journal_entry_lines" DROP CONSTRAINT "FK_66390df58540c6ed103b69714fa"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_timesheets" DROP CONSTRAINT "FK_b16969b5bdf7badf1d977f89eb2"`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_invoice_timesheets" DROP CONSTRAINT "FK_817660f4220ac20907bcd92a7aa"`,
		);
		await queryRunner.query(
			`ALTER TABLE "salary_slip_deductions" DROP CONSTRAINT "FK_7407caa01b3554ff7b2622dfb38"`,
		);
		await queryRunner.query(
			`ALTER TABLE "salary_slip_timesheets" DROP CONSTRAINT "FK_b7fbd767aefed8638fa7a57e2a5"`,
		);
		await queryRunner.query(
			`ALTER TABLE "salary_slip_timesheets" DROP CONSTRAINT "FK_d4e0f12ed0d546b4a02ff774301"`,
		);
		await queryRunner.query(`ALTER TABLE "salary_slips" DROP CONSTRAINT "FK_d656b2ed01babe2fc447cb41a7f"`);
		await queryRunner.query(`ALTER TABLE "salary_slips" DROP CONSTRAINT "FK_f1b959ddf0c0d4b1c766bab2c57"`);
		await queryRunner.query(`ALTER TABLE "salary_slips" DROP CONSTRAINT "FK_59799dc871d0257d209a76fd2cb"`);
		await queryRunner.query(`ALTER TABLE "salary_slips" DROP CONSTRAINT "FK_8b3b8f3f7362a4d09d0f3146f91"`);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_details" DROP CONSTRAINT "FK_a00e39c6221805809ef4d754648"`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_details" DROP CONSTRAINT "FK_396b0cf3486d07ee654ab5b3587"`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_details" DROP CONSTRAINT "FK_8f0e810ba7a4d1ba807d555e50b"`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_details" DROP CONSTRAINT "FK_d407c7dc304a255be8a807b7a3e"`,
		);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_details" DROP CONSTRAINT "FK_3b2b633b9c3bb9f9fe304a7cd53"`,
		);
		await queryRunner.query(`ALTER TABLE "expense_claims" DROP CONSTRAINT "FK_c16e2567b723ac1614e2c204063"`);
		await queryRunner.query(`ALTER TABLE "expense_claims" DROP CONSTRAINT "FK_2bb88e05cc2a69a87dd3dc79f5e"`);
		await queryRunner.query(`ALTER TABLE "expense_claims" DROP CONSTRAINT "FK_add6ee2b2d47e27ad4868d6ea1f"`);
		await queryRunner.query(`ALTER TABLE "expense_claims" DROP CONSTRAINT "FK_1faf82aaaa22669334dae782b3d"`);
		await queryRunner.query(`ALTER TABLE "expense_claims" DROP CONSTRAINT "FK_2b9595bf43d3baac8654156351b"`);
		await queryRunner.query(`ALTER TABLE "expense_claims" DROP CONSTRAINT "FK_df3bf7ea3a3a31e39525a322ef6"`);
		await queryRunner.query(`ALTER TABLE "timesheets" DROP CONSTRAINT "FK_febd9f329a975672fa9a1f4448a"`);
		await queryRunner.query(`ALTER TABLE "timesheets" DROP CONSTRAINT "FK_ff114055c64570460686de37c8e"`);
		await queryRunner.query(`ALTER TABLE "tasks" DROP CONSTRAINT "FK_87fc96ddd3cf917315d4c69bdc3"`);
		await queryRunner.query(
			`ALTER TABLE "expense_claim_types" DROP CONSTRAINT "FK_5e9194bfb824b4df8452c6121e2"`,
		);
		await queryRunner.query(
			`ALTER TABLE "project_update_users" DROP CONSTRAINT "FK_4225a7bd98cd935d5ee2d945c52"`,
		);
		await queryRunner.query(
			`ALTER TABLE "project_update_users" DROP CONSTRAINT "FK_2f4d2d4ae9fc073281976359b65"`,
		);
		await queryRunner.query(`ALTER TABLE "project_updates" DROP CONSTRAINT "FK_9eb8470a1333d4a546db555a012"`);
		await queryRunner.query(`ALTER TABLE "project_users" DROP CONSTRAINT "FK_6ebc83af455ff1ed9573c823e23"`);
		await queryRunner.query(`ALTER TABLE "project_users" DROP CONSTRAINT "FK_e1a3f579bb27521200313751bdb"`);
		await queryRunner.query(`ALTER TABLE "projects" DROP CONSTRAINT "FK_5e1a52b26c324d01ebc430ecf9f"`);
		await queryRunner.query(`ALTER TABLE "projects" DROP CONSTRAINT "FK_13409def29f33c1f5ac44ebb7d5"`);
		await queryRunner.query(
			`ALTER TABLE "project_template_tasks" DROP CONSTRAINT "FK_51ede035cd11c40f6102070332e"`,
		);
		await queryRunner.query(
			`ALTER TABLE "project_template_tasks" DROP CONSTRAINT "FK_1aafb5151ad5f40c611138b481f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "project_templates" DROP CONSTRAINT "FK_1a4616ccd9c2f7a775e93cb172e"`,
		);
		await queryRunner.query(`DROP INDEX "public"."IDX_timesheets_company_employee"`);
		await queryRunner.query(`ALTER TABLE "timesheets" ALTER COLUMN "employeeId" SET NOT NULL`);
		await queryRunner.query(
			`CREATE INDEX "IDX_timesheets_company_employee" ON "timesheets" ("companyId", "employeeId") `,
		);
		await queryRunner.query(
			`ALTER TABLE "timesheets" ADD CONSTRAINT "FK_ff114055c64570460686de37c8e" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(`ALTER TABLE "journal_entry_lines" DROP COLUMN "projectId"`);
		await queryRunner.query(`ALTER TABLE "gl_entries" DROP COLUMN "projectId"`);
		await queryRunner.query(`ALTER TABLE "timesheet_logs" DROP COLUMN "salarySlipId"`);
		await queryRunner.query(`ALTER TABLE "timesheet_logs" DROP COLUMN "billedAmount"`);
		await queryRunner.query(`ALTER TABLE "timesheets" DROP COLUMN "userId"`);
		await queryRunner.query(`ALTER TABLE "tasks" DROP COLUMN "taskTypeId"`);
		await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "message"`);
		await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "frequency"`);
		await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "collectProgress"`);
		await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "projectTemplateId"`);
		await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "projectTypeId"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_sales_invoice_timesheets_company_parent"`);
		await queryRunner.query(`DROP TABLE "sales_invoice_timesheets"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_salary_slip_deductions_company_parent"`);
		await queryRunner.query(`DROP TABLE "salary_slip_deductions"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_salary_slip_timesheets_company_parent"`);
		await queryRunner.query(`DROP TABLE "salary_slip_timesheets"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_salary_slips_company_employee"`);
		await queryRunner.query(`DROP TABLE "salary_slips"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_expense_claim_details_company_parent"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_expense_claim_details_company_project"`);
		await queryRunner.query(`DROP TABLE "expense_claim_details"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_expense_claims_company_employee"`);
		await queryRunner.query(`DROP TABLE "expense_claims"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_expense_claim_types_company_name"`);
		await queryRunner.query(`DROP TABLE "expense_claim_types"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_project_update_users_company_parent"`);
		await queryRunner.query(`DROP TABLE "project_update_users"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_project_updates_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_project_updates_company_project"`);
		await queryRunner.query(`DROP TABLE "project_updates"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_project_users_company_parent"`);
		await queryRunner.query(`DROP TABLE "project_users"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_project_template_tasks_company_parent"`);
		await queryRunner.query(`DROP TABLE "project_template_tasks"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_project_templates_company_name"`);
		await queryRunner.query(`DROP TABLE "project_templates"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_task_types_company_name"`);
		await queryRunner.query(`DROP TABLE "task_types"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_project_types_company_name"`);
		await queryRunner.query(`DROP TABLE "project_types"`);
	}
}

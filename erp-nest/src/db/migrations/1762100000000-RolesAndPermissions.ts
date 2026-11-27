import { MigrationInterface, QueryRunner } from "typeorm";

// Replaces users.role with roles, role permissions and user roles. Existing companies get a System Manager role
// with every grant, and their admins are moved into it. Other default roles are created for new companies only.
// The module lists are copied here on purpose: a migration must not change when the app's constants change.
const RESOURCES = [
	"core",
	"setup",
	"buying",
	"selling",
	"assets",
	"stock",
	"manufacturing",
	"projects",
	"accounts",
];
const ACTIONS = ["read", "create", "write", "submit", "cancel", "delete"];

export class RolesAndPermissions1762100000000 implements MigrationInterface {
	name = "RolesAndPermissions1762100000000";

	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`CREATE TABLE "roles" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"name" character varying NOT NULL,
			"isSystem" boolean NOT NULL DEFAULT false,
			"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_roles" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE INDEX "IDX_roles_companyId" ON "roles" ("companyId")`);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_roles_company_name" ON "roles" ("companyId", "name")`);

		await queryRunner.query(`CREATE TABLE "role_permissions" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"roleId" uuid NOT NULL,
			"resource" character varying NOT NULL,
			"action" character varying NOT NULL,
			CONSTRAINT "PK_role_permissions" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE INDEX "IDX_role_permissions_companyId" ON "role_permissions" ("companyId")`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_role_permissions_unique" ON "role_permissions" ("roleId", "resource", "action")`,
		);

		await queryRunner.query(`CREATE TABLE "user_roles" (
			"id" uuid NOT NULL DEFAULT gen_random_uuid(),
			"companyId" uuid NOT NULL,
			"userId" uuid NOT NULL,
			"roleId" uuid NOT NULL,
			CONSTRAINT "PK_user_roles" PRIMARY KEY ("id"))`);
		await queryRunner.query(
			`CREATE INDEX "IDX_user_roles_companyId_userId" ON "user_roles" ("companyId", "userId")`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_user_roles_unique" ON "user_roles" ("userId", "roleId")`,
		);

		await queryRunner.query(`INSERT INTO "roles" ("companyId", "name", "isSystem")
			SELECT "id", 'System Manager', true FROM "companies"`);
		await queryRunner.query(`INSERT INTO "role_permissions" ("companyId", "roleId", "resource", "action")
			SELECT r."companyId", r."id", res.resource, act.action
			FROM "roles" r
			CROSS JOIN (VALUES ${RESOURCES.map((r) => `('${r}')`).join(", ")}) AS res(resource)
			CROSS JOIN (VALUES ${ACTIONS.map((a) => `('${a}')`).join(", ")}) AS act(action)
			WHERE r."isSystem" = true`);
		await queryRunner.query(`INSERT INTO "user_roles" ("companyId", "userId", "roleId")
			SELECT u."companyId", u."id", r."id"
			FROM "users" u
			JOIN "roles" r ON r."companyId" = u."companyId" AND r."isSystem" = true
			WHERE u."role" = 'admin'`);

		await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "role"`);
		await queryRunner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "users" ADD COLUMN "role" character varying NOT NULL DEFAULT 'user'`,
		);
		await queryRunner.query(`UPDATE "users" SET "role" = 'admin' WHERE "id" IN (
			SELECT ur."userId" FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."roleId" WHERE r."isSystem" = true)`);
		await queryRunner.query(`DROP TABLE "user_roles"`);
		await queryRunner.query(`DROP TABLE "role_permissions"`);
		await queryRunner.query(`DROP TABLE "roles"`);
	}
}

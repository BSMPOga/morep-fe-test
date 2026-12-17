import { MigrationInterface, QueryRunner } from "typeorm";

// User permissions (docs/modules/user-permissions.md): the records of a master doctype each user may work with.

export class UserPermissions1764300000000 implements MigrationInterface {
	name = "UserPermissions1764300000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "user_permissions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "userId" uuid NOT NULL, "allow" character varying NOT NULL, "forValue" uuid NOT NULL, "applicableFor" character varying, "isDefault" boolean NOT NULL DEFAULT false, "hideDescendants" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_01f4295968ba33d73926684264f" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_user_permissions_company_user" ON "user_permissions" ("companyId", "userId") `,
		);
		await queryRunner.query(
			`ALTER TABLE "user_permissions" ADD CONSTRAINT "FK_f05ccc7935f14874d7f89ba030f" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "user_permissions" DROP CONSTRAINT "FK_f05ccc7935f14874d7f89ba030f"`,
		);
		await queryRunner.query(`DROP INDEX "public"."IDX_user_permissions_company_user"`);
		await queryRunner.query(`DROP TABLE "user_permissions"`);
	}
}

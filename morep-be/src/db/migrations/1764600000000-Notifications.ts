import { MigrationInterface, QueryRunner } from "typeorm";

export class Notifications1764600000000 implements MigrationInterface {
	name = "Notifications1764600000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "notifications" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "custom" jsonb NOT NULL DEFAULT '{}', "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "documentType" character varying NOT NULL, "event" character varying NOT NULL, "channel" character varying NOT NULL, "enabled" boolean NOT NULL DEFAULT true, "subject" text NOT NULL, "message" text, "dateField" character varying, "days" integer NOT NULL DEFAULT '0', "valueChanged" character varying, "conditionField" character varying, "conditionOperator" character varying, "conditionValue" character varying, "lastRunOn" date, CONSTRAINT "PK_6a72c3c0f683f6462415e653c3a" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_notifications_company_doctype" ON "notifications" ("companyId", "documentType") `,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_notifications_company_name" ON "notifications" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "notification_recipients" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "receiverByField" character varying, "receiverByRoleId" uuid, "email" character varying, CONSTRAINT "PK_bd5b25c456987261a38c762b223" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_notification_recipients_company_parent" ON "notification_recipients" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "notification_logs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "companyId" uuid NOT NULL, "forUserId" uuid NOT NULL, "fromUserId" uuid, "subject" text NOT NULL, "message" text, "documentType" character varying NOT NULL, "documentName" character varying NOT NULL, "documentId" uuid NOT NULL, "read" boolean NOT NULL DEFAULT false, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_19c524e644cdeaebfcffc284871" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_notification_logs_company_user_created" ON "notification_logs" ("companyId", "forUserId", "createdAt") `,
		);
		await queryRunner.query(
			`ALTER TABLE "notification_recipients" ADD CONSTRAINT "FK_f5e1f3f1ef96912453df78fb958" FOREIGN KEY ("parentId") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "notification_recipients" ADD CONSTRAINT "FK_e364700a6a6da9daca412ed3cc8" FOREIGN KEY ("receiverByRoleId") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "notification_logs" ADD CONSTRAINT "FK_8dbc85ac45c95ab31e36bd772d6" FOREIGN KEY ("forUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "notification_logs" DROP CONSTRAINT "FK_8dbc85ac45c95ab31e36bd772d6"`,
		);
		await queryRunner.query(
			`ALTER TABLE "notification_recipients" DROP CONSTRAINT "FK_e364700a6a6da9daca412ed3cc8"`,
		);
		await queryRunner.query(
			`ALTER TABLE "notification_recipients" DROP CONSTRAINT "FK_f5e1f3f1ef96912453df78fb958"`,
		);
		await queryRunner.query(`DROP INDEX "public"."IDX_notification_logs_company_user_created"`);
		await queryRunner.query(`DROP TABLE "notification_logs"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_notification_recipients_company_parent"`);
		await queryRunner.query(`DROP TABLE "notification_recipients"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_notifications_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_notifications_company_doctype"`);
		await queryRunner.query(`DROP TABLE "notifications"`);
	}
}

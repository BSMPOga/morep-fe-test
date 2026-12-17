import { MigrationInterface, QueryRunner } from "typeorm";

export class DocumentPayload1762200000000 implements MigrationInterface {
	name = "DocumentPayload1762200000000";

	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "documents" ADD COLUMN "payload" jsonb`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "documents" DROP COLUMN "payload"`);
	}
}

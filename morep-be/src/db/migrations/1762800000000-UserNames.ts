import { MigrationInterface, QueryRunner } from "typeorm";

// Users' first and last names. Required for new users; existing users have none until edited, and show their email.
export class UserNames1762800000000 implements MigrationInterface {
	name = "UserNames1762800000000";

	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "users" ADD "firstName" character varying`);
		await queryRunner.query(`ALTER TABLE "users" ADD "lastName" character varying`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "lastName"`);
		await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "firstName"`);
	}
}

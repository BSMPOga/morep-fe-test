import { DataSource, DataSourceOptions } from "typeorm";
import { env } from "./env";

const shared = {
	type: "postgres" as const,
	synchronize: false,
	entities: [__dirname + "/../modules/**/*.entity{.ts,.js}"],
	migrations: [__dirname + "/../db/migrations/*.{ts,js}"],
};

// Runtime connection, as the app role (no BYPASSRLS).
export const dataSourceOptions: DataSourceOptions = { ...shared, url: env.DATABASE_URL };

// Used by the TypeORM CLI for migrations, as the owner role.
export default new DataSource({ ...shared, url: env.MIGRATION_DATABASE_URL });

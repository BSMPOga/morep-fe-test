import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { types } from "pg";
import { DataSource, DataSourceOptions } from "typeorm";
import { env } from "./env";

// DATE columns from raw queries come back as "YYYY-MM-DD", like the entities' date columns, not as a JS Date at
// local midnight (which sorted by weekday name when turned into a string, and shifts a day in toISOString).
types.setTypeParser(types.builtins.DATE, (value) => value);

// One login for the app and the TypeORM CLI (migrations). env is read when this module loads, which is after the
// test setup has switched DB_NAME to the test database.
export const dataSourceOptions: DataSourceOptions = {
	type: "postgres",
	host: env.DB_HOST,
	port: env.DB_PORT,
	username: env.DB_USERNAME,
	password: env.DB_PASSWORD,
	database: env.DB_NAME,
	ssl: env.DB_SSL_CA ? { ca: readFileSync(resolve(__dirname, "../..", env.DB_SSL_CA), "utf8") } : false,
	synchronize: false,
	entities: [__dirname + "/../modules/**/*.entity{.ts,.js}"],
	migrations: [__dirname + "/../db/migrations/*.{ts,js}"],
};

export default new DataSource(dataSourceOptions);

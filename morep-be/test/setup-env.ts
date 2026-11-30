import { env } from "../src/config/env";

// Point the app at the test database (DB_NAME + "_test") before any test module loads its DataSource.
env.DB_NAME = `${env.DB_NAME}_test`;
env.MAIL_TRANSPORT = "memory";
env.DEPRECIATION_SCHEDULER = "false";
env.PROJECT_UPDATE_SCHEDULER = "false";

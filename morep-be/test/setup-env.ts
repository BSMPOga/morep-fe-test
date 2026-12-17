import { env } from "../src/config/env";

// Point the app at the test database (DB_NAME + "_test") before any test module loads its DataSource.
env.DB_NAME = `${env.DB_NAME}_test`;
// Test queues stay out of the dev worker's sight when both use the same Redis.
env.REDIS_PREFIX = `${env.REDIS_PREFIX}_test`;
env.MAIL_TRANSPORT = "memory";
env.DEPRECIATION_SCHEDULER = "false";
env.PROJECT_UPDATE_SCHEDULER = "false";

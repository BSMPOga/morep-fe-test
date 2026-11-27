import { env } from "../src/config/env";

// Point the app at the test database before any test module loads its DataSource.
env.DATABASE_URL = env.TEST_DATABASE_URL;
env.MIGRATION_DATABASE_URL = env.TEST_MIGRATION_DATABASE_URL;
env.MAIL_TRANSPORT = "memory";
env.DEPRECIATION_SCHEDULER = "false";
env.PROJECT_UPDATE_SCHEDULER = "false";

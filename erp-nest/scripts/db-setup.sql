-- Run once as the postgres superuser. Creates the app role (no BYPASSRLS) and the databases.
-- Passwords must match DATABASE_URL and TEST_DATABASE_URL in .env.
DO $$
BEGIN
	IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'erp_app') THEN
		CREATE ROLE erp_app LOGIN PASSWORD 'erp_app' NOBYPASSRLS;
	END IF;
END $$;

SELECT 'CREATE DATABASE erp OWNER macbook'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'erp') \gexec

SELECT 'CREATE DATABASE erp_test OWNER macbook'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'erp_test') \gexec

GRANT CONNECT ON DATABASE erp, erp_test TO erp_app;

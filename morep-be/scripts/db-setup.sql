-- Run once as the postgres superuser. Creates the local databases; the app connects with the DB_* login from .env.
SELECT 'CREATE DATABASE erp OWNER macbook'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'erp') \gexec

SELECT 'CREATE DATABASE erp_test OWNER macbook'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'erp_test') \gexec

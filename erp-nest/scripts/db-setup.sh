#!/usr/bin/env bash
# Creates the app role and databases, then runs migrations on erp and erp_test.
# Usage: scripts/db-setup.sh <postgres superuser>   (uses the current user if omitted)
set -euo pipefail
cd "$(dirname "$0")/.."
SUPERUSER="${1:-$(whoami)}"

psql -h localhost -U "$SUPERUSER" -d postgres -v ON_ERROR_STOP=1 -f scripts/db-setup.sql

pnpm build
MIGRATION_DATABASE_URL="postgres://$SUPERUSER@localhost:5432/erp" pnpm exec typeorm migration:run -d dist/config/typeorm.config.js
MIGRATION_DATABASE_URL="postgres://$SUPERUSER@localhost:5432/erp_test" pnpm exec typeorm migration:run -d dist/config/typeorm.config.js

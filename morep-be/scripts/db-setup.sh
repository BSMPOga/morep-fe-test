#!/usr/bin/env bash
# Creates the app role and databases, then runs migrations on erp and erp_test.
# Usage: scripts/db-setup.sh <postgres superuser>   (uses the current user if omitted)
set -euo pipefail
cd "$(dirname "$0")/.."
SUPERUSER="${1:-$(whoami)}"

psql -h localhost -U "$SUPERUSER" -d postgres -v ON_ERROR_STOP=1 -f scripts/db-setup.sql

pnpm build
DB_HOST=localhost DB_USERNAME="$SUPERUSER" DB_PASSWORD= DB_NAME=erp pnpm exec typeorm migration:run -d dist/config/typeorm.config.js
DB_HOST=localhost DB_USERNAME="$SUPERUSER" DB_PASSWORD= DB_NAME=erp_test pnpm exec typeorm migration:run -d dist/config/typeorm.config.js

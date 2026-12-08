#!/usr/bin/env bash
# Builds a throwaway database for the integration tests:
#   Supabase stub (roles/auth/storage) -> every migration in order -> seed.
# Usage: TEST_DATABASE_URL=postgres://postgres@localhost:54329/vettly_test bash scripts/test-db.sh
set -euo pipefail
: "${TEST_DATABASE_URL:?Set TEST_DATABASE_URL (a disposable Postgres 15+ database; it will be dropped)}"
DB_NAME="${TEST_DATABASE_URL##*/}"; DB_NAME="${DB_NAME%%\?*}"
ADMIN_URL="${TEST_DATABASE_URL%/*}/postgres"
cd "$(dirname "$0")/.."
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -qc "drop database if exists \"$DB_NAME\" with (force)" -c "create database \"$DB_NAME\""
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/supabase_stub.sql
for f in supabase/migrations/*.sql; do
  if ! psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$f" > /tmp/vettly_migrate.log 2>&1; then
    grep -v NOTICE /tmp/vettly_migrate.log; echo "Migration failed: $f"; exit 1
  fi
done
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/seed.sql
echo "Test database ready: $DB_NAME"

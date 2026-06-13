#!/usr/bin/env sh
set -e

if [ "${INITIALIZE_BUSINESS_DB:-true}" != "true" ]; then
  echo "Business database initialization disabled."
else
  : "${BUSINESS_DB_NAME:?BUSINESS_DB_NAME is required}"
  : "${BUSINESS_DB_USER:?BUSINESS_DB_USER is required}"
  : "${BUSINESS_DB_PASSWORD:?BUSINESS_DB_PASSWORD is required}"

  psql --username "${POSTGRES_USER}" --dbname "${POSTGRES_DB}" \
    --set=business_db="${BUSINESS_DB_NAME}" \
    --set=business_user="${BUSINESS_DB_USER}" \
    --set=business_password="${BUSINESS_DB_PASSWORD}" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'business_user', :'business_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'business_user') \gexec

SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', :'business_user', :'business_password') \gexec

SELECT format('CREATE DATABASE %I OWNER %I', :'business_db', :'business_user')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'business_db') \gexec
SQL

  for sql_file in /docker-entrypoint-initdb.d/business/*.sql; do
    psql --username "${POSTGRES_USER}" --dbname "${BUSINESS_DB_NAME}" \
      --set=business_user="${BUSINESS_DB_USER}" \
      --file="${sql_file}"
  done
fi

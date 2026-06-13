#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/common.sh
source "${SCRIPT_DIR}/common.sh"

timestamp="$(date -u +'%Y%m%dT%H%M%SZ')"
entity_container_dir="/files/backups/${DEPLOY_ENV}/${timestamp}"
entity_host_dir="${REPO_ROOT}/backups/${DEPLOY_ENV}/${timestamp}"
database_host_dir="${REPO_ROOT}/postgres/backup/${DEPLOY_ENV}/${timestamp}"

mkdir -p "${entity_host_dir}" "${database_host_dir}"
compose exec -T "${N8N_SERVICE}" mkdir -p \
  "${entity_container_dir}/workflows" \
  "${entity_container_dir}/credentials"

compose exec -T "${N8N_SERVICE}" n8n export:workflow \
  --backup \
  "--output=${entity_container_dir}/workflows"
compose exec -T "${N8N_SERVICE}" n8n export:credentials \
  --backup \
  "--output=${entity_container_dir}/credentials"

# Variables in the following commands expand inside the PostgreSQL container.
# shellcheck disable=SC2016
compose exec -T "${POSTGRES_SERVICE}" sh -c \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl' \
  > "${database_host_dir}/n8n.dump"

# shellcheck disable=SC2016
if compose exec -T "${POSTGRES_SERVICE}" sh -c \
  'test -n "${BUSINESS_DB_NAME:-}" && pg_dump -U "$POSTGRES_USER" -d "$BUSINESS_DB_NAME" --format=custom --no-owner --no-acl' \
  > "${database_host_dir}/business.dump"; then
  :
else
  rm -f "${database_host_dir}/business.dump"
  log "Business database backup skipped because it is not configured or initialized."
fi

log "Backup completed under backups/${DEPLOY_ENV}/${timestamp} and postgres/backup/${DEPLOY_ENV}/${timestamp}."

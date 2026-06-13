#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/common.sh
source "${SCRIPT_DIR}/common.sh"

timestamp="$(date -u +'%Y%m%dT%H%M%SZ')"
container_output="/files/backups/${DEPLOY_ENV}/${timestamp}/credentials"
host_output="${REPO_ROOT}/backups/${DEPLOY_ENV}/${timestamp}/credentials"

mkdir -p "${host_output}"
compose exec -T "${N8N_SERVICE}" mkdir -p "${container_output}"
compose exec -T "${N8N_SERVICE}" n8n export:credentials \
  --backup \
  "--output=${container_output}"

log "Encrypted credential backup written to ${host_output}."
log "The backup requires the matching N8N_ENCRYPTION_KEY for restore."

#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/common.sh
source "${SCRIPT_DIR}/common.sh"

# log "Validating repository manifests."
# "${SCRIPT_DIR}/validate-workflows.sh"

# log "Validating ${DEPLOY_ENV} runtime configuration."
# compose run --rm --no-deps --entrypoint node "${N8N_SERVICE}" \
#   /files/scripts/config-tool.js preflight "--environment=${DEPLOY_ENV}"

log "Starting ${DEPLOY_ENV} services."
compose up -d --remove-orphans

log "Waiting for PostgreSQL, n8n, and external task runners."
wait_for_health "${POSTGRES_SERVICE}" 180
wait_for_health "${N8N_SERVICE}" 240
wait_for_health "${TASK_RUNNERS_SERVICE}" 120

log "Importing credentials."
"${SCRIPT_DIR}/import-credentials.sh"

log "Reconciling n8n Data Tables."
"${SCRIPT_DIR}/create-data-tables.sh"

log "Reconciling workflows and publish states."
"${SCRIPT_DIR}/import-workflows.sh"

# log "Running read-only deployment verification."
# "${SCRIPT_DIR}/verify.sh"

log "Bootstrap complete for ${DEPLOY_ENV}."

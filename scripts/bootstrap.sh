#!/usr/bin/env bash
set -Eeuo pipefail

WORKFLOW_ID="${WORKFLOW_ID:-daily-email-demo}"
WORKFLOW_NAME="${WORKFLOW_NAME:-Daily Email Demo}"
N8N_SERVICE="${N8N_SERVICE:-n8n}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

docker_compose() {
  if docker compose version >/dev/null 2>&1; then
    docker compose "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    docker-compose "$@"
  else
    echo "Docker Compose is required." >&2
    return 127
  fi
}

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

info() {
  printf '[bootstrap] %s\n' "$*"
}

container_id() {
  docker_compose ps -q "$1"
}

container_state() {
  local id
  id="$(container_id "$1")"
  [[ -n "${id}" ]] || return 1
  docker inspect -f '{{.State.Status}}' "${id}"
}

container_health() {
  local id
  id="$(container_id "$1")"
  [[ -n "${id}" ]] || return 1
  docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${id}"
}

wait_for_healthy() {
  local service="$1"
  local timeout_seconds="${2:-120}"
  local elapsed=0
  local status=""

  while (( elapsed < timeout_seconds )); do
    status="$(container_health "${service}" 2>/dev/null || true)"
    if [[ "${status}" == "healthy" ]]; then
      return 0
    fi
    sleep 2
    elapsed=$((elapsed + 2))
  done

  fail "Service ${service} did not become healthy. Last status: ${status:-missing}"
}

validate_workflow() {
  local export_path="/tmp/${WORKFLOW_ID}.verify.json"

  docker_compose exec -T "${N8N_SERVICE}" n8n export:workflow \
    --id="${WORKFLOW_ID}" \
    --output="${export_path}" >/dev/null

  docker_compose exec -T \
    -e WORKFLOW_ID="${WORKFLOW_ID}" \
    -e WORKFLOW_NAME="${WORKFLOW_NAME}" \
    "${N8N_SERVICE}" node - "${export_path}" <<'NODE'
const fs = require('fs');

const filePath = process.argv[2];
const workflowId = process.env.WORKFLOW_ID;
const workflowName = process.env.WORKFLOW_NAME;
const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
const workflows = Array.isArray(raw) ? raw : [raw];
const workflow = workflows.find((item) => item.id === workflowId || item.name === workflowName);

if (!workflow) {
  throw new Error(`Workflow ${workflowName} was not found after import.`);
}

if (workflow.name !== workflowName) {
  throw new Error(`Expected workflow name ${workflowName}, got ${workflow.name}.`);
}

if (workflow.active !== true) {
  throw new Error(`Workflow ${workflowName} exists but is not active.`);
}
NODE
}

info "Checking container state."
[[ -n "$(container_id "${N8N_SERVICE}")" ]] || fail "Service ${N8N_SERVICE} is not created. Run: docker compose up -d"
[[ -n "$(container_id "${POSTGRES_SERVICE}")" ]] || fail "Service ${POSTGRES_SERVICE} is not created. Run: docker compose up -d"
[[ "$(container_state "${N8N_SERVICE}")" == "running" ]] || fail "Service ${N8N_SERVICE} is not running."

info "Waiting for healthy services."
wait_for_healthy "${POSTGRES_SERVICE}" 120
wait_for_healthy "${N8N_SERVICE}" 180

info "Importing workflows."
"${SCRIPT_DIR}/import-workflows.sh"

info "Validating imported workflow."
validate_workflow

cat <<SUMMARY

Deployment summary
  Workflow: ${WORKFLOW_NAME}
  Workflow ID: ${WORKFLOW_ID}
  Status: imported and active
  n8n URL: ${N8N_PROTOCOL:-http}://${N8N_HOST:-localhost}:${N8N_PORT:-5678}
  Log file: ./logs/email-log.json

SUMMARY

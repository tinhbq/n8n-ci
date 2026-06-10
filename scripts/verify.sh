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

container_id() {
  docker_compose ps -q "$1"
}

container_health() {
  local id
  id="$(container_id "$1")"
  [[ -n "${id}" ]] || return 1
  docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${id}"
}

check_healthy() {
  local service="$1"
  local status
  status="$(container_health "${service}" 2>/dev/null || true)"
  [[ "${status}" == "healthy" ]]
}

check_workflow() {
  local export_path="/tmp/${WORKFLOW_ID}.verify.json"

  docker_compose exec -T "${N8N_SERVICE}" n8n export:workflow \
    --id="${WORKFLOW_ID}" \
    --output="${export_path}" >/dev/null 2>&1

  docker_compose exec -T \
    -e WORKFLOW_ID="${WORKFLOW_ID}" \
    -e WORKFLOW_NAME="${WORKFLOW_NAME}" \
    "${N8N_SERVICE}" node - "${export_path}" <<'NODE' >/dev/null 2>&1
const fs = require('fs');

const filePath = process.argv[2];
const workflowId = process.env.WORKFLOW_ID;
const workflowName = process.env.WORKFLOW_NAME;
const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
const workflows = Array.isArray(raw) ? raw : [raw];
const workflow = workflows.find((item) => item.id === workflowId || item.name === workflowName);

if (!workflow) {
  throw new Error('workflow missing');
}

if (workflow.active !== true) {
  throw new Error('workflow inactive');
}
NODE
}

errors=()

if ! check_healthy "${N8N_SERVICE}"; then
  errors+=("${N8N_SERVICE} is not healthy")
fi

if ! check_healthy "${POSTGRES_SERVICE}"; then
  errors+=("${POSTGRES_SERVICE} is not healthy")
fi

if ! check_workflow; then
  errors+=("${WORKFLOW_NAME} is missing or inactive")
fi

if (( ${#errors[@]} > 0 )); then
  echo "FAIL"
  printf '%s\n' "${errors[@]}" >&2
  exit 1
fi

echo "PASS"

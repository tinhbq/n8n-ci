#!/usr/bin/env bash
set -Eeuo pipefail

WORKFLOW_ID="${WORKFLOW_ID:-daily-email-demo}"
WORKFLOW_NAME="${WORKFLOW_NAME:-Daily Email Demo}"
N8N_SERVICE="${N8N_SERVICE:-n8n}"
RESTART_N8N_AFTER_IMPORT="${RESTART_N8N_AFTER_IMPORT:-true}"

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

container_id() {
  docker_compose ps -q "$1"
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

[[ -f "workflows/daily-email.workflow.json" ]] || fail "Missing workflows/daily-email.workflow.json"
[[ -n "$(container_id "${N8N_SERVICE}")" ]] || fail "Service ${N8N_SERVICE} is not created. Run: docker compose up -d"

docker_compose exec -T "${N8N_SERVICE}" n8n import:workflow \
  --input=/files/workflows/daily-email.workflow.json

docker_compose exec -T "${N8N_SERVICE}" n8n update:workflow \
  --id="${WORKFLOW_ID}" \
  --active=true

if [[ "${RESTART_N8N_AFTER_IMPORT}" == "true" ]]; then
  docker_compose restart "${N8N_SERVICE}" >/dev/null
  wait_for_healthy "${N8N_SERVICE}" 180
fi

printf 'Imported workflow: %s (%s)\n' "${WORKFLOW_NAME}" "${WORKFLOW_ID}"

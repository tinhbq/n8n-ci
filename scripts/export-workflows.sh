#!/usr/bin/env bash
set -Eeuo pipefail

WORKFLOW_ID="${WORKFLOW_ID:-daily-email-demo}"
N8N_SERVICE="${N8N_SERVICE:-n8n}"
OUTPUT_PATH="${OUTPUT_PATH:-/files/workflows/daily-email.workflow.json}"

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

[[ -n "$(docker_compose ps -q "${N8N_SERVICE}")" ]] || fail "Service ${N8N_SERVICE} is not created. Run: docker compose up -d"

docker_compose exec -T "${N8N_SERVICE}" n8n export:workflow \
  --id="${WORKFLOW_ID}" \
  --output="${OUTPUT_PATH}" \
  --pretty

printf 'Exported workflow %s to workflows/daily-email.workflow.json\n' "${WORKFLOW_ID}"

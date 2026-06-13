#!/usr/bin/env bash
set -Eeuo pipefail

# Keep Git Bash/MSYS from rewriting Linux container paths.
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"

N8N_SERVICE="${N8N_SERVICE:-n8n}"
DATA_TABLE_MANIFEST="${DATA_TABLE_MANIFEST:-config/n8n/data-tables.json}"
CONTAINER_HELPER_PATH="${CONTAINER_HELPER_PATH:-/tmp/n8n-apply-n8n-data-tables.js}"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"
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

container_id="$(docker_compose ps -q "${N8N_SERVICE}")"
[[ -n "${container_id}" ]] || fail "Service ${N8N_SERVICE} is not created. Run: docker compose up -d"
[[ -f "${DATA_TABLE_MANIFEST}" ]] || fail "Missing ${DATA_TABLE_MANIFEST}"
[[ -f "${SCRIPT_DIR}/apply-n8n-data-tables.js" ]] || fail "Missing scripts/n8n/apply-n8n-data-tables.js"

manifest_b64="$(base64 < "${DATA_TABLE_MANIFEST}" | tr -d '\r\n')"
helper_host_path="${SCRIPT_DIR}/apply-n8n-data-tables.js"
if command -v cygpath >/dev/null 2>&1; then
  helper_host_path="$(cygpath -w "${helper_host_path}")"
fi

cleanup() {
  docker_compose exec -T -u root "${N8N_SERVICE}" rm -f "${CONTAINER_HELPER_PATH}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker cp "${helper_host_path}" "${container_id}:${CONTAINER_HELPER_PATH}"

exec_args=(-T -e "DATA_TABLE_MANIFEST_B64=${manifest_b64}")
if [[ -n "${N8N_IMPORT_PROJECT_ID:-}" ]]; then
  exec_args+=(-e "N8N_IMPORT_PROJECT_ID=${N8N_IMPORT_PROJECT_ID}")
fi

docker_compose exec "${exec_args[@]}" "${N8N_SERVICE}" node "${CONTAINER_HELPER_PATH}"

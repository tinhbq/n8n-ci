#!/usr/bin/env bash
set -Eeuo pipefail

# Keep Git Bash/MSYS from rewriting Linux container paths such as
# /files/workflows into C:/Program Files/Git/files/workflows.
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"

N8N_SERVICE="${N8N_SERVICE:-n8n}"
RESTART_N8N_AFTER_IMPORT="${RESTART_N8N_AFTER_IMPORT:-true}"
WORKFLOW_MANIFEST="${WORKFLOW_MANIFEST:-workflows/workflows.manifest.json}"
CONTAINER_WORKFLOW_DIR="${CONTAINER_WORKFLOW_DIR:-/files/workflows}"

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

read_manifest() {
  local manifest_b64
  manifest_b64="$(base64 < "${WORKFLOW_MANIFEST}" | tr -d '\r\n')"

  docker_compose exec -T \
    -e MANIFEST_B64="${manifest_b64}" \
    "${N8N_SERVICE}" node - <<'NODE'
const manifest = JSON.parse(Buffer.from(process.env.MANIFEST_B64, 'base64').toString('utf8'));

if (!Array.isArray(manifest.workflows) || manifest.workflows.length === 0) {
  throw new Error('workflows.manifest.json must contain a non-empty workflows array.');
}

for (const workflow of manifest.workflows) {
  for (const field of ['id', 'name', 'file']) {
    if (!workflow[field]) {
      throw new Error(`Workflow manifest entry is missing ${field}.`);
    }
  }

  const active = workflow.active === false ? 'false' : 'true';
  console.log([workflow.id, workflow.name, workflow.file, active].join('\t'));
}
NODE
}

[[ -f "${WORKFLOW_MANIFEST}" ]] || fail "Missing ${WORKFLOW_MANIFEST}"
[[ -n "$(container_id "${N8N_SERVICE}")" ]] || fail "Service ${N8N_SERVICE} is not created. Run: docker compose up -d"

manifest_rows="$(read_manifest)"
mapfile -t manifest_lines <<< "${manifest_rows}"

printf 'Workflow manifest entries:\n'
for manifest_line in "${manifest_lines[@]}"; do
  [[ -n "${manifest_line}" ]] || continue
  IFS=$'\t' read -r workflow_id workflow_name workflow_file workflow_active <<< "${manifest_line}"
  [[ -n "${workflow_id}" ]] || continue
  printf '  - %s (%s) from workflows/%s active=%s\n' "${workflow_name}" "${workflow_id}" "${workflow_file}" "${workflow_active}"
done

for manifest_line in "${manifest_lines[@]}"; do
  [[ -n "${manifest_line}" ]] || continue
  IFS=$'\t' read -r workflow_id workflow_name workflow_file workflow_active <<< "${manifest_line}"
  [[ -n "${workflow_id}" ]] || continue
  [[ -f "workflows/${workflow_file}" ]] || fail "Missing workflows/${workflow_file}"
  docker_compose exec -T "${N8N_SERVICE}" test -f "${CONTAINER_WORKFLOW_DIR}/${workflow_file}" ||
    fail "Container ${N8N_SERVICE} cannot see ${CONTAINER_WORKFLOW_DIR}/${workflow_file}. Recreate the n8n container and check the ./workflows bind mount."

  docker_compose exec -T "${N8N_SERVICE}" n8n import:workflow \
    --input="${CONTAINER_WORKFLOW_DIR}/${workflow_file}"

  if [[ "${workflow_active}" == "true" ]]; then
    docker_compose exec -T "${N8N_SERVICE}" n8n publish:workflow \
      --id="${workflow_id}"
  else
    docker_compose exec -T "${N8N_SERVICE}" n8n unpublish:workflow \
      --id="${workflow_id}"
  fi

  printf 'Imported workflow: %s (%s, active=%s)\n' "${workflow_name}" "${workflow_id}" "${workflow_active}"
done

if [[ "${RESTART_N8N_AFTER_IMPORT}" == "true" ]]; then
  docker_compose restart "${N8N_SERVICE}" >/dev/null
  wait_for_healthy "${N8N_SERVICE}" 180
fi

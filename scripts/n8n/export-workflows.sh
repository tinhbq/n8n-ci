#!/usr/bin/env bash
set -Eeuo pipefail

# Keep Git Bash/MSYS from rewriting Linux container paths such as
# /files/workflows into C:/Program Files/Git/files/workflows.
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"

N8N_SERVICE="${N8N_SERVICE:-n8n}"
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

  console.log([workflow.id, workflow.name, workflow.file].join('\t'));
}
NODE
}

[[ -f "${WORKFLOW_MANIFEST}" ]] || fail "Missing ${WORKFLOW_MANIFEST}"
[[ -n "$(container_id "${N8N_SERVICE}")" ]] || fail "Service ${N8N_SERVICE} is not created. Run: docker compose up -d"

manifest_rows="$(read_manifest)"
mapfile -t manifest_lines <<< "${manifest_rows}"

for manifest_line in "${manifest_lines[@]}"; do
  [[ -n "${manifest_line}" ]] || continue
  IFS=$'\t' read -r workflow_id workflow_name workflow_file <<< "${manifest_line}"
  [[ -n "${workflow_id}" ]] || continue

  docker_compose exec -T "${N8N_SERVICE}" n8n export:workflow \
    --id="${workflow_id}" \
    --output="${CONTAINER_WORKFLOW_DIR}/${workflow_file}" \
    --pretty

  printf 'Exported workflow: %s (%s) to workflows/%s\n' "${workflow_name}" "${workflow_id}" "${workflow_file}"
done

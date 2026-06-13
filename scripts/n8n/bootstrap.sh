#!/usr/bin/env bash
set -Eeuo pipefail

# Keep Git Bash/MSYS from rewriting Linux container paths such as
# /files/workflows into C:/Program Files/Git/files/workflows.
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"

WORKFLOW_ID="${WORKFLOW_ID:-daily-email-demo}"
WORKFLOW_NAME="${WORKFLOW_NAME:-Daily Email Demo}"
WORKFLOW_MANIFEST="${WORKFLOW_MANIFEST:-workflows/workflows.manifest.json}"
CONTAINER_WORKFLOW_DIR="${CONTAINER_WORKFLOW_DIR:-/files/workflows}"
IMPORT_CREDENTIALS="${IMPORT_CREDENTIALS:-true}"
IMPORT_SMTP_CREDENTIAL="${IMPORT_SMTP_CREDENTIAL:-true}"
SMTP_CREDENTIAL_NAME="${SMTP_CREDENTIAL_NAME:-smtp-hr-bot}"
IMPORT_HEADER_AUTH_CREDENTIAL="${IMPORT_HEADER_AUTH_CREDENTIAL:-true}"
HEADER_AUTH_CREDENTIAL_NAME="${HEADER_AUTH_CREDENTIAL_NAME:-header-auth-demo}"
N8N_SERVICE="${N8N_SERVICE:-n8n}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"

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
  local workflow_id="$1"
  local workflow_name="$2"
  local workflow_active="$3"
  local export_path="/tmp/${workflow_id}.verify.json"

  docker_compose exec -T "${N8N_SERVICE}" n8n export:workflow \
    --id="${workflow_id}" \
    --output="${export_path}" >/dev/null

  docker_compose exec -T \
    -e WORKFLOW_ID="${workflow_id}" \
    -e WORKFLOW_NAME="${workflow_name}" \
    -e WORKFLOW_ACTIVE="${workflow_active}" \
    "${N8N_SERVICE}" node - "${export_path}" <<'NODE'
const fs = require("fs");

const filePath = process.argv[2];
const workflowId = process.env.WORKFLOW_ID;
const workflowName = process.env.WORKFLOW_NAME;
const workflowActive = process.env.WORKFLOW_ACTIVE === 'true';
const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
const workflows = Array.isArray(raw) ? raw : [raw];
const workflow = workflows.find((item) => item.id === workflowId || item.name === workflowName);

if (!workflow) {
  throw new Error(`Workflow ${workflowName} was not found after import.`);
}

if (workflow.name !== workflowName) {
  throw new Error(`Expected workflow name ${workflowName}, got ${workflow.name}.`);
}

if (workflow.active !== workflowActive) {
  throw new Error(`Workflow ${workflowName} active=${workflow.active}, expected active=${workflowActive}.`);
}
NODE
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
  const active = workflow.active === false ? 'false' : 'true';
  console.log([workflow.id, workflow.name, active].join('\t'));
}
NODE
}

validate_workflows() {
  local manifest_rows
  local manifest_lines
  manifest_rows="$(read_manifest)"
  mapfile -t manifest_lines <<< "${manifest_rows}"

  for manifest_line in "${manifest_lines[@]}"; do
    [[ -n "${manifest_line}" ]] || continue
    IFS=$'\t' read -r workflow_id workflow_name workflow_active <<< "${manifest_line}"
    [[ -n "${workflow_id}" ]] || continue
    validate_workflow "${workflow_id}" "${workflow_name}" "${workflow_active}"
  done
}

info "Checking container state."
[[ -n "$(container_id "${N8N_SERVICE}")" ]] || fail "Service ${N8N_SERVICE} is not created. Run: docker compose up -d"
[[ -n "$(container_id "${POSTGRES_SERVICE}")" ]] || fail "Service ${POSTGRES_SERVICE} is not created. Run: docker compose up -d"
[[ "$(container_state "${N8N_SERVICE}")" == "running" ]] || fail "Service ${N8N_SERVICE} is not running."

info "Waiting for healthy services."
wait_for_healthy "${POSTGRES_SERVICE}" 120
wait_for_healthy "${N8N_SERVICE}" 180

info "Applying n8n Data Table manifest."
"${SCRIPT_DIR}/create-data-tables.sh"

if [[ "${IMPORT_CREDENTIALS}" == "true" ]]; then
  info "Importing credentials."
  "${SCRIPT_DIR}/import-credentials.sh"
else
  info "Skipping credential import because IMPORT_CREDENTIALS is not true."
fi

info "Importing workflows."
"${SCRIPT_DIR}/import-workflows.sh"

info "Validating imported workflows."
validate_workflows

cat <<SUMMARY

Deployment summary
  Workflow manifest: ${WORKFLOW_MANIFEST}
  SMTP Credential: ${SMTP_CREDENTIAL_NAME} (IMPORT_SMTP_CREDENTIAL=${IMPORT_SMTP_CREDENTIAL})
  Header Auth Credential: ${HEADER_AUTH_CREDENTIAL_NAME} (IMPORT_HEADER_AUTH_CREDENTIAL=${IMPORT_HEADER_AUTH_CREDENTIAL})
  Data Table manifest: ${DATA_TABLE_MANIFEST:-config/n8n/data-tables.json}
  Status: workflows imported and validated
  n8n URL: ${N8N_PROTOCOL:-http}://${N8N_HOST:-localhost}:${N8N_PORT:-5678}

SUMMARY

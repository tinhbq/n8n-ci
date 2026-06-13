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
VERIFY_CREDENTIALS="${VERIFY_CREDENTIALS:-true}"
VERIFY_SMTP_CREDENTIAL="${VERIFY_SMTP_CREDENTIAL:-true}"
SMTP_CREDENTIAL_ID="${SMTP_CREDENTIAL_ID:-smtp-hr-bot}"
SMTP_CREDENTIAL_NAME="${SMTP_CREDENTIAL_NAME:-smtp-hr-bot}"
VERIFY_HEADER_AUTH_CREDENTIAL="${VERIFY_HEADER_AUTH_CREDENTIAL:-true}"
HEADER_AUTH_CREDENTIAL_ID="${HEADER_AUTH_CREDENTIAL_ID:-header-auth-demo}"
HEADER_AUTH_CREDENTIAL_NAME="${HEADER_AUTH_CREDENTIAL_NAME:-header-auth-demo}"
DATA_TABLE_MANIFEST="${DATA_TABLE_MANIFEST:-config/n8n/data-tables.json}"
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
  local workflow_id="$1"
  local workflow_name="$2"
  local workflow_active="$3"
  local export_path="/tmp/${workflow_id}.verify.json"

  docker_compose exec -T "${N8N_SERVICE}" n8n export:workflow \
    --id="${workflow_id}" \
    --output="${export_path}" >/dev/null 2>&1

  docker_compose exec -T \
    -e WORKFLOW_ID="${workflow_id}" \
    -e WORKFLOW_NAME="${workflow_name}" \
    -e WORKFLOW_ACTIVE="${workflow_active}" \
    "${N8N_SERVICE}" node - "${export_path}" <<'NODE' >/dev/null 2>&1
const fs = require("fs");

const filePath = process.argv[2];
const workflowId = process.env.WORKFLOW_ID;
const workflowName = process.env.WORKFLOW_NAME;
const workflowActive = process.env.WORKFLOW_ACTIVE === 'true';
const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
const workflows = Array.isArray(raw) ? raw : [raw];
const workflow = workflows.find((item) => item.id === workflowId || item.name === workflowName);

if (!workflow) {
  throw new Error('workflow missing');
}

if (workflow.active !== workflowActive) {
  throw new Error('workflow inactive');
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

check_credential() {
  local credential_id="$1"
  local credential_name="$2"
  local credential_type="$3"
  local export_path="/tmp/${credential_id}.credential.verify.json"

  docker_compose exec -T "${N8N_SERVICE}" n8n export:credentials \
    --id="${credential_id}" \
    --output="${export_path}" >/dev/null 2>&1

  docker_compose exec -T \
    -e EXPECTED_CREDENTIAL_ID="${credential_id}" \
    -e EXPECTED_CREDENTIAL_NAME="${credential_name}" \
    -e EXPECTED_CREDENTIAL_TYPE="${credential_type}" \
    "${N8N_SERVICE}" node - "${export_path}" <<'NODE' >/dev/null 2>&1
const fs = require('fs');

const filePath = process.argv[2];
const credentialId = process.env.EXPECTED_CREDENTIAL_ID;
const credentialName = process.env.EXPECTED_CREDENTIAL_NAME;
const credentialType = process.env.EXPECTED_CREDENTIAL_TYPE;
const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
const credentials = Array.isArray(raw) ? raw : [raw];
const credential = credentials.find((item) => item.id === credentialId || item.name === credentialName);

if (!credential) {
  throw new Error('credential missing');
}

if (credential.name !== credentialName) {
  throw new Error('credential name mismatch');
}

if (credential.type !== credentialType) {
  throw new Error('credential type mismatch');
}
NODE
}

check_data_table() {
  DATA_TABLE_MANIFEST="${DATA_TABLE_MANIFEST}" \
    "${SCRIPT_DIR}/create-data-tables.sh" >/dev/null 2>&1
}

errors=()

if ! check_healthy "${N8N_SERVICE}"; then
  errors+=("${N8N_SERVICE} is not healthy")
fi

if ! check_healthy "${POSTGRES_SERVICE}"; then
  errors+=("${POSTGRES_SERVICE} is not healthy")
fi

manifest_rows="$(read_manifest)"
manifest_count="$(printf '%s\n' "${manifest_rows}" | grep -c . || true)"
mapfile -t manifest_lines <<< "${manifest_rows}"

for manifest_line in "${manifest_lines[@]}"; do
  [[ -n "${manifest_line}" ]] || continue
  IFS=$'\t' read -r workflow_id workflow_name workflow_active <<< "${manifest_line}"
  [[ -n "${workflow_id}" ]] || continue
  if ! check_workflow "${workflow_id}" "${workflow_name}" "${workflow_active}"; then
    errors+=("${workflow_name} is missing or active state is invalid")
  fi
done

if [[ "${VERIFY_CREDENTIALS}" == "true" && "${VERIFY_SMTP_CREDENTIAL}" == "true" ]] && ! check_credential "${SMTP_CREDENTIAL_ID}" "${SMTP_CREDENTIAL_NAME}" "smtp"; then
  errors+=("${SMTP_CREDENTIAL_NAME} credential is missing or invalid")
fi

if [[ "${VERIFY_CREDENTIALS}" == "true" && "${VERIFY_HEADER_AUTH_CREDENTIAL}" == "true" ]] && ! check_credential "${HEADER_AUTH_CREDENTIAL_ID}" "${HEADER_AUTH_CREDENTIAL_NAME}" "httpHeaderAuth"; then
  errors+=("${HEADER_AUTH_CREDENTIAL_NAME} credential is missing or invalid")
fi

if ! check_data_table; then
  errors+=("n8n Data Table manifest could not be applied")
fi

if (( ${#errors[@]} > 0 )); then
  echo "FAIL"
  printf 'Expected workflows from manifest: %s\n' "${manifest_count}" >&2
  printf '%s\n' "${errors[@]}" >&2
  exit 1
fi

echo "PASS"

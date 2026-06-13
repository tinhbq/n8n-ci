#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/common.sh
source "${SCRIPT_DIR}/common.sh"

errors=()
actual_workflow="/tmp/n8n-cicd.workflow.verify.json"
actual_credential="/tmp/n8n-cicd.credential.verify.json"

cleanup() {
  compose exec -T "${N8N_SERVICE}" rm -f "${actual_workflow}" "${actual_credential}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

[[ "$(service_health "${POSTGRES_SERVICE}" 2>/dev/null || true)" == "healthy" ]] ||
  errors+=("PostgreSQL is not healthy")
[[ "$(service_health "${N8N_SERVICE}" 2>/dev/null || true)" == "healthy" ]] ||
  errors+=("n8n is not healthy")
runner_state="$(service_health "${TASK_RUNNERS_SERVICE}" 2>/dev/null || true)"
[[ "${runner_state}" == "healthy" || "${runner_state}" == "running" ]] ||
  errors+=("External task runners are not running")

workflow_rows="$(
  compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js workflow-rows \
    "--environment=${DEPLOY_ENV}"
)"
mapfile -t workflow_lines <<< "${workflow_rows}"
for line in "${workflow_lines[@]}"; do
  [[ -n "${line}" ]] || continue
  IFS=$'\t' read -r workflow_id workflow_name workflow_file _ _ <<< "${line}"
  compose exec -T "${N8N_SERVICE}" rm -f "${actual_workflow}" >/dev/null 2>&1 || true
  if ! compose exec -T "${N8N_SERVICE}" n8n export:workflow \
    "--id=${workflow_id}" \
    "--output=${actual_workflow}" >/dev/null 2>&1 ||
    ! compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js verify-workflow \
      "--environment=${DEPLOY_ENV}" \
      "--file=${workflow_file}" \
      "--input=${actual_workflow}" >/dev/null 2>&1; then
    errors+=("Workflow ${workflow_name} is missing or invalid")
  fi
done

credential_rows="$(
  compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js credential-rows \
    "--environment=${DEPLOY_ENV}"
)"
mapfile -t credential_lines <<< "${credential_rows}"
for line in "${credential_lines[@]}"; do
  [[ -n "${line}" ]] || continue
  IFS=$'\t' read -r credential_key credential_type id_env name_env <<< "${line}"
  compose exec -T "${N8N_SERVICE}" rm -f "${actual_credential}" >/dev/null 2>&1 || true
  # CREDENTIAL_ID_ENV expands inside the n8n container.
  # shellcheck disable=SC2016
  if ! compose exec -T \
    -e "CREDENTIAL_ID_ENV=${id_env}" \
    "${N8N_SERVICE}" sh -c '
      credential_id="$(printenv "${CREDENTIAL_ID_ENV}")"
      test -n "${credential_id}" &&
        n8n export:credentials --id="${credential_id}" --output="$1"
    ' sh "${actual_credential}" >/dev/null 2>&1 ||
    ! compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js verify-credential \
      "--input=${actual_credential}" \
      "--type=${credential_type}" \
      "--id-env=${id_env}" \
      "--name-env=${name_env}" >/dev/null 2>&1; then
    errors+=("Credential ${credential_key} is missing or invalid")
  fi
done

if ! DATA_TABLE_MODE=verify "${SCRIPT_DIR}/create-data-tables.sh" >/dev/null 2>&1; then
  errors+=("Data Table schema verification failed")
fi

if (( ${#errors[@]} > 0 )); then
  printf 'FAIL\n' >&2
  printf ' - %s\n' "${errors[@]}" >&2
  exit 1
fi

printf 'PASS\n'

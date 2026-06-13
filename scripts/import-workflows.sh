#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/common.sh
source "${SCRIPT_DIR}/common.sh"

container_workflow_dir="/files/n8n-workflows"
desired_file="/tmp/n8n-cicd.workflow.desired.json"
actual_file="/tmp/n8n-cicd.workflow.actual.json"
runtime_changed=false

cleanup() {
  compose exec -T "${N8N_SERVICE}" rm -f "${desired_file}" "${actual_file}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

ownership_args
manifest_rows="$(
  compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js workflow-rows \
    "--environment=${DEPLOY_ENV}"
)"
mapfile -t manifest_lines <<< "${manifest_rows}"

for line in "${manifest_lines[@]}"; do
  [[ -n "${line}" ]] || continue
  IFS=$'\t' read -r workflow_id workflow_name workflow_file workflow_active import_policy <<< "${line}"
  compose exec -T "${N8N_SERVICE}" rm -f "${desired_file}" "${actual_file}" >/dev/null 2>&1 || true

  compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js render-workflow \
    "--environment=${DEPLOY_ENV}" \
    "--file=${workflow_file}" \
    "--input=${container_workflow_dir}/${workflow_file}" \
    "--output=${desired_file}"

  workflow_exists=false
  workflow_changed=true
  workflow_imported=false
  current_active=""
  if compose exec -T "${N8N_SERVICE}" n8n export:workflow \
    "--id=${workflow_id}" \
    "--output=${actual_file}" >/dev/null 2>&1; then
    workflow_exists=true
    current_active="$(
      compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js workflow-active \
        "--actual=${actual_file}"
    )"
    if [[ "${import_policy}" == "skip" ]]; then
      workflow_changed=false
    else
      if compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js compare-workflow \
        "--desired=${desired_file}" \
        "--actual=${actual_file}"; then
        workflow_changed=false
      else
        compare_status=$?
        [[ "${compare_status}" -eq 1 ]] ||
          fail "Unable to compare workflow ${workflow_name}."
      fi
    fi
  fi

  if [[ "${workflow_changed}" == "true" ]]; then
    compose exec -T "${N8N_SERVICE}" n8n import:workflow \
      "--input=${desired_file}" \
      "${OWNERSHIP_ARGS[@]}"
    workflow_imported=true
    runtime_changed=true
    if [[ "${workflow_exists}" == "true" ]]; then
      log "Updated workflow: ${workflow_name}."
    else
      log "Created missing workflow: ${workflow_name}."
    fi
  elif [[ "${import_policy}" == "skip" ]]; then
    log "Skipped existing workflow by ${DEPLOY_ENV} policy: ${workflow_name}."
  else
    log "Skipped unchanged workflow: ${workflow_name}."
  fi

  if [[ "${workflow_imported}" == "true" || "${current_active}" != "${workflow_active}" ]]; then
    if [[ "${workflow_active}" == "true" ]]; then
      compose exec -T "${N8N_SERVICE}" n8n publish:workflow "--id=${workflow_id}"
    else
      compose exec -T "${N8N_SERVICE}" n8n unpublish:workflow "--id=${workflow_id}"
    fi
    runtime_changed=true
  fi
done

if [[ "${runtime_changed}" == "true" ]]; then
  log "Restarting n8n so imported publish states and triggers take effect."
  compose restart "${N8N_SERVICE}" >/dev/null
  wait_for_health "${N8N_SERVICE}" 240
else
  log "Workflow state is unchanged; n8n restart skipped."
fi

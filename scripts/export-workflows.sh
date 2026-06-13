#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/common.sh
source "${SCRIPT_DIR}/common.sh"

actual_file="/tmp/n8n-cicd.workflow.export.json"
sanitized_file="/tmp/n8n-cicd.workflow.sanitized.json"
container_id="$(service_id "${N8N_SERVICE}")"
[[ -n "${container_id}" ]] || fail "n8n service is not running."

cleanup() {
  compose exec -T "${N8N_SERVICE}" rm -f \
    "${actual_file}" "${sanitized_file}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

manifest_rows="$(
  compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js workflow-rows \
    "--environment=${DEPLOY_ENV}"
)"
mapfile -t manifest_lines <<< "${manifest_rows}"

for line in "${manifest_lines[@]}"; do
  [[ -n "${line}" ]] || continue
  IFS=$'\t' read -r workflow_id workflow_name workflow_file _ _ <<< "${line}"
  compose exec -T "${N8N_SERVICE}" rm -f \
    "${actual_file}" "${sanitized_file}" >/dev/null 2>&1 || true
  compose exec -T "${N8N_SERVICE}" n8n export:workflow \
    "--id=${workflow_id}" \
    "--output=${actual_file}" \
    --pretty
  compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js sanitize-workflow \
    "--environment=${DEPLOY_ENV}" \
    "--file=${workflow_file}" \
    "--input=${actual_file}" \
    "--output=${sanitized_file}"

  host_output="${REPO_ROOT}/n8n-workflows/${workflow_file}"
  if command -v cygpath >/dev/null 2>&1; then
    host_output="$(cygpath -w "${host_output}")"
  fi
  docker cp "${container_id}:${sanitized_file}" "${host_output}"
  log "Exported and sanitized workflow: ${workflow_name}."
done

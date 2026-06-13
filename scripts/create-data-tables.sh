#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/common.sh
source "${SCRIPT_DIR}/common.sh"

mode="${DATA_TABLE_MODE:-apply}"
case "${mode}" in
  apply|verify) ;;
  *) fail "DATA_TABLE_MODE must be apply or verify." ;;
esac

container_id="$(service_id "${N8N_SERVICE}")"
[[ -n "${container_id}" ]] || fail "n8n service is not running."

helper_path="/tmp/n8n-cicd.apply-data-tables.js"
config_path="/tmp/n8n-cicd.datatables.json"
host_helper="${SCRIPT_DIR}/apply-data-tables.js"
if command -v cygpath >/dev/null 2>&1; then
  host_helper="$(cygpath -w "${host_helper}")"
fi

cleanup() {
  compose exec -T -u root "${N8N_SERVICE}" rm -f \
    "${helper_path}" "${config_path}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js render-datatables \
  "--environment=${DEPLOY_ENV}" \
  "--output=${config_path}"
docker cp "${host_helper}" "${container_id}:${helper_path}"
compose exec -T \
  -e "DATATABLE_CONFIG_PATH=${config_path}" \
  -e "DATA_TABLE_MODE=${mode}" \
  -e "DEPLOY_ENV=${DEPLOY_ENV}" \
  "${N8N_SERVICE}" node "${helper_path}"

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
manifest_b64="$(base64 < "${REPO_ROOT}/config/datatable-manifest.json" | tr -d '\r\n')"
host_helper="${SCRIPT_DIR}/apply-data-tables.js"
if command -v cygpath >/dev/null 2>&1; then
  host_helper="$(cygpath -w "${host_helper}")"
fi

cleanup() {
  compose exec -T -u root "${N8N_SERVICE}" rm -f "${helper_path}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker cp "${host_helper}" "${container_id}:${helper_path}"
compose exec -T \
  -e "DATATABLE_MANIFEST_B64=${manifest_b64}" \
  -e "DATA_TABLE_MODE=${mode}" \
  -e "DEPLOY_ENV=${DEPLOY_ENV}" \
  "${N8N_SERVICE}" node "${helper_path}"

#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/common.sh
source "${SCRIPT_DIR}/common.sh"

credential_file="/tmp/n8n-cicd.credentials.json"

cleanup() {
  compose exec -T "${N8N_SERVICE}" rm -f "${credential_file}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

[[ -n "$(service_id "${N8N_SERVICE}")" ]] || fail "n8n service is not running."

override_args=(-T)
for name in \
  IMPORT_SMTP_CREDENTIAL \
  ALLOW_PLACEHOLDER_SMTP \
  IMPORT_HEADER_AUTH_CREDENTIAL \
  ALLOW_PLACEHOLDER_HEADER_AUTH; do
  if [[ -v "${name}" ]]; then
    override_args+=(-e "${name}=${!name}")
  fi
done

compose exec "${override_args[@]}" "${N8N_SERVICE}" \
  node /files/scripts/config-tool.js render-credentials \
  "--environment=${DEPLOY_ENV}" \
  "--output=${credential_file}" >/dev/null

ownership_args
compose exec -T "${N8N_SERVICE}" n8n import:credentials \
  "--input=${credential_file}" \
  "${OWNERSHIP_ARGS[@]}"

log "Credentials imported without exposing IDs, names, or secret values."

#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/common.sh
source "${SCRIPT_DIR}/common.sh"

export_decrypted_env=false
for argument in "$@"; do
  case "${argument}" in
    --decrypted-env) export_decrypted_env=true ;;
    -h|--help)
      printf 'Usage: %s [--decrypted-env]\n' "$0"
      printf '  --decrypted-env  Export all credentials as JSON with __ENV_NAME__ references.\n'
      exit 0
      ;;
    *) fail "Unknown argument: ${argument}" ;;
  esac
done

timestamp="$(date -u +'%Y%m%dT%H%M%SZ')"
container_output="/files/backups/${DEPLOY_ENV}/${timestamp}/credentials"
host_output="${REPO_ROOT}/backups/${DEPLOY_ENV}/${timestamp}/credentials"
decrypted_json="/tmp/n8n-cicd.credentials.decrypted.json"
container_decrypted_export="/files/backups/${DEPLOY_ENV}/${timestamp}/credentials.decrypted.json"
host_decrypted_export="${REPO_ROOT}/backups/${DEPLOY_ENV}/${timestamp}/credentials.decrypted.json"

cleanup() {
  compose exec -T "${N8N_SERVICE}" rm -f "${decrypted_json}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

mkdir -p "${host_output}"
compose exec -T "${N8N_SERVICE}" mkdir -p "${container_output}"
compose exec -T "${N8N_SERVICE}" n8n export:credentials \
  --backup \
  "--output=${container_output}"

log "Encrypted credential backup written to ${host_output}."
log "The backup requires the matching N8N_ENCRYPTION_KEY for restore."

if [[ "${export_decrypted_env}" == "true" ]]; then
  compose exec -T "${N8N_SERVICE}" n8n export:credentials \
    --all \
    --decrypted \
    "--output=${decrypted_json}" >/dev/null
  compose exec -T "${N8N_SERVICE}" node /files/scripts/config-tool.js sanitize-credentials \
    "--environment=${DEPLOY_ENV}" \
    "--input=${decrypted_json}" \
    "--output=${container_decrypted_export}"
  compose exec -T "${N8N_SERVICE}" chmod 600 "${container_decrypted_export}"
  log "Environment-referenced credential JSON written to ${host_decrypted_export}."
  log "Decrypted values existed only in a temporary container file and were removed."
fi

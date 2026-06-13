#!/usr/bin/env bash
set -Eeuo pipefail

# Keep Git Bash/MSYS from rewriting Linux container paths such as
# /tmp/n8n-practice.credentials.json into C:/Program Files/Git/tmp/...
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"

N8N_SERVICE="${N8N_SERVICE:-n8n}"

IMPORT_SMTP_CREDENTIAL="${IMPORT_SMTP_CREDENTIAL:-true}"
SMTP_CREDENTIAL_ID="${SMTP_CREDENTIAL_ID:-smtp-hr-bot}"
SMTP_CREDENTIAL_NAME="${SMTP_CREDENTIAL_NAME:-smtp-hr-bot}"
ALLOW_PLACEHOLDER_SMTP="${ALLOW_PLACEHOLDER_SMTP:-false}"

IMPORT_HEADER_AUTH_CREDENTIAL="${IMPORT_HEADER_AUTH_CREDENTIAL:-true}"
HEADER_AUTH_CREDENTIAL_ID="${HEADER_AUTH_CREDENTIAL_ID:-header-auth-demo}"
HEADER_AUTH_CREDENTIAL_NAME="${HEADER_AUTH_CREDENTIAL_NAME:-header-auth-demo}"
ALLOW_PLACEHOLDER_HEADER_AUTH="${ALLOW_PLACEHOLDER_HEADER_AUTH:-${ALLOW_PLACEHOLDER_SMTP}}"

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

[[ -n "$(container_id "${N8N_SERVICE}")" ]] || fail "Service ${N8N_SERVICE} is not created. Run: docker compose up -d"

if [[ -n "${N8N_IMPORT_USER_ID:-}" && -n "${N8N_IMPORT_PROJECT_ID:-}" ]]; then
  fail "Use only one of N8N_IMPORT_USER_ID or N8N_IMPORT_PROJECT_ID."
fi

credential_file="/tmp/n8n-practice.credentials.json"

cleanup() {
  docker_compose exec -T "${N8N_SERVICE}" rm -f "${credential_file}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker_compose exec -T \
  -e IMPORT_SMTP_CREDENTIAL="${IMPORT_SMTP_CREDENTIAL}" \
  -e SMTP_CREDENTIAL_ID="${SMTP_CREDENTIAL_ID}" \
  -e SMTP_CREDENTIAL_NAME="${SMTP_CREDENTIAL_NAME}" \
  -e ALLOW_PLACEHOLDER_SMTP="${ALLOW_PLACEHOLDER_SMTP}" \
  -e IMPORT_HEADER_AUTH_CREDENTIAL="${IMPORT_HEADER_AUTH_CREDENTIAL}" \
  -e HEADER_AUTH_CREDENTIAL_ID="${HEADER_AUTH_CREDENTIAL_ID}" \
  -e HEADER_AUTH_CREDENTIAL_NAME="${HEADER_AUTH_CREDENTIAL_NAME}" \
  -e ALLOW_PLACEHOLDER_HEADER_AUTH="${ALLOW_PLACEHOLDER_HEADER_AUTH}" \
  "${N8N_SERVICE}" node - "${credential_file}" <<'NODE'
const fs = require('fs');

const outputPath = process.argv[2];

function parseBoolean(value, defaultValue = false) {
  if (value === undefined || value === '') return defaultValue;
  if (/^(true|1|yes)$/i.test(value)) return true;
  if (/^(false|0|no)$/i.test(value)) return false;
  throw new Error(`Invalid boolean value: ${value}`);
}

function isPlaceholder(value) {
  return (
    value.startsWith('replace-with-') ||
    value === 'smtp.example.com' ||
    value === 'smtp-user@example.com'
  );
}

function requiredEnv(name, options = {}) {
  const value = process.env[name];
  const allowPlaceholder = options.allowPlaceholder === true;
  if (!value || (!allowPlaceholder && isPlaceholder(value))) {
    throw new Error(name);
  }
  return value;
}

function validatePort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP_PORT');
  }
  return port;
}

const importSmtp = parseBoolean(process.env.IMPORT_SMTP_CREDENTIAL, true);
const allowPlaceholderSmtp = parseBoolean(process.env.ALLOW_PLACEHOLDER_SMTP, false);
const importHeaderAuth = parseBoolean(process.env.IMPORT_HEADER_AUTH_CREDENTIAL, true);
const allowPlaceholderHeaderAuth = parseBoolean(process.env.ALLOW_PLACEHOLDER_HEADER_AUTH, allowPlaceholderSmtp);

const credentials = [];
const invalid = [];
const warnings = [];

function captureInvalid(fn) {
  try {
    return fn();
  } catch (error) {
    invalid.push(error.message);
    return undefined;
  }
}

if (importSmtp) {
  const smtpPortRaw = captureInvalid(() => requiredEnv('SMTP_PORT', { allowPlaceholder: allowPlaceholderSmtp }));
  const smtpPort = smtpPortRaw === undefined ? undefined : captureInvalid(() => validatePort(smtpPortRaw));
  const smtpUser = captureInvalid(() => requiredEnv('SMTP_USER', { allowPlaceholder: allowPlaceholderSmtp }));
  const smtpPassword = captureInvalid(() => requiredEnv('SMTP_PASSWORD', { allowPlaceholder: allowPlaceholderSmtp }));
  const smtpHost = captureInvalid(() => requiredEnv('SMTP_HOST', { allowPlaceholder: allowPlaceholderSmtp }));

  if (allowPlaceholderSmtp) {
    warnings.push('Importing SMTP credential with placeholder values. Send Email will not work until real SMTP values are configured.');
  }

  if (smtpPort !== undefined && smtpUser && smtpPassword && smtpHost) {
    credentials.push({
      id: process.env.SMTP_CREDENTIAL_ID || 'smtp-hr-bot',
      name: process.env.SMTP_CREDENTIAL_NAME || 'smtp-hr-bot',
      type: 'smtp',
      data: {
        user: smtpUser,
        password: smtpPassword,
        host: smtpHost,
        port: smtpPort,
        secure: parseBoolean(process.env.SMTP_SECURE, false),
        disableStartTls: parseBoolean(process.env.SMTP_DISABLE_STARTTLS, false),
        hostName: process.env.SMTP_CLIENT_HOSTNAME || '',
      },
    });
  }
}

if (importHeaderAuth) {
  const headerName = captureInvalid(() => requiredEnv('HEADER_AUTH_HEADER_NAME', { allowPlaceholder: true }));
  const headerValue = captureInvalid(() =>
    requiredEnv('HEADER_AUTH_HEADER_VALUE', { allowPlaceholder: allowPlaceholderHeaderAuth }),
  );

  if (allowPlaceholderHeaderAuth) {
    warnings.push('Importing Header Auth credential with placeholder values. HTTP Request auth will not work until a real header value is configured.');
  }

  if (headerName && headerValue) {
    credentials.push({
      id: process.env.HEADER_AUTH_CREDENTIAL_ID || 'header-auth-demo',
      name: process.env.HEADER_AUTH_CREDENTIAL_NAME || 'header-auth-demo',
      type: 'httpHeaderAuth',
      data: {
        name: headerName,
        value: headerValue,
      },
    });
  }
}

if (invalid.length > 0) {
  const uniqueInvalid = [...new Set(invalid)];
  console.error(`FAIL: Missing or placeholder credential environment values in the n8n container: ${uniqueInvalid.join(', ')}`);
  console.error('');
  console.error('Fix:');
  console.error('  1. Edit .env and set real credential values.');
  console.error('  2. Recreate the n8n container so Docker reloads .env:');
  console.error('     docker compose up -d --force-recreate n8n');
  console.error('  3. Run ./scripts/n8n/bootstrap.sh again.');
  console.error('');
  console.error('For workflow-only bootstrap without credential import, run:');
  console.error('  IMPORT_CREDENTIALS=false ./scripts/n8n/bootstrap.sh');
  console.error('');
  console.error('For demo-only fake credentials, run:');
  console.error('  ALLOW_PLACEHOLDER_SMTP=true ALLOW_PLACEHOLDER_HEADER_AUTH=true ./scripts/n8n/bootstrap.sh');
  process.exit(1);
}

if (credentials.length === 0) {
  console.error('FAIL: No credentials selected for import.');
  process.exit(1);
}

for (const warning of warnings) {
  console.error(`WARN: ${warning}`);
}

fs.writeFileSync(outputPath, JSON.stringify(credentials, null, 2), { mode: 0o600 });
NODE

import_args=(import:credentials "--input=${credential_file}")

if [[ -n "${N8N_IMPORT_USER_ID:-}" ]]; then
  import_args+=("--userId=${N8N_IMPORT_USER_ID}")
fi

if [[ -n "${N8N_IMPORT_PROJECT_ID:-}" ]]; then
  import_args+=("--projectId=${N8N_IMPORT_PROJECT_ID}")
fi

docker_compose exec -T "${N8N_SERVICE}" n8n "${import_args[@]}"

if [[ "${IMPORT_SMTP_CREDENTIAL}" == "true" ]]; then
  printf 'Imported credential: %s (%s)\n' "${SMTP_CREDENTIAL_NAME}" "${SMTP_CREDENTIAL_ID}"
fi

if [[ "${IMPORT_HEADER_AUTH_CREDENTIAL}" == "true" ]]; then
  printf 'Imported credential: %s (%s)\n' "${HEADER_AUTH_CREDENTIAL_NAME}" "${HEADER_AUTH_CREDENTIAL_ID}"
fi

if [[ "${ALLOW_PLACEHOLDER_SMTP}" == "true" || "${ALLOW_PLACEHOLDER_HEADER_AUTH}" == "true" ]]; then
  printf 'Warning: one or more credentials use placeholder values and are for demo import only.\n'
fi

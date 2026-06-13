#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

command -v node >/dev/null 2>&1 || {
  printf 'FAIL: Node.js is required for repository validation.\n' >&2
  exit 1
}

node scripts/config-tool.js validate
node scripts/config-tool.test.js
bash -n scripts/*.sh postgres/init/*.sh

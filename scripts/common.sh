#!/usr/bin/env bash
set -Eeuo pipefail

export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
DEPLOY_ENV="${DEPLOY_ENV:-dev}"
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-n8n-${DEPLOY_ENV}}"
N8N_SERVICE="${N8N_SERVICE:-n8n}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"
TASK_RUNNERS_SERVICE="${TASK_RUNNERS_SERVICE:-task-runners}"

case "${DEPLOY_ENV}" in
  dev|staging|prod) ;;
  *)
    printf 'FAIL: DEPLOY_ENV must be dev, staging, or prod.\n' >&2
    exit 1
    ;;
esac

if [[ -n "${ENV_FILE:-}" && "${ENV_FILE}" =~ ^[A-Za-z]:[\\/] ]] &&
  command -v cygpath >/dev/null 2>&1; then
  ENV_FILE="$(cygpath -u "${ENV_FILE}")"
fi

if [[ -z "${ENV_FILE:-}" ]]; then
  if [[ -f "${REPO_ROOT}/.env.${DEPLOY_ENV}" ]]; then
    ENV_FILE="${REPO_ROOT}/.env.${DEPLOY_ENV}"
  elif [[ -f "${REPO_ROOT}/.env" ]]; then
    ENV_FILE="${REPO_ROOT}/.env"
  else
    ENV_FILE=""
  fi
elif [[ "${ENV_FILE}" != /* && ! "${ENV_FILE}" =~ ^[A-Za-z]:[\\/] ]]; then
  ENV_FILE="${REPO_ROOT}/${ENV_FILE}"
fi

export DEPLOY_ENV COMPOSE_PROJECT_NAME
if [[ -n "${ENV_FILE}" ]]; then
  COMPOSE_ENV_FILE="${ENV_FILE}"
  if command -v cygpath >/dev/null 2>&1; then
    COMPOSE_ENV_FILE="$(cygpath -w "${ENV_FILE}")"
  fi
  export N8N_ENV_FILE="${COMPOSE_ENV_FILE}"
fi

log() {
  printf '[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"
}

fail() {
  printf 'FAIL: %s\n' "$*" >&2
  exit 1
}

compose() {
  local -a args=(-p "${COMPOSE_PROJECT_NAME}")
  if [[ -n "${ENV_FILE}" ]]; then
    [[ -f "${ENV_FILE}" ]] || fail "Environment file not found: ${ENV_FILE}"
    args+=(--env-file "${COMPOSE_ENV_FILE}")
  fi

  if docker compose version >/dev/null 2>&1; then
    docker compose "${args[@]}" "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    docker-compose "${args[@]}" "$@"
  else
    fail "Docker Compose is required."
  fi
}

service_id() {
  compose ps -q "$1"
}

service_health() {
  local id
  id="$(service_id "$1")"
  [[ -n "${id}" ]] || return 1
  docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${id}"
}

wait_for_health() {
  local service="$1"
  local timeout_seconds="${2:-180}"
  local elapsed=0
  local status=""

  while (( elapsed < timeout_seconds )); do
    status="$(service_health "${service}" 2>/dev/null || true)"
    if [[ "${status}" == "healthy" || "${status}" == "running" ]]; then
      return 0
    fi
    if [[ "${status}" == "unhealthy" || "${status}" == "exited" || "${status}" == "dead" ]]; then
      fail "Service ${service} entered state ${status}."
    fi
    sleep 2
    elapsed=$((elapsed + 2))
  done

  fail "Service ${service} was not healthy after ${timeout_seconds}s (last state: ${status:-missing})."
}

container_env() {
  local name="$1"
  compose exec -T "${N8N_SERVICE}" printenv "${name}" 2>/dev/null || true
}

ownership_args() {
  local project_id="${N8N_IMPORT_PROJECT_ID:-}"
  local user_id="${N8N_IMPORT_USER_ID:-}"

  [[ -n "${project_id}" ]] || project_id="$(container_env N8N_IMPORT_PROJECT_ID)"
  [[ -n "${user_id}" ]] || user_id="$(container_env N8N_IMPORT_USER_ID)"

  if [[ -n "${project_id}" && -n "${user_id}" ]]; then
    fail "Use only one of N8N_IMPORT_PROJECT_ID or N8N_IMPORT_USER_ID."
  fi

  OWNERSHIP_ARGS=()
  if [[ -n "${project_id}" ]]; then
    OWNERSHIP_ARGS+=("--projectId=${project_id}")
  fi
  if [[ -n "${user_id}" ]]; then
    OWNERSHIP_ARGS+=("--userId=${user_id}")
  fi
  return 0
}

cd "${REPO_ROOT}"

# Deployment

This project uses Docker Compose for a reproducible local n8n deployment backed by Postgres.

## Prerequisites

- Docker Engine
- Docker Compose v2 or `docker-compose`
- Bash-compatible shell

## Local Deployment

```bash
cp .env.example .env
# Edit .env before starting the containers.
docker compose up -d
./scripts/n8n/bootstrap.sh
./scripts/n8n/verify.sh
```

Before running `bootstrap.sh`, replace placeholder values in `.env`, especially:

```txt
POSTGRES_PASSWORD
N8N_ENCRYPTION_KEY
SMTP_HOST
SMTP_PORT
SMTP_USER
SMTP_PASSWORD
SMTP_FROM_EMAIL
HEADER_AUTH_HEADER_NAME
HEADER_AUTH_HEADER_VALUE
API_HEALTHCHECK_URL
```

On a new n8n instance, open `http://localhost:5678` and complete the owner account setup before importing credentials.

## Bootstrap Process

`scripts/n8n/bootstrap.sh` performs the deployment bootstrap:

1. Confirms the n8n and Postgres containers exist.
2. Waits for both services to become healthy.
3. Applies `config/n8n/data-tables.json` through `scripts/n8n/create-data-tables.sh` and n8n's own `DataTableService`.
4. Imports credentials from environment variables.
5. Imports every workflow listed in `workflows/workflows.manifest.json`.
6. Applies each workflow's `active` state from the manifest.
7. Restarts n8n so active schedule triggers are loaded from the database.
8. Exports each workflow from n8n and validates that it exists with the expected active state.
9. Prints a deployment summary.

Data Tables are created through a temporary helper running inside the n8n container. No API key, bootstrap workflow, or direct SQL is used.

Set `IMPORT_CREDENTIALS=false` only when you intentionally want to skip credential import.

For demo-only practice without real SMTP or Header Auth secrets, run:

```bash
ALLOW_PLACEHOLDER_SMTP=true ALLOW_PLACEHOLDER_HEADER_AUTH=true ./scripts/n8n/bootstrap.sh
```

This creates credential records with placeholder values. The workflows import successfully, but email sending and real Header Auth API calls are not expected to work.

## Credential Import

Import all configured credentials:

```bash
./scripts/n8n/import-credentials.sh
```

The script creates a temporary file inside the n8n container and removes it after `n8n import:credentials` completes.

## Workflow Import and Export

Import workflows from Git into n8n:

```bash
./scripts/n8n/import-workflows.sh
```

Export workflows from n8n back into Git:

```bash
./scripts/n8n/export-workflows.sh
```

Review exported workflow diffs before committing them.

Workflow import and export are manifest-driven. To add another workflow, register it in:

```txt
workflows/workflows.manifest.json
```

## Verification

Run:

```bash
./scripts/n8n/verify.sh
```

The script prints `PASS` when:

- n8n is healthy.
- Postgres is healthy.
- Every workflow in `workflows/workflows.manifest.json` exists in n8n.
- Each workflow has the expected active state.
- `smtp-hr-bot` exists as an SMTP credential.
- `header-auth-demo` exists as a Header Auth credential.
- Every n8n Data Table in `config/n8n/data-tables.json` exists with the expected columns and types.

To add another table, update only `config/n8n/data-tables.json`. Missing columns are added automatically; type mismatches stop bootstrap without deleting existing data.

The helper uses modules shipped inside the n8n image. Keep `N8N_IMAGE` pinned and rerun bootstrap verification when upgrading n8n.

It prints `FAIL` and exits non-zero when any check fails.

## GitLab CI/CD

The included `.gitlab-ci.yml` provides a minimal validate and deploy pipeline. In a real environment, configure these as protected, masked GitLab variables:

- `POSTGRES_PASSWORD`
- `N8N_ENCRYPTION_KEY`
- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_USER`
- `SMTP_PASSWORD`
- `SMTP_FROM_EMAIL`
- `HEADER_AUTH_HEADER_NAME`
- `HEADER_AUTH_HEADER_VALUE`

The deploy job assumes the target n8n environment has already completed the first owner account setup, or that you pass `N8N_IMPORT_USER_ID` / `N8N_IMPORT_PROJECT_ID` for credential ownership.

Keep deployment runners restricted to trusted branches and environments.

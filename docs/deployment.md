# Deployment

This project uses Docker Compose for a reproducible local n8n deployment backed by Postgres.

## Prerequisites

- Docker Engine
- Docker Compose v2 or `docker-compose`
- Bash-compatible shell

## Local Deployment

```bash
cp .env.example .env
docker compose up -d
./scripts/bootstrap.sh
./scripts/verify.sh
```

Before the workflow sends real email, create the `smtp-hr-bot` SMTP credential in n8n. The placeholder file in `credentials/` documents the required values but is not imported.

## Bootstrap Process

`scripts/bootstrap.sh` performs the deployment bootstrap:

1. Confirms the n8n and Postgres containers exist.
2. Waits for both services to become healthy.
3. Imports `workflows/daily-email.workflow.json`.
4. Activates the workflow.
5. Restarts n8n so active schedule triggers are loaded from the database.
6. Exports the workflow from n8n and validates that it exists and is active.
7. Prints a deployment summary.

## Import and Export

Import the workflow from Git into n8n:

```bash
./scripts/import-workflows.sh
```

Export the workflow from n8n back into Git:

```bash
./scripts/export-workflows.sh
```

Review exported workflow diffs before committing them.

## Verification

Run:

```bash
./scripts/verify.sh
```

The script prints `PASS` when:

- n8n is healthy.
- Postgres is healthy.
- `Daily Email Demo` exists in n8n.
- The workflow is active.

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

Keep deployment runners restricted to trusted branches and environments.

# Deployment Runbook

## Prerequisites

- Docker Engine with Docker Compose v2
- Bash 4+ (Linux or Git Bash on Windows)
- Node.js 18+ on the deployment host for repository validation
- An initialized n8n owner, or a private `N8N_IMPORT_PROJECT_ID` /
  `N8N_IMPORT_USER_ID`

Use only one ownership variable. Prefer a project ID for production.

## Environment Setup

Create an ignored environment file from the matching example:

```bash
cp .env.dev.example .env.dev
cp .env.staging.example .env.staging
cp .env.prod.example .env.prod
```

Do not commit these files. In CI, define the same values as protected and masked variables;
an environment file is optional when all values are injected into the runner process.

## Deploy

```bash
DEPLOY_ENV=dev bash scripts/bootstrap.sh
DEPLOY_ENV=staging bash scripts/bootstrap.sh
DEPLOY_ENV=prod bash scripts/bootstrap.sh
```

The operation is idempotent:

- runtime configuration is rejected before services start when secrets are placeholders;
- Compose reuses environment-specific named volumes and project names.
- Credentials with the same private ID are updated.
- Existing Data Tables are reused and missing columns are added.
- Unchanged workflows are not imported.
- Publish state is reconciled from the manifest.
- n8n restarts only when workflow content or publish state changes.

Workflow import policy is configured per environment:

```json
{
  "importPolicyByEnvironment": {
    "dev": "update",
    "staging": "update",
    "prod": "skip"
  }
}
```

`update` creates missing workflows and updates changed workflows. `skip` creates a missing
workflow once, then preserves its existing content on later deployments. Publish state remains
managed by `activeByEnvironment` in both modes.

`verify.sh` is read-only and fails on unhealthy services, missing credentials, Data Table
schema errors, workflow drift, or incorrect publish state.

Data Table schemas are stored individually under `n8n-datatables/`. Environment inclusion is
controlled by `config/datatable-manifest.json`.

## Export

Export workflow changes made in the UI:

```bash
DEPLOY_ENV=dev bash scripts/export-workflows.sh
```

The export is sanitized back to placeholders before it reaches the repository. Review the
Git diff and run:

```bash
bash scripts/validate-workflows.sh
```

Credential exports are encrypted backups, not source configuration:

```bash
DEPLOY_ENV=prod bash scripts/export-credentials.sh
```

To export all credentials in n8n JSON format with environment references:

```bash
DEPLOY_ENV=dev bash scripts/export-credentials.sh --decrypted-env
```

This creates both the normal encrypted backup and:

```text
backups/dev/<timestamp>/credentials.decrypted.json
```

The output preserves n8n export metadata, but replaces credential ID, name, and every managed
credential data field with the repository placeholder convention:

```json
{
  "id": "__SMTP_CREDENTIAL_ID__",
  "name": "__SMTP_CREDENTIAL_NAME__",
  "data": {
    "user": "__SMTP_USER__",
    "password": "__SMTP_PASSWORD__"
  }
}
```

Credentials declared in `config/credential-manifest.json` use the exact environment names from
their templates. Credentials created only in the n8n UI are also included, but use generated
references such as:

```json
{
  "id": "__UNMANAGED_HTTP_BASIC_AUTH_1_CREDENTIAL_ID__",
  "name": "__UNMANAGED_HTTP_BASIC_AUTH_1_CREDENTIAL_NAME__",
  "data": {
    "user": "__UNMANAGED_HTTP_BASIC_AUTH_1_DATA_USER__",
    "password": "__UNMANAGED_HTTP_BASIC_AUTH_1_DATA_PASSWORD__"
  }
}
```

Generated `UNMANAGED_*` names are discovery placeholders. Move the credential into
`n8n-credentials/` and `config/credential-manifest.json` before relying on it in CI/CD. If a
managed credential contains a data field not declared in its template, export fails instead of
risking a plaintext secret in the output. The raw decrypted JSON exists only as a temporary file
inside the n8n container and is removed when the script exits. Do not import this sanitized file
directly; bootstrap renders importable credentials from `n8n-credentials/*.credential.json`.

## Backup

```bash
DEPLOY_ENV=prod bash scripts/backup.sh
```

This creates encrypted n8n entity backups in `backups/` and custom-format PostgreSQL dumps
in `postgres/backup/`. Both directories are ignored by Git. Copy backups to encrypted,
off-host storage and test restore regularly. Credential restore requires the exact
`N8N_ENCRYPTION_KEY` used when the backup was created.

## GitLab Runner

Deployment jobs require a trusted shell runner tagged `n8n-deploy` on the target Docker host.
The pipeline intentionally does not use Docker-in-Docker because a DinD stack disappears with
the CI job and is not a production deployment.

Protect production variables and the `prod` GitLab environment. The provided pipeline:

- validates every pipeline;
- deploys `develop` to dev;
- exposes manual staging deploy from the default branch;
- exposes manual production deploy for semantic tags such as `v1.2.3`;
- serializes jobs with one resource group per environment.

## Upgrade Procedure

1. Update the exact n8n/PostgreSQL image tags in `docker-compose.yml`.
2. Read the upstream release notes and migration notes.
3. Create and copy an off-host backup.
4. Run validation and bootstrap in dev.
5. Exercise credential import, Data Table reconciliation and workflow triggers.
6. Promote the same commit to staging, then production.

The Data Table provisioner intentionally uses n8n's internal service from the pinned image.
Treat an n8n image upgrade as a compatibility change and test it before promotion.

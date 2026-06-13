# Environment Contract

Real `.env`, `.env.dev`, `.env.staging` and `.env.prod` files are ignored. Example files
contain only non-functional placeholders.

`.env.dev.example` contains known local-only values so the isolated demo can bootstrap. Never
reuse its passwords or encryption key outside local development.

## Core Variables

| Variable | Purpose |
|---|---|
| `DEPLOY_ENV` | Selects `dev`, `staging`, or `prod`. |
| `COMPOSE_PROJECT_NAME` | Isolates containers, networks and volumes. |
| `POSTGRES_PASSWORD` | Password for the n8n internal database role. |
| `N8N_ENCRYPTION_KEY` | Encrypts n8n credentials; keep stable and backed up. |
| `N8N_RUNNERS_AUTH_TOKEN` | Shared secret for the external task runner sidecar. |
| `N8N_IMPORT_PROJECT_ID` | Optional private target project ID. |
| `N8N_IMPORT_USER_ID` | Legacy ownership alternative; do not combine with project ID. |
| `WEBHOOK_URL` | Public webhook base URL. |
| `N8N_EDITOR_BASE_URL` | Public editor URL. |

When `INITIALIZE_BUSINESS_DB=true`, `BUSINESS_DB_NAME`, `BUSINESS_DB_USER` and
`BUSINESS_DB_PASSWORD` create a separate application database only on first PostgreSQL volume
initialization.

## Credential Variables

Credential IDs and names are deployment metadata and may reveal internal systems, so they are
handled like secrets. Store them as protected CI/CD variables:

```text
SMTP_CREDENTIAL_ID
SMTP_CREDENTIAL_NAME
SMTP_HOST
SMTP_PORT
SMTP_USER
SMTP_PASSWORD
SMTP_FROM_EMAIL

HEADER_AUTH_CREDENTIAL_ID
HEADER_AUTH_CREDENTIAL_NAME
HEADER_AUTH_HEADER_NAME
HEADER_AUTH_HEADER_VALUE
API_HEALTHCHECK_URL
```

The committed workflow contains only placeholders. For example:

```json
{
  "variables": ["SMTP_FROM_EMAIL"],
  "credentials": ["smtp-primary"]
}
```

The credential template for `smtp-primary` declares `SMTP_CREDENTIAL_ID` and
`SMTP_CREDENTIAL_NAME`, so the workflow JSON uses:

```json
{
  "credentials": {
    "smtp": {
      "id": "__SMTP_CREDENTIAL_ID__",
      "name": "__SMTP_CREDENTIAL_NAME__"
    }
  }
}
```

Every placeholder follows `__ENV_NAME__`. Add more keys to the workflow `credentials` array
when it uses multiple credentials. The validator rejects undeclared, unused, or incorrectly
typed credential references.

## Adding A Credential Type

Start from a documented recipe in `n8n-credentials/templates/README.md`.

1. Copy a generic template from `n8n-credentials/templates/` to `n8n-credentials/`.
2. Add its key, n8n type, file and environments to `credential-manifest.json`.
3. Reference that key from any workflow in `workflow-manifest.json`.
4. Add the required environment variables to Compose and the example env files.
5. Run `bash scripts/validate-workflows.sh`.

No change to `import-credentials.sh` is required.

`N8N_BLOCK_ENV_ACCESS_IN_NODE=true` prevents workflow Code nodes from reading container
environment variables. Placeholders are resolved by the bootstrap tool before import instead.

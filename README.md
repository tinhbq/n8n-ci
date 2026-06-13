# n8n CI/CD Practice Project

This project demonstrates how to manage n8n workflows with Git, Docker Compose, bootstrap scripts, environment-driven credentials, and CI/CD-friendly conventions.

Workflows:

```txt
Schedule Trigger
    |
Generate Mock Data
    |
Send Email
    |
Write Log to Data Table
```

```txt
Schedule Trigger
    |
Prepare API Request
    |
Call API With Header Auth
    |
Write API Log to Data Table
```

## Project Structure

```txt
n8n-cicd-practice/
|-- workflows/
|   |-- daily-email.workflow.json
|   |-- api-health-check.workflow.json
|   |-- worklog-data-table-test.workflow.json
|   `-- workflows.manifest.json
|-- config/
|   `-- n8n/
|       `-- data-tables.json
|-- credentials/
|   |-- smtp.placeholder.json
|   `-- header-auth.placeholder.json
|-- scripts/
|   `-- n8n/
|       |-- bootstrap.sh
|       |-- create-data-tables.sh
|       |-- apply-n8n-data-tables.js
|       |-- import-credentials.sh
|       |-- import-workflows.sh
|       |-- export-workflows.sh
|       `-- verify.sh
|-- docs/
|   |-- credentials.md
|   |-- deployment.md
|   |-- workflow.md
|   |-- bootstrap-layer.md
|   |-- bootstrap-layer-vi.md
|   |-- credential-placeholders-vi.md
|   `-- import-workflows-vi.md
|-- docker-compose.yml
|-- .env.example
|-- .gitlab-ci.yml
`-- README.md
```

## Local Development

```bash
cp .env.example .env
# Edit .env before starting the containers.
docker compose up -d
```

If your environment does not preserve executable bits, run this once:

```bash
chmod +x scripts/n8n/*.sh
```

Open n8n at:

```txt
http://localhost:5678
```

Complete the owner account setup in the n8n UI. The credential import command needs an existing owner user or an explicit `N8N_IMPORT_USER_ID` / `N8N_IMPORT_PROJECT_ID`.

Then run:

```bash
./scripts/n8n/bootstrap.sh
```

## Credentials

`scripts/n8n/import-credentials.sh` automatically creates the SMTP and Header Auth credentials from environment variables and imports them with the n8n CLI.

The workflows expect these credentials:

```txt
smtp-hr-bot
header-auth-demo
```

Required local or CI/CD values:

```txt
SMTP_CREDENTIAL_ID
SMTP_CREDENTIAL_NAME
SMTP_HOST
SMTP_PORT
SMTP_SECURE
SMTP_DISABLE_STARTTLS
SMTP_USER
SMTP_PASSWORD
SMTP_FROM_EMAIL
HEADER_AUTH_CREDENTIAL_ID
HEADER_AUTH_CREDENTIAL_NAME
HEADER_AUTH_HEADER_NAME
HEADER_AUTH_HEADER_VALUE
API_HEALTHCHECK_URL
N8N_ENCRYPTION_KEY
POSTGRES_PASSWORD
```

The files in `credentials/*.placeholder.json` are documentation only. They record credential contracts, but they are not imported into n8n and do not contain secrets.

For demo-only practice without real SMTP or Header Auth secrets, you can allow placeholder values:

```bash
ALLOW_PLACEHOLDER_SMTP=true ALLOW_PLACEHOLDER_HEADER_AUTH=true ./scripts/n8n/bootstrap.sh
```

This creates the credential records so the workflow and credentials can be imported and verified structurally. The Send Email node will not send mail until real SMTP values are configured, and HTTP Request nodes using Header Auth will not authenticate until a real header value is configured.

## Import Credentials

```bash
./scripts/n8n/import-credentials.sh
```

The script creates a temporary credential JSON file inside the n8n container, imports it with `n8n import:credentials`, and removes the temporary file.

## Export Workflows

```bash
./scripts/n8n/export-workflows.sh
```

## Import Workflows

```bash
./scripts/n8n/import-workflows.sh
```

## Data Table Configuration

Data Tables are declared in:

```txt
config/n8n/data-tables.json
```

Example:

```json
{
  "tables": [
    {
      "name": "workflow_a",
      "columns": [
        { "name": "workflow_name", "type": "string" },
        { "name": "status", "type": "string" },
        { "name": "executed_at", "type": "date" },
        { "name": "details", "type": "string" }
      ]
    }
  ]
}
```

Supported column types are `string`, `number`, `boolean`, and `date`. Set `projectId` on a table when the same name can exist in multiple accessible projects.

`scripts/n8n/create-data-tables.sh` copies a temporary helper into the running n8n container. The helper loads n8n's own `DataTableService`, applies the manifest, and removes itself afterward. This requires no n8n API key, no bootstrap workflow, and no direct SQL.

Because the helper uses code shipped inside the n8n image, keep `N8N_IMAGE` pinned and test the bootstrap when upgrading n8n.

## Verify Deployment

```bash
./scripts/n8n/verify.sh
```

Expected success output:

```txt
PASS
```

`verify.sh` checks:

- n8n is healthy.
- Postgres is healthy.
- every workflow in `workflows/workflows.manifest.json` exists with the expected active state.
- SMTP credential `smtp-hr-bot` exists and has type `smtp`.
- Header Auth credential `header-auth-demo` exists and has type `httpHeaderAuth`.
- Every n8n Data Table in `config/n8n/data-tables.json` exists with the expected schema.

## Workflows

`workflows/daily-email.workflow.json` contains `Daily Email Demo`.

It runs every day at 09:00, creates mock user data, sends an SMTP email with credential `smtp-hr-bot`, generates a success log object, and inserts the log into the n8n Data Table:

```txt
workflow_a
```

`workflows/api-health-check.workflow.json` contains `API Health Check Demo`.

It runs every hour, prepares a demo API request, calls `API_HEALTHCHECK_URL` with Header Auth credential `header-auth-demo`, generates a response log object, and inserts the log into the n8n Data Table:

```txt
workflow_b
```

`workflows/worklog-data-table-test.workflow.json` contains `Worklog Data Table Test`. It writes a test row to `workflow_a`. Run it manually in the n8n UI or call:

```bash
curl -X POST http://localhost:5678/webhook/worklog-data-table-test \
  -H "Content-Type: application/json" \
  -d '{"requested_by":"manual-test"}'
```

`workflows/workflows.manifest.json` is the source of truth for import, export, and verify scripts. Add new workflow files there when extending the project.

`config/n8n/data-tables.json` is the source of truth for n8n Data Tables. Add another object to `tables` to create another table. Adding a column to an existing table adds that column during bootstrap. Type changes and duplicate names fail validation; extra existing columns are preserved.

## CI/CD Standards

This repository follows these deployment rules:

- No hardcoded SMTP passwords, API keys, or real credentials.
- Environment-driven service and credential configuration.
- JSON-driven n8n Data Table provisioning through n8n's Data Table service.
- Workflow JSON stored in Git.
- Reproducible Docker-based deployment.
- Bootstrap credential import, workflow import, and workflow activation.
- Verification script with `PASS` or `FAIL` output.
- GitLab CI example in `.gitlab-ci.yml`.

## Documentation

- `docs/credentials.md`: SMTP and Header Auth credential import and secret handling.
- `docs/workflow.md`: Workflow architecture and node responsibilities.
- `docs/deployment.md`: Docker deployment, bootstrap, verification, and CI/CD notes.
- `docs/bootstrap-layer.md`: Bootstrap layer explanation and extension strategy.
- `docs/bootstrap-layer-vi.md`: Vietnamese Bootstrap layer explanation.
- `docs/credential-placeholders-vi.md`: Vietnamese explanation of credential placeholder files and how to extend them.
- `docs/import-workflows-vi.md`: Vietnamese explanation of manifest-driven workflow import.

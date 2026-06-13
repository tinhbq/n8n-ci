# n8n Production CI/CD

Repository quản lý n8n theo hướng Infrastructure as Code: workflow, credential contract,
Data Table schema, PostgreSQL initialization và trạng thái publish đều được khai báo trong Git.
Secret, credential ID và credential name chỉ tồn tại trong biến môi trường của từng deployment.

## Structure

```text
.
|-- config/
|   |-- workflow-manifest.json
|   |-- credential-manifest.json
|   `-- datatable-manifest.json
|-- n8n-workflows/
|-- n8n-credentials/
|   `-- templates/
|-- n8n-datatables/
|-- postgres/
|   |-- init/
|   |   `-- business/
|   `-- backup/
|-- scripts/
|   |-- bootstrap.sh
|   |-- common.sh
|   |-- config-tool.js
|   |-- import-workflows.sh
|   |-- export-workflows.sh
|   |-- import-credentials.sh
|   |-- export-credentials.sh
|   |-- create-data-tables.sh
|   |-- validate-workflows.sh
|   |-- verify.sh
|   `-- backup.sh
|-- docs/
|   |-- architecture.md
|   |-- deployment.md
|   `-- env.md
|-- docker-compose.yml
|-- .gitlab-ci.yml
`-- .env.*.example
```

## Quick Start

```bash
cp .env.dev.example .env.dev
# Replace every placeholder needed by the dev environment.
bash scripts/bootstrap.sh
```

`DEPLOY_ENV` defaults to `dev`. To target another environment:

```bash
DEPLOY_ENV=staging bash scripts/bootstrap.sh
DEPLOY_ENV=prod bash scripts/bootstrap.sh
```

Bootstrap order is fixed:

1. Validate repository configuration.
2. Start Docker Compose and wait for health checks.
3. Import credentials.
4. Reconcile Data Tables.
5. Import changed workflows and reconcile publish state.
6. Run read-only deployment verification.

## Placeholder Model

Workflow JSON commits placeholders using the `__ENV_NAME__` convention, such as
`__SMTP_CREDENTIAL_ID__`, never real credential metadata. The workflow manifest only declares
credential keys and environment names; type and credential environment references are inferred
from the credential manifest and template. A workflow may declare any number of credentials.

Each workflow also declares `importPolicyByEnvironment`:

- `update`: create when missing and update when managed content changes.
- `skip`: create when missing, but preserve existing workflow content.

Both policies still reconcile publish state from `activeByEnvironment`.

Credential JSON files are generic contracts. Add a credential by adding one template under
`n8n-credentials/` and one entry to `config/credential-manifest.json`; no shell edit is needed.

Data Table schemas follow the same pattern: each table lives in its own
`n8n-datatables/*.datatable.json` file, while `config/datatable-manifest.json` only indexes the
file and environments.

See [docs/env.md](docs/env.md) and [docs/deployment.md](docs/deployment.md).

Export an encrypted backup plus a sanitized n8n credential JSON file:

```bash
DEPLOY_ENV=dev ./scripts/export-credentials.sh --decrypted-env
```

The JSON output includes manifest-managed and UI-only credentials, uses `__ENV_NAME__`
references, and never persists raw decrypted values.

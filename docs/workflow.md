# Workflow Architecture

This project contains two workflows:

```txt
Daily Email Demo
API Health Check Demo
```

Workflow import, export, and verification are controlled by:

```txt
workflows/workflows.manifest.json
```

When adding a new workflow, add its JSON file to `workflows/` and register it in the manifest.

## Workflow Manifest

The manifest lists the workflows expected in this deployment:

```json
{
  "workflows": [
    {
      "id": "daily-email-demo",
      "name": "Daily Email Demo",
      "file": "daily-email.workflow.json",
      "active": true
    },
    {
      "id": "api-health-check-demo",
      "name": "API Health Check Demo",
      "file": "api-health-check.workflow.json",
      "active": true
    }
  ]
}
```

The scripts use this file instead of hardcoding workflow IDs.

## Daily Email Demo

File:

```txt
workflows/daily-email.workflow.json
```

Node flow:

```txt
Schedule Trigger
    |
Generate Mock Data
    |
Send Email
    |
Generate Log
    |
Write Log to Data Table
```

The schedule uses the cron expression `0 9 * * *`, which runs every day at 09:00 in the workflow timezone.

The Set node creates a single item:

```json
{
  "name": "John Doe",
  "email": "test@example.com",
  "date": "{{$now}}"
}
```

The email node uses SMTP credential:

```txt
smtp-hr-bot
```

The log is inserted into the n8n Data Table:

```txt
workflow_a
```

The workflow stores its name, status, execution timestamp, and JSON-encoded details without an external database credential.

## API Health Check Demo

File:

```txt
workflows/api-health-check.workflow.json
```

Node flow:

```txt
Schedule Trigger
    |
Prepare API Request
    |
Call API With Header Auth
    |
Generate API Log
    |
Write API Log to Data Table
```

The schedule uses the cron expression `0 * * * *`, which runs every hour.

The Set node prepares a target URL from `API_HEALTHCHECK_URL`, defaulting to:

```txt
https://httpbin.org/headers
```

The HTTP Request node uses Header Auth credential:

```txt
header-auth-demo
```

This demonstrates how API credentials can be managed separately from workflow JSON. The credential itself is imported from environment variables by `scripts/n8n/import-credentials.sh`.

The log is inserted into the n8n Data Table:

```txt
workflow_b
```

API response headers and the credential label are JSON-encoded in the String column `details`.

## Extension Pattern

To add a new workflow:

1. Create a new file in `workflows/`, for example `customer-sync.workflow.json`.
2. Give the workflow a stable `id`, `name`, and `active` value.
3. Register it in `workflows/workflows.manifest.json`.
4. Add any required credentials to `credentials/*.placeholder.json`.
5. Extend `scripts/n8n/import-credentials.sh` if the new workflow needs a new credential type.
6. Run `./scripts/n8n/bootstrap.sh`.
7. Run `./scripts/n8n/verify.sh`.

The core rule:

```txt
Workflow JSON stores automation logic.
Credential values come from environment variables.
The manifest tells CI/CD what should exist.
```

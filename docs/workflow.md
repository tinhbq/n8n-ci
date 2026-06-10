# Workflow Architecture

Workflow name: `Daily Email Demo`

The workflow demonstrates a Git-managed n8n automation with a scheduled trigger, deterministic mock data, an SMTP send step, and a file-based log output.

## Node Flow

```txt
Schedule Trigger
    ↓
Generate Mock Data
    ↓
Send Email
    ↓
Generate Log
    ↓
Write Log
```

## Schedule Trigger

The schedule uses the cron expression `0 9 * * *`, which runs every day at 09:00 in the workflow timezone. The Docker Compose file sets `GENERIC_TIMEZONE` and `TZ`; `.env.example` defaults to `Asia/Ho_Chi_Minh`.

## Generate Mock Data

The Set node creates a single item:

```json
{
  "name": "John Doe",
  "email": "test@example.com",
  "date": "{{$now}}"
}
```

This keeps the workflow deterministic enough for practice while still showing how expressions travel through the workflow.

## Send Email

The email node uses the SMTP credential named `smtp-hr-bot`.

Subject:

```txt
Daily Email Test
```

Body:

```html
Hello {{ $json.name }}

This is a CI/CD demo workflow.

Current Time:
{{ $json.date }}

Regards,
n8n Bot
```

The sender address is resolved from `SMTP_FROM_EMAIL` or `SMTP_USER`.

## Generate Log

The Code node creates this log object:

```json
{
  "workflow": "Daily Email Demo",
  "status": "SUCCESS",
  "timestamp": "{{ $now }}"
}
```

It also converts the object to binary JSON content so the Write Binary File node can persist it.

## Write Log

The Write Binary File node writes the log to:

```txt
/logs/email-log.json
```

Docker Compose mounts the local `./logs` directory at `/logs`, so the file is available on the host as `logs/email-log.json`.

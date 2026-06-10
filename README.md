# n8n CI/CD Practice Project

This project demonstrates how to manage an n8n workflow with Git, Docker Compose, bootstrap scripts, and CI/CD-friendly conventions.

Workflow:

```txt
Schedule Trigger
    ↓
Generate Mock Data
    ↓
Send Email
    ↓
Write Log
```

## Project Structure

```txt
n8n-cicd-practice/
├── workflows/
│   └── daily-email.workflow.json
├── credentials/
│   └── smtp.placeholder.json
├── logs/
├── scripts/
│   ├── bootstrap.sh
│   ├── import-workflows.sh
│   ├── export-workflows.sh
│   └── verify.sh
├── docs/
│   ├── credentials.md
│   ├── deployment.md
│   └── workflow.md
├── docker-compose.yml
├── .env.example
├── .gitlab-ci.yml
└── README.md
```

## Local Development

```bash
cp .env.example .env
docker compose up -d
./scripts/bootstrap.sh
```

If your environment does not preserve executable bits, run this once:

```bash
chmod +x scripts/*.sh
```

Open n8n at:

```txt
http://localhost:5678
```

Create an SMTP credential named `smtp-hr-bot` before running the workflow against a real mail server.

## Export Workflow

```bash
./scripts/export-workflows.sh
```

## Import Workflow

```bash
./scripts/import-workflows.sh
```

## Verify Deployment

```bash
./scripts/verify.sh
```

Expected success output:

```txt
PASS
```

## Workflow

`workflows/daily-email.workflow.json` contains `Daily Email Demo`.

It runs every day at 09:00, creates mock user data, sends an SMTP email with credential `smtp-hr-bot`, generates a success log object, and writes the log to:

```txt
logs/email-log.json
```

## Credentials

The file `credentials/smtp.placeholder.json` is documentation only. It records the credential name and required environment variables, but it is not imported into n8n.

Do not commit real secrets. Keep these values in `.env` locally and in GitLab CI/CD masked variables for pipeline deployments:

```txt
SMTP_HOST
SMTP_PORT
SMTP_USER
SMTP_PASSWORD
SMTP_FROM_EMAIL
N8N_ENCRYPTION_KEY
POSTGRES_PASSWORD
```

## CI/CD Standards

This repository follows these deployment rules:

- No hardcoded SMTP passwords, API keys, or real credentials.
- Environment-driven service configuration.
- Workflow JSON stored in Git.
- Reproducible Docker-based deployment.
- Bootstrap import and activation script.
- Verification script with `PASS` or `FAIL` output.
- GitLab CI example in `.gitlab-ci.yml`.

## Documentation

- `docs/credentials.md`: SMTP credential setup and secret handling.
- `docs/workflow.md`: Workflow architecture and node responsibilities.
- `docs/deployment.md`: Docker deployment, bootstrap, verification, and CI/CD notes.

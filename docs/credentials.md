# Credentials Management

The project imports two credentials:

```txt
smtp-hr-bot
header-auth-demo
```

Both credentials are created automatically by `scripts/n8n/import-credentials.sh`.

## Required Environment Variables

Configure these values in `.env` for local development and in your CI/CD secret store for deployment:

```bash
SMTP_CREDENTIAL_ID=smtp-hr-bot
SMTP_CREDENTIAL_NAME=smtp-hr-bot
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_DISABLE_STARTTLS=false
SMTP_CLIENT_HOSTNAME=
SMTP_USER=smtp-user@example.com
SMTP_PASSWORD=replace-with-smtp-password
SMTP_FROM_EMAIL=smtp-user@example.com

HEADER_AUTH_CREDENTIAL_ID=header-auth-demo
HEADER_AUTH_CREDENTIAL_NAME=header-auth-demo
HEADER_AUTH_HEADER_NAME=X-Demo-Api-Key
HEADER_AUTH_HEADER_VALUE=replace-with-header-auth-value
API_HEALTHCHECK_URL=https://httpbin.org/headers
```

`SMTP_PASSWORD`, `HEADER_AUTH_HEADER_VALUE`, `N8N_ENCRYPTION_KEY`, and `POSTGRES_PASSWORD` must be treated as secrets.

## Automatic Import

Run:

```bash
./scripts/n8n/import-credentials.sh
```

The script:

1. Reads SMTP values from the n8n container environment.
2. Generates a temporary credential JSON file inside the container.
3. Adds SMTP credential data with type `smtp`.
4. Adds Header Auth credential data with type `httpHeaderAuth`.
5. Runs `n8n import:credentials`.
6. Deletes the temporary credential file.

This keeps the real SMTP password and Header Auth value out of Git while still making the deployment reproducible.

## Header Auth Credential

n8n Header Auth credentials are used by HTTP Request nodes when an API expects a fixed HTTP header.

The imported credential uses:

```json
{
  "type": "httpHeaderAuth",
  "data": {
    "name": "${HEADER_AUTH_HEADER_NAME}",
    "value": "${HEADER_AUTH_HEADER_VALUE}"
  }
}
```

Example real use cases:

```txt
HEADER_AUTH_HEADER_NAME=X-API-Key
HEADER_AUTH_HEADER_VALUE=<real-api-key>
```

or:

```txt
HEADER_AUTH_HEADER_NAME=Authorization
HEADER_AUTH_HEADER_VALUE=Bearer <real-token>
```

If you need multiple headers, use n8n Custom Auth instead of Header Auth.

## Demo-Only Placeholder Credentials

For local practice, you can create credential records without real SMTP or API values:

```bash
ALLOW_PLACEHOLDER_SMTP=true ALLOW_PLACEHOLDER_HEADER_AUTH=true ./scripts/n8n/bootstrap.sh
```

This imports credentials with placeholder values from `.env.example`. It is useful for learning the Git, Docker, bootstrap, and CI/CD flow. Nodes that depend on those credentials will fail at runtime until real values are configured.

## First-Time n8n Setup

On a fresh n8n instance, create the owner account in the UI before importing credentials. The n8n CLI assigns imported credentials to the owner project by default.

For advanced CI/CD setups, you can explicitly set one of:

```bash
N8N_IMPORT_USER_ID=<owner-user-id>
N8N_IMPORT_PROJECT_ID=<project-id>
```

Use only one of those variables at a time.

## Why the Placeholder Is Documentation Only

The files in `credentials/*.placeholder.json` are not n8n credential exports. They are contracts that document credential names and required environment variables.

Do not import the placeholder file because:

- It does not contain encrypted n8n credential data.
- It intentionally omits real SMTP and API secrets.
- Real n8n credential exports can contain sensitive encrypted payloads.
- Decrypted credential exports expose passwords in plain text.
- Imported encrypted credentials depend on `N8N_ENCRYPTION_KEY`.

## CI/CD Best Practices

- Store SMTP passwords, Header Auth values, and the n8n encryption key in GitLab CI/CD masked variables.
- Never commit `.env`, real credential exports, API keys, bearer tokens, or SMTP passwords.
- Keep `N8N_ENCRYPTION_KEY` stable across deployments.
- Restrict credential creation and updates to trusted deployment jobs.
- Rotate SMTP credentials if a secret is exposed.
- Use environment-specific credentials for development, staging, and production.

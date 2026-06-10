# Credentials Management

The workflow references one SMTP credential named `smtp-hr-bot`.

## Required Environment Variables

Configure these values in `.env` for local development and in your CI/CD secret store for deployment:

```bash
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=smtp-user@example.com
SMTP_PASSWORD=replace-with-smtp-password
SMTP_FROM_EMAIL=smtp-user@example.com
```

## Create the SMTP Credential

1. Open n8n at `http://localhost:5678`.
2. Go to **Credentials**.
3. Create a new **SMTP** credential.
4. Name it exactly `smtp-hr-bot`.
5. Enter the SMTP host, port, user, password, and security settings from your secure environment.
6. Save and test the credential.

## Why the Placeholder Is Documentation Only

`credentials/smtp.placeholder.json` is not an n8n credential export. It is a contract that documents the credential name and the environment variables that must exist.

Do not import the placeholder file because:

- It does not contain encrypted n8n credential data.
- It intentionally omits the SMTP password.
- Real n8n credential exports can contain sensitive encrypted payloads.
- Imported credentials depend on `N8N_ENCRYPTION_KEY`; losing that key makes credentials unusable.

## CI/CD Best Practices

- Store SMTP passwords and the n8n encryption key in GitLab CI/CD masked variables.
- Never commit `.env`, real credential exports, API keys, or SMTP passwords.
- Keep `N8N_ENCRYPTION_KEY` stable across deployments.
- Restrict credential creation and updates to trusted deployment jobs.
- Rotate SMTP credentials if a secret is exposed.
- Use environment-specific credentials for development, staging, and production.

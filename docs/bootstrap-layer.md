# Bootstrap Layer

Bootstrap layer is the deployment initialization layer. It is not an n8n workflow. It is the script layer that turns the Git repository into a running n8n instance with the expected credentials and workflows.

Main file:

```txt
scripts/n8n/bootstrap.sh
```

Overall flow:

```txt
Check containers
    |
Wait healthy
    |
Create workflow log table
    |
Import credentials
    |
Import workflows
    |
Validate manifest workflows exist and have expected active states
    |
Print summary
```

## 1. Fail Fast

`bootstrap.sh` starts with:

```bash
set -Eeuo pipefail
```

Meaning:

- `-e`: stop when a command fails.
- `-u`: fail when using an unset variable.
- `-o pipefail`: fail the whole pipeline if any command in the pipeline fails.
- `-E`: keep error behavior through functions and subshells.

This is important for deployment scripts. If something fails, the script should stop clearly instead of continuing in a partially deployed state.

## 2. Git Bash Path Conversion Guard

On Windows Git Bash, Linux container paths can be rewritten unexpectedly.

Example:

```txt
/files/workflows/daily-email.workflow.json
```

can become:

```txt
C:/Program Files/Git/files/workflows/daily-email.workflow.json
```

The scripts prevent that with:

```bash
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"
```

This matters because paths like `/files/workflows/...` and `/tmp/...` are paths inside the n8n container, not Windows host paths.

## 3. Default Configuration

The script defines defaults like this:

```bash
WORKFLOW_MANIFEST="${WORKFLOW_MANIFEST:-workflows/workflows.manifest.json}"
CONTAINER_WORKFLOW_DIR="${CONTAINER_WORKFLOW_DIR:-/files/workflows}"
IMPORT_CREDENTIALS="${IMPORT_CREDENTIALS:-true}"
```

This means:

- Use the environment variable if it exists.
- Otherwise, use the default value.

Example override:

```bash
IMPORT_CREDENTIALS=false ./scripts/n8n/bootstrap.sh
```

This style makes the script easy to run locally and flexible enough for CI/CD.

## 4. Always Run From Repo Root

The script finds its own directory and then changes to the repository root:

```bash
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"
```

This prevents path bugs. You can run the script from the project root, from another directory, or from CI, and it will still resolve project files correctly.

## 5. Docker Compose Wrapper

The script uses a helper function:

```bash
docker_compose() {
  if docker compose version >/dev/null 2>&1; then
    docker compose "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    docker-compose "$@"
  else
    echo "Docker Compose is required." >&2
    return 127
  fi
}
```

This supports both Docker Compose v2:

```bash
docker compose
```

and the older standalone command:

```bash
docker-compose
```

## 6. Container State Checks

The bootstrap script checks whether the required services exist and are running:

```bash
container_id
container_state
container_health
wait_for_healthy
```

It validates:

- n8n container exists.
- Postgres container exists.
- n8n is running.
- Postgres is healthy.
- n8n is healthy.

The deployment does not continue until both services are ready.

This avoids race conditions such as importing workflows before n8n has connected to Postgres.

## 7. n8n Data Table Creation

Data table creation is delegated to:

```txt
scripts/n8n/create-data-tables.sh
```

The script reads:

```txt
config/n8n/data-tables.json
```

The shell script copies `scripts/n8n/apply-n8n-data-tables.js` to a temporary path in the running n8n container. The helper initializes n8n's own backend modules and `DataTableService`, then creates missing tables, adds missing columns, and validates existing column types. Existing tables and columns not listed in the manifest are not deleted.

Adding more tables only requires another object in the JSON manifest. No API key, bootstrap workflow, or direct SQL is used.

## 8. Credential Import

Credential import is delegated to:

```txt
scripts/n8n/import-credentials.sh
```

That script:

1. Checks SMTP environment variables inside the n8n container.
2. Creates a temporary credential JSON file inside the container.
3. Adds SMTP credential data with type `smtp`.
4. Adds Header Auth credential data with type `httpHeaderAuth`.
5. Runs `n8n import:credentials`.
6. Deletes the temporary file.

The important idea:

```txt
Credential structure is automated.
Credential secrets are not committed to Git.
```

The workflow references the credential name:

```txt
smtp-hr-bot
```

The project also imports a Header Auth credential:

```txt
header-auth-demo
```

The real SMTP password and Header Auth value come from environment variables.

For demo-only practice without real SMTP, you can run:

```bash
ALLOW_PLACEHOLDER_SMTP=true ALLOW_PLACEHOLDER_HEADER_AUTH=true ./scripts/n8n/bootstrap.sh
```

This creates credential records with placeholder values. The workflow and credentials can be imported and verified structurally, but nodes that use those credentials will not authenticate against real services.

## 9. Workflow Import

Workflow import is delegated to:

```txt
scripts/n8n/import-workflows.sh
```

It reads:

```txt
workflows/workflows.manifest.json
```

and imports each listed workflow file from:

```txt
/files/workflows
```

For each workflow, it applies the published state from the manifest:

```bash
n8n publish:workflow --id=<workflow-id>
n8n unpublish:workflow --id=<workflow-id>
```

After importing and activating, it restarts n8n so active schedule triggers are loaded from the database.

## 10. Validate After Import

Bootstrap does not trust the import command blindly.

It exports each workflow from the manifest back out of n8n:

```bash
n8n export:workflow --id=<workflow-id>
```

Then it checks:

- the workflow exists
- the workflow name matches the manifest
- the workflow active state matches the manifest

This is a CI/CD best practice. A deployment script should verify the final state, not only run commands.

## 11. Deployment Summary

At the end, bootstrap prints a summary:

```txt
Deployment summary
  Workflow manifest: workflows/workflows.manifest.json
  SMTP Credential: smtp-hr-bot
  Header Auth Credential: header-auth-demo
  Data Table manifest: config/n8n/data-tables.json
  Status: workflows imported and validated
  n8n URL: http://localhost:5678
```

This gives the operator a clear result after deployment.

## How To Think About Extending It

For two workflows, the current bootstrap is still intentionally simple.

When adding more workflows, the bootstrap layer should evolve toward:

```txt
Import all required credentials first
Import all workflows second
Activate selected workflows
Validate every expected workflow
Print one deployment summary
```

Possible future improvements:

- Add a credential manifest file listing expected credential names.
- Make `verify.sh` validate multiple workflows.
- Add environment-specific activation rules.
- Add dry-run validation before import.

The key principle:

```txt
Bootstrap should make deployment reproducible.
Verify should prove deployment succeeded.
```

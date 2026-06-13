# Architecture

## Sources Of Truth

- `workflow-manifest.json`: environment selection, publish state, variable placeholders and
  credential bindings.
- `credential-manifest.json`: importable credential contracts by environment.
- `datatable-manifest.json`: Data Table keys, schema files and environment selection.
- `n8n-datatables/*.datatable.json`: one independently versioned schema per Data Table.
- `postgres/init/`: one-time database initialization for a fresh volume.

JavaScript and Python Code nodes run through a version-matched `n8nio/runners` sidecar so
user-provided code is isolated from the main n8n process.

Workflow IDs remain stable technical identifiers so repeated CLI imports update the same
workflow. Credential IDs and names are not committed; they are rendered from environment
variables immediately before import.

## Database Boundary

`POSTGRES_DB` is reserved for n8n internals. Business tables live in a separate database owned
by `BUSINESS_DB_USER`:

```text
postgres/init/
|-- 001-n8n.sql
|-- 002-business.sh
`-- business/
    |-- 002-business.sql
    `-- 003-indexes.sql
```

PostgreSQL init scripts run only when the data volume is empty. Later schema changes should use
a migration tool rather than modifying an already-applied init script.

## Reconciliation Model

Bootstrap is a desired-state reconciler:

- credentials are rendered in `/tmp` inside the n8n container and removed after import;
- workflow placeholders are rendered in `/tmp`, compared with the current exported workflow,
  and imported only when managed content differs;
- Data Tables are created if absent, missing columns are added, and unsafe type changes fail;
- verification compares deployed managed workflow content with Git.

The model deliberately preserves extra Data Table columns but rejects type conflicts. Workflow
drift is strict because workflow JSON is fully owned by this repository.

Workflow import behavior is environment-specific. `update` enforces Git-managed content;
`skip` preserves content already present in n8n while still creating a missing workflow and
reconciling its publish state. Content drift verification is intentionally disabled for
`skip`, because preserving runtime content is the purpose of that policy.

The Data Table manifest is an index rather than a schema container. Adding a table creates one
new file under `n8n-datatables/` and one small manifest entry, avoiding merge conflicts between
unrelated table schemas.

## Remaining Platform Responsibilities

The repository does not provision TLS termination, DNS, host hardening, off-host backup
storage, monitoring, or a high-availability queue-mode topology. Those belong in the platform
IaC layer (Terraform/Ansible/Kubernetes or equivalent) around this repository.

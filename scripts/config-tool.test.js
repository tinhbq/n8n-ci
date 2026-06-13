#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const tool = path.join(__dirname, 'config-tool.js');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'n8n-config-tool-'));
const desiredPath = path.join(directory, 'desired.json');
const actualPath = path.join(directory, 'actual.json');
const renderedPath = path.join(directory, 'rendered.json');
const sanitizedPath = path.join(directory, 'sanitized.json');
const datatablesPath = path.join(directory, 'datatables.json');
const decryptedCredentialsPath = path.join(directory, 'credentials.decrypted.json');
const sanitizedCredentialsPath = path.join(directory, 'credentials.sanitized.json');
const rejectedCredentialsPath = path.join(directory, 'credentials.rejected.json');

function run(argumentsList, environment = {}) {
  return spawnSync(process.execPath, [tool, ...argumentsList], {
    cwd: path.resolve(__dirname, '..'),
    encoding: 'utf8',
    env: { ...process.env, ...environment },
  });
}

try {
  const validate = run(['validate']);
  assert.strictEqual(validate.status, 0, validate.stderr);

  const rows = run(['workflow-rows', '--environment=staging']);
  assert.strictEqual(rows.status, 0, rows.stderr);
  assert.match(rows.stdout, /daily-email-demo/);
  assert.doesNotMatch(rows.stdout, /write-log-data-table/);
  const stagingRows = rows.stdout.trim().split('\n').map((line) => line.split('\t'));
  assert.ok(stagingRows.every((row) => row.length === 5));
  assert.ok(stagingRows.every((row) => row[4] === 'update'));

  const renderDataTables = run([
    'render-datatables',
    '--environment=staging',
    `--output=${datatablesPath}`,
  ]);
  assert.strictEqual(renderDataTables.status, 0, renderDataTables.stderr);
  const renderedDataTables = JSON.parse(fs.readFileSync(datatablesPath, 'utf8'));
  assert.strictEqual(renderedDataTables.schemaVersion, 1);
  assert.deepStrictEqual(
    renderedDataTables.tables.map((table) => table.key),
    ['workflow-a', 'workflow-b'],
  );
  assert.ok(renderedDataTables.tables.every((table) => !('environments' in table)));

  const preflightEnvironment = {
    POSTGRES_PASSWORD: 'unit-test-postgres-password',
    N8N_ENCRYPTION_KEY: 'unit-test-encryption-key-32-characters',
    N8N_RUNNERS_AUTH_TOKEN: 'unit-test-runner-token-32-characters',
    INITIALIZE_BUSINESS_DB: 'false',
    WEBHOOK_URL: 'http://localhost:5678/',
    N8N_EDITOR_BASE_URL: 'http://localhost:5678/',
    N8N_SECURE_COOKIE: 'false',
    IMPORT_SMTP_CREDENTIAL: 'true',
    ALLOW_PLACEHOLDER_SMTP: 'false',
    SMTP_CREDENTIAL_ID: 'unit-smtp-id',
    SMTP_CREDENTIAL_NAME: 'Unit SMTP',
    SMTP_HOST: 'smtp.local.invalid',
    SMTP_PORT: '587',
    SMTP_SECURE: 'false',
    SMTP_DISABLE_STARTTLS: 'false',
    SMTP_USER: 'automation@local.invalid',
    SMTP_PASSWORD: 'unit-test-$smtp-password',
    SMTP_FROM_EMAIL: 'automation@local.invalid',
    IMPORT_HEADER_AUTH_CREDENTIAL: 'true',
    ALLOW_PLACEHOLDER_HEADER_AUTH: 'false',
    HEADER_AUTH_CREDENTIAL_ID: 'unit-header-id',
    HEADER_AUTH_CREDENTIAL_NAME: 'Unit Header',
    HEADER_AUTH_HEADER_NAME: 'X-Api-Key',
    HEADER_AUTH_HEADER_VALUE: 'unit-test-api-key',
    API_HEALTHCHECK_URL: 'https://api.local.invalid/health',
  };
  const preflight = run(
    ['preflight', '--environment=dev'],
    preflightEnvironment,
  );
  assert.strictEqual(preflight.status, 0, preflight.stderr);

  const insecureProduction = run(
    ['preflight', '--environment=prod'],
    preflightEnvironment,
  );
  assert.strictEqual(insecureProduction.status, 2, insecureProduction.stderr);
  assert.match(insecureProduction.stderr, /must use HTTPS in production/);

  fs.writeFileSync(
    decryptedCredentialsPath,
    JSON.stringify([
      {
        updatedAt: '2026-06-13T15:01:15.582Z',
        createdAt: '2026-06-13T12:16:26.702Z',
        id: 'unit-smtp-id',
        name: 'Unit SMTP',
        type: 'smtp',
        data: {
          user: 'automation@local.invalid',
          password: 'unit-test-$smtp-password',
          host: 'smtp.local.invalid',
          port: 587,
          secure: false,
          disableStartTls: false,
          hostName: '',
        },
        isManaged: false,
      },
      {
        id: 'unit-header-id',
        name: 'Unit Header',
        type: 'httpHeaderAuth',
        data: {
          name: 'X-Api-Key',
          value: 'unit-test-api-key',
        },
      },
      {
        id: 'ui-basic-auth-id',
        name: 'Created on UI',
        type: 'httpBasicAuth',
        data: {
          user: 'ui-user',
          password: 'ui-password',
          options: {
            domains: ['one.example.test', 'two.example.test'],
          },
        },
        isManaged: false,
      },
    ]),
  );
  const sanitizeCredentials = run(
    [
      'sanitize-credentials',
      '--environment=dev',
      `--input=${decryptedCredentialsPath}`,
      `--output=${sanitizedCredentialsPath}`,
    ],
    preflightEnvironment,
  );
  assert.strictEqual(sanitizeCredentials.status, 0, sanitizeCredentials.stderr);
  assert.doesNotMatch(sanitizeCredentials.stdout, /unit-test-\$smtp-password/);
  const sanitizedCredentialText = fs.readFileSync(sanitizedCredentialsPath, 'utf8');
  assert.doesNotMatch(sanitizedCredentialText, /unit-test-\$smtp-password|unit-test-api-key/);
  const sanitizedCredentials = JSON.parse(sanitizedCredentialText);
  assert.strictEqual(sanitizedCredentials.length, 3);
  assert.strictEqual(sanitizedCredentials[0].updatedAt, '2026-06-13T15:01:15.582Z');
  assert.strictEqual(sanitizedCredentials[0].isManaged, false);
  assert.strictEqual(sanitizedCredentials[0].id, '__SMTP_CREDENTIAL_ID__');
  assert.strictEqual(sanitizedCredentials[0].name, '__SMTP_CREDENTIAL_NAME__');
  assert.strictEqual(sanitizedCredentials[0].data.user, '__SMTP_USER__');
  assert.strictEqual(sanitizedCredentials[0].data.password, '__SMTP_PASSWORD__');
  assert.strictEqual(sanitizedCredentials[0].data.port, '__SMTP_PORT__');
  assert.strictEqual(sanitizedCredentials[0].data.secure, '__SMTP_SECURE__');
  assert.strictEqual(
    sanitizedCredentials[1].data.value,
    '__HEADER_AUTH_HEADER_VALUE__',
  );
  assert.strictEqual(
    sanitizedCredentials[2].id,
    '__UNMANAGED_HTTP_BASIC_AUTH_1_CREDENTIAL_ID__',
  );
  assert.strictEqual(
    sanitizedCredentials[2].name,
    '__UNMANAGED_HTTP_BASIC_AUTH_1_CREDENTIAL_NAME__',
  );
  assert.strictEqual(
    sanitizedCredentials[2].data.user,
    '__UNMANAGED_HTTP_BASIC_AUTH_1_DATA_USER__',
  );
  assert.strictEqual(
    sanitizedCredentials[2].data.password,
    '__UNMANAGED_HTTP_BASIC_AUTH_1_DATA_PASSWORD__',
  );
  assert.strictEqual(
    sanitizedCredentials[2].data.options.domains[1],
    '__UNMANAGED_HTTP_BASIC_AUTH_1_DATA_OPTIONS_DOMAINS_1__',
  );
  assert.doesNotMatch(sanitizedCredentialText, /Created on UI|ui-user|ui-password/);

  const credentialWithUndeclaredField = JSON.parse(
    fs.readFileSync(decryptedCredentialsPath, 'utf8'),
  );
  credentialWithUndeclaredField[0].data.unmanagedSecret = 'must-not-be-exported';
  fs.writeFileSync(
    decryptedCredentialsPath,
    JSON.stringify(credentialWithUndeclaredField),
  );
  const rejectUndeclaredCredentialField = run(
    [
      'sanitize-credentials',
      '--environment=dev',
      `--input=${decryptedCredentialsPath}`,
      `--output=${rejectedCredentialsPath}`,
    ],
    preflightEnvironment,
  );
  assert.strictEqual(
    rejectUndeclaredCredentialField.status,
    2,
    rejectUndeclaredCredentialField.stderr,
  );
  assert.match(
    rejectUndeclaredCredentialField.stderr,
    /exported credential field is not declared in its template/,
  );
  assert.ok(!fs.existsSync(rejectedCredentialsPath));

  const desired = {
    id: 'test',
    name: 'Test',
    nodes: [{ id: 'node', parameters: {} }],
    connections: {},
    settings: {},
  };
  fs.writeFileSync(desiredPath, JSON.stringify(desired));
  fs.writeFileSync(actualPath, JSON.stringify([{ ...desired, active: true, versionId: 'ignored' }]));

  const equal = run([
    'compare-workflow',
    `--desired=${desiredPath}`,
    `--actual=${actualPath}`,
  ]);
  assert.strictEqual(equal.status, 0, equal.stderr);

  const changed = [{ ...desired, name: 'Changed' }];
  fs.writeFileSync(actualPath, JSON.stringify(changed));
  const different = run([
    'compare-workflow',
    `--desired=${desiredPath}`,
    `--actual=${actualPath}`,
  ]);
  assert.strictEqual(different.status, 1, different.stderr);

  const workflowEnvironment = {
    SMTP_CREDENTIAL_ID: 'private-smtp-id',
    SMTP_CREDENTIAL_NAME: 'Private SMTP',
    SMTP_FROM_EMAIL: 'automation@company.test',
  };
  const render = run(
    [
      'render-workflow',
      '--environment=staging',
      '--file=daily-email.workflow.json',
      `--input=${path.resolve(__dirname, '..', 'n8n-workflows', 'daily-email.workflow.json')}`,
      `--output=${renderedPath}`,
    ],
    workflowEnvironment,
  );
  assert.strictEqual(render.status, 0, render.stderr);
  const rendered = JSON.parse(fs.readFileSync(renderedPath, 'utf8'));
  assert.strictEqual(rendered.active, false);
  assert.match(JSON.stringify(rendered), /private-smtp-id/);
  assert.doesNotMatch(JSON.stringify(rendered), /__SMTP_CREDENTIAL_ID__/);

  const sanitize = run(
    [
      'sanitize-workflow',
      '--environment=staging',
      '--file=daily-email.workflow.json',
      `--input=${renderedPath}`,
      `--output=${sanitizedPath}`,
    ],
    workflowEnvironment,
  );
  assert.strictEqual(sanitize.status, 0, sanitize.stderr);
  const sanitized = JSON.parse(fs.readFileSync(sanitizedPath, 'utf8'));
  assert.match(JSON.stringify(sanitized), /__SMTP_CREDENTIAL_ID__/);
  assert.match(JSON.stringify(sanitized), /__SMTP_CREDENTIAL_NAME__/);

  const verify = run(
    [
      'verify-workflow',
      '--environment=staging',
      '--file=daily-email.workflow.json',
      `--input=${renderedPath}`,
    ],
    workflowEnvironment,
  );
  assert.strictEqual(verify.status, 0, verify.stderr);

  rendered.nodes[0].name = 'Drifted Trigger';
  fs.writeFileSync(renderedPath, JSON.stringify(rendered));
  const drift = run(
    [
      'verify-workflow',
      '--environment=staging',
      '--file=daily-email.workflow.json',
      `--input=${renderedPath}`,
    ],
    workflowEnvironment,
  );
  assert.strictEqual(drift.status, 2, drift.stderr);
  assert.match(drift.stderr, /drifted from Git/);

  console.log('PASS: config-tool tests');
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}

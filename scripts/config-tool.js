#!/usr/bin/env node
'use strict';

/**
 * Standalone helper for:
 * - create-data-tables.sh
 * - import-workflows.sh
 * - import-credentials.sh
 *
 * This file is intentionally not wired into the existing scripts.
 *
 * Commands used by those scripts:
 *   render-datatables
 *   reconcile-datatables
 *   render-credentials
 *   workflow-rows
 *   render-workflow
 *   compare-workflow
 *   workflow-active
 */

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const repoRoot = path.resolve(__dirname, '..');
const paths = {
  workflowManifest: path.join(repoRoot, 'config', 'workflow-manifest.json'),
  credentialManifest: path.join(repoRoot, 'config', 'credential-manifest.json'),
  datatableManifest: path.join(repoRoot, 'config', 'datatable-manifest.json'),
  workflows: path.join(repoRoot, 'n8n-workflows'),
  credentials: path.join(repoRoot, 'n8n-credentials'),
  datatables: path.join(repoRoot, 'n8n-datatables'),
};

const environments = new Set(['dev', 'staging', 'prod']);
const workflowImportPolicies = new Set(['update', 'skip']);
const referenceTypes = new Set(['string', 'boolean', 'integer', 'number', 'json']);
const dataTableColumnTypes = new Set(['string', 'number', 'boolean', 'date']);
const environmentNamePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const identifierPattern = /^[A-Za-z0-9._-]+$/;

function fail(message) {
  throw new Error(message);
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    fail(`${path.relative(repoRoot, filePath)}: ${error.message}`);
  }
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

function validateString(value, location, pattern) {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(`${location} must be a non-empty string.`);
  }
  if (pattern && !pattern.test(value)) {
    fail(`${location} has an invalid value: ${value}`);
  }
}

function validateEnvironmentList(value, location) {
  if (!Array.isArray(value) || value.length === 0) {
    fail(`${location}.environments must be a non-empty array.`);
  }
  const seen = new Set();
  for (const environment of value) {
    if (!environments.has(environment)) {
      fail(`${location}.environments contains unsupported value: ${environment}`);
    }
    if (seen.has(environment)) {
      fail(`${location}.environments contains duplicate value: ${environment}`);
    }
    seen.add(environment);
  }
}

function parseArguments(argv) {
  const command = argv[0] || '';
  const options = {
    environment: process.env.DEPLOY_ENV || 'dev',
    mode: process.env.DATA_TABLE_MODE || 'apply',
    file: '',
    input: '',
    output: '',
    desired: '',
    actual: '',
  };

  for (const argument of argv.slice(1)) {
    const match = argument.match(/^--([a-z-]+)=(.*)$/);
    if (!match) fail(`Unknown argument: ${argument}`);
    const name = match[1].replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (!Object.prototype.hasOwnProperty.call(options, name)) {
      fail(`Unknown option: --${match[1]}`);
    }
    options[name] = match[2];
  }

  if (!environments.has(options.environment)) {
    fail('DEPLOY_ENV must be dev, staging, or prod.');
  }
  return { command, options };
}

function isReference(value) {
  return (
    value !== null &&
    !Array.isArray(value) &&
    typeof value === 'object' &&
    Object.prototype.hasOwnProperty.call(value, '$env')
  );
}

function validateReference(reference, location) {
  validateString(reference.$env, `${location}.$env`, environmentNamePattern);
  if (reference.$type !== undefined && !referenceTypes.has(reference.$type)) {
    fail(`${location} has unsupported type: ${reference.$type}`);
  }
  for (const key of ['$required', '$rejectPlaceholder']) {
    if (reference[key] !== undefined && typeof reference[key] !== 'boolean') {
      fail(`${location}.${key} must be a boolean.`);
    }
  }
  for (const key of ['$min', '$max']) {
    if (reference[key] !== undefined && typeof reference[key] !== 'number') {
      fail(`${location}.${key} must be a number.`);
    }
  }
}

function validateReferences(value, location) {
  if (isReference(value)) {
    validateReference(value, location);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => validateReferences(item, `${location}[${index}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      validateReferences(item, `${location}.${key}`);
    }
  }
}

function placeholderForEnvironment(environmentName) {
  validateString(environmentName, 'environment name', environmentNamePattern);
  return `__${environmentName}__`;
}

function parseBoolean(value, location) {
  if (typeof value === 'boolean') return value;
  if (/^(true|1|yes)$/i.test(String(value))) return true;
  if (/^(false|0|no)$/i.test(String(value))) return false;
  fail(`${location}: expected a boolean.`);
}

function convertReferenceValue(value, reference, location) {
  const type = reference.$type || 'string';
  if (type === 'string') return String(value);
  if (type === 'boolean') return parseBoolean(value, location);
  if (type === 'integer' || type === 'number') {
    const converted = Number(value);
    if (!Number.isFinite(converted) || (type === 'integer' && !Number.isInteger(converted))) {
      fail(`${location}: expected ${type}.`);
    }
    if (reference.$min !== undefined && converted < reference.$min) {
      fail(`${location}: below minimum.`);
    }
    if (reference.$max !== undefined && converted > reference.$max) {
      fail(`${location}: above maximum.`);
    }
    return converted;
  }
  if (type === 'json') {
    try {
      return typeof value === 'string' ? JSON.parse(value) : value;
    } catch (error) {
      fail(`${location}: invalid JSON: ${error.message}`);
    }
  }
  return value;
}

function isPlaceholder(value, reference = {}) {
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  const explicit = (reference.$placeholderValues || []).map((item) =>
    String(item).toLowerCase(),
  );
  return (
    explicit.includes(normalized) ||
    normalized.startsWith('replace-with-') ||
    normalized.startsWith('change-me') ||
    normalized.endsWith('@example.com') ||
    /(^|\.)example\.(com|org|net)$/.test(normalized)
  );
}

function resolveReference(reference, location, allowPlaceholders) {
  validateReference(reference, location);
  const hasEnvironmentValue =
    Object.prototype.hasOwnProperty.call(process.env, reference.$env) &&
    process.env[reference.$env] !== '';
  const hasDefault = Object.prototype.hasOwnProperty.call(reference, '$default');

  if (!hasEnvironmentValue && !hasDefault) {
    if (reference.$required === true) fail(`${location}: missing ${reference.$env}.`);
    return undefined;
  }

  const rawValue = hasEnvironmentValue ? process.env[reference.$env] : reference.$default;
  const value = convertReferenceValue(rawValue, reference, location);
  if (
    reference.$rejectPlaceholder === true &&
    !allowPlaceholders &&
    isPlaceholder(value, reference)
  ) {
    fail(`${location}: ${reference.$env} contains a placeholder value.`);
  }
  return value;
}

function resolveValue(value, location, allowPlaceholders) {
  if (isReference(value)) return resolveReference(value, location, allowPlaceholders);
  if (Array.isArray(value)) {
    return value
      .map((item, index) => resolveValue(item, `${location}[${index}]`, allowPlaceholders))
      .filter((item) => item !== undefined);
  }
  if (value !== null && typeof value === 'object') {
    const output = {};
    for (const [key, item] of Object.entries(value)) {
      const resolved = resolveValue(item, `${location}.${key}`, allowPlaceholders);
      if (resolved !== undefined) output[key] = resolved;
    }
    return output;
  }
  return value;
}

function resolveBooleanSetting(reference, location, defaultValue) {
  if (reference === undefined) return defaultValue;
  const resolved = resolveValue(reference, location, false);
  return resolved === undefined ? defaultValue : parseBoolean(resolved, location);
}

function loadCredentialDefinitions(manifest) {
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.credentials)) {
    fail('credential-manifest.json must use schemaVersion 1 and contain credentials.');
  }

  const definitions = new Map();
  manifest.credentials.forEach((entry, index) => {
    const location = `credential-manifest.credentials[${index}]`;
    for (const field of ['key', 'type', 'file']) {
      validateString(entry[field], `${location}.${field}`);
    }
    validateEnvironmentList(entry.environments, location);
    if (definitions.has(entry.key)) fail(`${location}.key is duplicated: ${entry.key}`);

    const filePath = path.join(paths.credentials, entry.file);
    const template = readJson(filePath);
    if (template.schemaVersion !== 1) fail(`${entry.file}: schemaVersion must be 1.`);
    if (template.type !== entry.type) fail(`${entry.file}: type does not match manifest.`);
    if (!isReference(template.id) || !isReference(template.name)) {
      fail(`${entry.file}: id and name must be environment references.`);
    }
    if (!template.data || Array.isArray(template.data) || typeof template.data !== 'object') {
      fail(`${entry.file}: data must be an object.`);
    }
    validateReferences(template, entry.file);
    definitions.set(entry.key, {
      ...entry,
      template,
      idEnvironment: template.id.$env,
      nameEnvironment: template.name.$env,
    });
  });
  return definitions;
}

function loadDataTableDefinitions(manifest) {
  if (manifest.schemaVersion !== 2 || !Array.isArray(manifest.tables)) {
    fail('datatable-manifest.json must use schemaVersion 2 and contain tables.');
  }

  const definitions = [];
  const keys = new Set();
  const names = new Set();
  manifest.tables.forEach((entry, index) => {
    const location = `datatable-manifest.tables[${index}]`;
    validateString(entry.key, `${location}.key`);
    validateString(entry.file, `${location}.file`);
    validateEnvironmentList(entry.environments, location);
    if (keys.has(entry.key)) fail(`${location}.key is duplicated: ${entry.key}`);
    keys.add(entry.key);

    const table = readJson(path.join(paths.datatables, entry.file));
    if (table.schemaVersion !== 1) fail(`${entry.file}: schemaVersion must be 1.`);
    validateString(table.name, `${entry.file}.name`);
    const normalizedName = table.name.toLowerCase();
    if (names.has(normalizedName)) fail(`${entry.file}: duplicate table name ${table.name}.`);
    names.add(normalizedName);
    if (!Array.isArray(table.columns) || table.columns.length === 0) {
      fail(`${entry.file}: columns must be a non-empty array.`);
    }
    const columnNames = new Set();
    table.columns.forEach((column, columnIndex) => {
      const columnLocation = `${entry.file}.columns[${columnIndex}]`;
      validateString(column.name, `${columnLocation}.name`);
      if (!dataTableColumnTypes.has(column.type)) {
        fail(`${columnLocation}.type is unsupported: ${column.type}`);
      }
      const normalizedColumnName = column.name.toLowerCase();
      if (columnNames.has(normalizedColumnName)) {
        fail(`${columnLocation}.name is duplicated.`);
      }
      columnNames.add(normalizedColumnName);
    });
    if (table.projectIdEnv !== undefined) {
      validateString(table.projectIdEnv, `${entry.file}.projectIdEnv`, environmentNamePattern);
    }
    definitions.push({ ...entry, table });
  });
  return definitions;
}

function loadWorkflowDefinitions(manifest, credentialDefinitions) {
  if (manifest.schemaVersion !== 3 || !Array.isArray(manifest.workflows)) {
    fail('workflow-manifest.json must use schemaVersion 3 and contain workflows.');
  }

  const definitions = new Map();
  const ids = new Set();
  manifest.workflows.forEach((entry, index) => {
    const location = `workflow-manifest.workflows[${index}]`;
    validateString(entry.id, `${location}.id`, identifierPattern);
    validateString(entry.name, `${location}.name`);
    validateString(entry.file, `${location}.file`);
    validateEnvironmentList(entry.environments, location);
    if (ids.has(entry.id)) fail(`${location}.id is duplicated: ${entry.id}`);
    if (definitions.has(entry.file)) fail(`${location}.file is duplicated: ${entry.file}`);
    ids.add(entry.id);

    const workflow = readJson(path.join(paths.workflows, entry.file));
    if (workflow.id !== entry.id || workflow.name !== entry.name) {
      fail(`${entry.file}: id/name does not match workflow-manifest.json.`);
    }
    if (!Array.isArray(workflow.nodes)) fail(`${entry.file}: nodes must be an array.`);

    const mappings = new Map();
    for (const environmentName of entry.variables || []) {
      validateString(environmentName, `${location}.variables`, environmentNamePattern);
      mappings.set(placeholderForEnvironment(environmentName), environmentName);
    }
    for (const credentialKey of entry.credentials || []) {
      const credential = credentialDefinitions.get(credentialKey);
      if (!credential) fail(`${location}: unmanaged credential ${credentialKey}.`);
      mappings.set(
        placeholderForEnvironment(credential.idEnvironment),
        credential.idEnvironment,
      );
      mappings.set(
        placeholderForEnvironment(credential.nameEnvironment),
        credential.nameEnvironment,
      );
    }

    for (const environment of entry.environments) {
      if (typeof entry.activeByEnvironment?.[environment] !== 'boolean') {
        fail(`${location}.activeByEnvironment.${environment} must be a boolean.`);
      }
      if (!workflowImportPolicies.has(entry.importPolicyByEnvironment?.[environment])) {
        fail(`${location}.importPolicyByEnvironment.${environment} must be update or skip.`);
      }
    }

    definitions.set(entry.file, { ...entry, workflow, mappings });
  });
  return definitions;
}

function loadConfiguration() {
  const credentialDefinitions = loadCredentialDefinitions(readJson(paths.credentialManifest));
  const tableDefinitions = loadDataTableDefinitions(readJson(paths.datatableManifest));
  const workflowDefinitions = loadWorkflowDefinitions(
    readJson(paths.workflowManifest),
    credentialDefinitions,
  );
  return { credentialDefinitions, tableDefinitions, workflowDefinitions };
}

function selectedWorkflows(config, environment) {
  return [...config.workflowDefinitions.values()].filter((workflow) =>
    workflow.environments.includes(environment),
  );
}

function selectedDataTables(config, environment) {
  return config.tableDefinitions.filter((table) => table.environments.includes(environment));
}

function selectedCredentials(config, environment, includeData) {
  const requiredKeys = new Set(
    selectedWorkflows(config, environment).flatMap((workflow) => workflow.credentials || []),
  );
  const selected = [];

  for (const definition of config.credentialDefinitions.values()) {
    if (!definition.environments.includes(environment)) continue;
    const enabled = resolveBooleanSetting(
      definition.template.enabled,
      `${definition.file}.enabled`,
      true,
    );
    if (!enabled) {
      if (requiredKeys.has(definition.key)) {
        fail(`${definition.key} is disabled but required in ${environment}.`);
      }
      continue;
    }

    const allowPlaceholders = resolveBooleanSetting(
      definition.template.allowPlaceholders,
      `${definition.file}.allowPlaceholders`,
      false,
    );
    const credential = {
      id: resolveValue(definition.template.id, `${definition.file}.id`, allowPlaceholders),
      name: resolveValue(
        definition.template.name,
        `${definition.file}.name`,
        allowPlaceholders,
      ),
      type: definition.type,
    };
    if (includeData) {
      credential.data = resolveValue(
        definition.template.data,
        `${definition.file}.data`,
        allowPlaceholders,
      );
    }
    selected.push({ definition, credential });
  }
  return selected;
}

function renderWorkflowValue(value, mappings) {
  if (typeof value === 'string' && mappings.has(value)) {
    const environmentName = mappings.get(value);
    const resolved = process.env[environmentName];
    if (!resolved || isPlaceholder(resolved)) fail(`Missing or placeholder ${environmentName}.`);
    return resolved;
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderWorkflowValue(item, mappings));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        renderWorkflowValue(item, mappings),
      ]),
    );
  }
  return value;
}

function normalizeManagedWorkflow(workflow) {
  const managedKeys = [
    'id',
    'name',
    'nodes',
    'connections',
    'settings',
    'staticData',
    'pinData',
    'tags',
  ];
  return Object.fromEntries(
    managedKeys
      .filter((key) => Object.prototype.hasOwnProperty.call(workflow, key))
      .map((key) => [key, workflow[key]]),
  );
}

function projectActual(desired, actual) {
  if (Array.isArray(desired)) {
    if (!Array.isArray(actual) || desired.length !== actual.length) return actual;
    return desired.map((item, index) => projectActual(item, actual[index]));
  }
  if (desired !== null && typeof desired === 'object') {
    if (actual === null || Array.isArray(actual) || typeof actual !== 'object') return actual;
    return Object.fromEntries(
      Object.keys(desired)
        .sort()
        .map((key) => [key, projectActual(desired[key], actual[key])]),
    );
  }
  return actual;
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function renderDataTables(config, environment) {
  const tables = selectedDataTables(config, environment).map(({ key, table }) => ({
    key,
    name: table.name,
    columns: table.columns,
    ...(table.projectIdEnv ? { projectIdEnv: table.projectIdEnv } : {}),
  }));
  if (tables.length === 0) fail(`No Data Tables selected for ${environment}.`);
  return { schemaVersion: 1, tables };
}

function validateRenderedDataTables(configuration) {
  if (configuration.schemaVersion !== 1) {
    fail('Rendered Data Table schemaVersion must be 1.');
  }
  if (!Array.isArray(configuration.tables) || configuration.tables.length === 0) {
    fail('Rendered Data Table configuration must contain tables.');
  }
}

async function reconcileDataTables(configuration, environment, mode) {
  if (!['apply', 'verify'].includes(mode)) {
    fail('DATA_TABLE_MODE must be apply or verify.');
  }
  validateRenderedDataTables(configuration);

  const requireFromN8n = createRequire('/usr/local/lib/node_modules/n8n/package.json');
  const { Container } = requireFromN8n('@n8n/di');
  const { ProjectRepository, UserRepository } = requireFromN8n('@n8n/db');
  const { BaseCommand } = requireFromN8n('./dist/commands/base-command');
  const {
    DataTableService,
  } = requireFromN8n('./dist/modules/data-table/data-table.service');

  class ReconcileDataTablesCommand extends BaseCommand {
    async resolveDefaultProjectId() {
      const configuredProjectId = process.env.N8N_IMPORT_PROJECT_ID?.trim();
      const projects = Container.get(ProjectRepository);
      if (configuredProjectId) {
        const project = await projects.findOneBy({ id: configuredProjectId });
        if (!project) fail('N8N_IMPORT_PROJECT_ID does not exist.');
        return project.id;
      }

      const owner = await Container.get(UserRepository)
        .buildUserQuery({ filter: { isOwner: true }, skip: 0, take: 1 })
        .getOne();
      if (!owner) {
        fail('Complete n8n owner setup or configure N8N_IMPORT_PROJECT_ID.');
      }
      return (await projects.getPersonalProjectForUserOrFail(owner.id)).id;
    }

    async resolveProjectId(defaultProjectId, table) {
      if (!table.projectIdEnv) return defaultProjectId;
      const projectId = process.env[table.projectIdEnv]?.trim();
      if (!projectId) fail(`Missing ${table.projectIdEnv} for Data Table ${table.name}.`);
      const project = await Container.get(ProjectRepository).findOneBy({ id: projectId });
      if (!project) fail(`Project for Data Table ${table.name} does not exist.`);
      return project.id;
    }

    async reconcileTable(service, defaultProjectId, table) {
      const projectId = await this.resolveProjectId(defaultProjectId, table);
      const result = await service.getManyAndCount({
        filter: { name: table.name, projectId },
        skip: 0,
        take: 100,
      });
      const matches = result.data.filter(
        (candidate) => candidate.name.toLowerCase() === table.name.toLowerCase(),
      );
      if (matches.length > 1) {
        fail(`Multiple Data Tables named ${table.name} exist in the target project.`);
      }
      if (matches.length === 0) {
        if (mode === 'verify') fail(`Data Table is missing: ${table.name}`);
        await service.createDataTable(projectId, {
          name: table.name,
          columns: table.columns,
        });
        console.log(`Created Data Table: ${table.name}`);
        return;
      }

      const existing = matches[0];
      const columns = await service.getColumns(existing.id, projectId);
      const existingByName = new Map(
        columns.map((column) => [column.name.toLowerCase(), column]),
      );
      for (const column of table.columns) {
        const current = existingByName.get(column.name.toLowerCase());
        if (!current) {
          if (mode === 'verify') {
            fail(`Data Table column is missing: ${table.name}.${column.name}`);
          }
          await service.addColumn(existing.id, projectId, column);
          console.log(`Added Data Table column: ${table.name}.${column.name}`);
        } else if (current.type !== column.type) {
          fail(
            `Data Table column type mismatch: ${table.name}.${column.name} ` +
              `(actual=${current.type}, expected=${column.type}).`,
          );
        }
      }
      console.log(`Verified Data Table: ${table.name}`);
    }

    async run() {
      const defaultProjectId = await this.resolveDefaultProjectId();
      const service = Container.get(DataTableService);
      for (const table of configuration.tables) {
        await this.reconcileTable(service, defaultProjectId, table);
      }
      console.log(
        `Data Tables ${mode === 'apply' ? 'applied' : 'verified'} for ${environment}: ` +
          `${configuration.tables.length} table(s).`,
      );
    }
  }

  const command = new ReconcileDataTablesCommand();
  let initialized = false;
  try {
    await command.moduleRegistry.loadModules();
    await command.init();
    initialized = true;
    await command.run();
  } finally {
    if (initialized) await command.dbConnection.close();
  }
}

function findWorkflow(config, file) {
  const workflow = config.workflowDefinitions.get(file);
  if (!workflow) fail(`Workflow is not declared: ${file}`);
  return workflow;
}

async function main() {
  const { command, options } = parseArguments(process.argv.slice(2));
  const config = loadConfiguration();

  if (command === 'render-datatables') {
    if (!options.output) fail('--output is required.');
    const configuration = renderDataTables(config, options.environment);
    writeJson(options.output, configuration);
    console.log(`Rendered ${configuration.tables.length} Data Table schema(s).`);
    return;
  }

  if (command === 'reconcile-datatables') {
    await reconcileDataTables(
      renderDataTables(config, options.environment),
      options.environment,
      options.mode,
    );
    return;
  }

  if (command === 'render-credentials') {
    if (!options.output) fail('--output is required.');
    const credentials = selectedCredentials(config, options.environment, true).map(
      ({ credential }) => credential,
    );
    if (credentials.length === 0) {
      fail(`No credentials selected for ${options.environment}.`);
    }
    writeJson(options.output, credentials);
    console.log(`Rendered ${credentials.length} credential(s).`);
    return;
  }

  if (command === 'workflow-rows') {
    for (const workflow of selectedWorkflows(config, options.environment)) {
      process.stdout.write(
        [
          workflow.id,
          workflow.name,
          workflow.file,
          String(workflow.activeByEnvironment[options.environment]),
          workflow.importPolicyByEnvironment[options.environment],
        ].join('\t') + '\n',
      );
    }
    return;
  }

  if (command === 'render-workflow') {
    if (!options.file || !options.input || !options.output) {
      fail('--file, --input and --output are required.');
    }
    const workflow = findWorkflow(config, options.file);
    writeJson(
      options.output,
      renderWorkflowValue(readJson(options.input), workflow.mappings),
    );
    return;
  }

  if (command === 'compare-workflow') {
    if (!options.desired || !options.actual) fail('--desired and --actual are required.');
    const desired = normalizeManagedWorkflow(readJson(options.desired));
    const actualRaw = readJson(options.actual);
    const actual = Array.isArray(actualRaw) ? actualRaw[0] : actualRaw;
    const projected = projectActual(desired, actual);
    if (stableStringify(desired) !== stableStringify(projected)) process.exitCode = 1;
    return;
  }

  if (command === 'workflow-active') {
    if (!options.actual) fail('--actual is required.');
    const raw = readJson(options.actual);
    const workflow = Array.isArray(raw) ? raw[0] : raw;
    process.stdout.write(workflow.active === true ? 'true\n' : 'false\n');
    return;
  }

  fail(`Unsupported command: ${command}`);
}

main().catch((error) => {
  console.error(`FAIL: ${error.message}`);
  process.exitCode = 2;
});

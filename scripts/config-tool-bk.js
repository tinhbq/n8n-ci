#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const paths = {
  workflowManifest: path.join(repoRoot, 'config', 'workflow-manifest.json'),
  credentialManifest: path.join(repoRoot, 'config', 'credential-manifest.json'),
  datatableManifest: path.join(repoRoot, 'config', 'datatable-manifest.json'),
  workflows: path.join(repoRoot, 'n8n-workflows'),
  credentials: path.join(repoRoot, 'n8n-credentials'),
  credentialTemplates: path.join(repoRoot, 'n8n-credentials', 'templates'),
  datatables: path.join(repoRoot, 'n8n-datatables'),
  compose: path.join(repoRoot, 'docker-compose.yml'),
};
const environments = ['dev', 'staging', 'prod'];
const envNamePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const identifierPattern = /^[A-Za-z0-9._-]+$/;
const credentialReferenceKeys = new Set([
  '$env',
  '$type',
  '$default',
  '$required',
  '$rejectPlaceholder',
  '$placeholderValues',
  '$min',
  '$max',
]);
const supportedValueTypes = new Set(['string', 'number', 'integer', 'boolean', 'json']);
const supportedColumnTypes = new Set(['string', 'number', 'boolean', 'date']);
const supportedWorkflowImportPolicies = new Set(['update', 'skip']);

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
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}

function parseArguments(argv) {
  const command = argv[0] || 'validate';
  const options = {
    environment: process.env.DEPLOY_ENV || 'dev',
    file: '',
    input: '',
    output: '',
    desired: '',
    actual: '',
    type: '',
    idEnv: '',
    nameEnv: '',
  };

  for (const argument of argv.slice(1)) {
    const match = argument.match(/^--([a-z-]+)=(.*)$/);
    if (!match) fail(`Unknown argument: ${argument}`);
    const optionName = match[1].replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (!Object.prototype.hasOwnProperty.call(options, optionName)) {
      fail(`Unknown option: --${match[1]}`);
    }
    options[optionName] = match[2];
  }

  if (!environments.includes(options.environment)) {
    fail(`DEPLOY_ENV must be one of: ${environments.join(', ')}.`);
  }
  return { command, options };
}

function validateEnvironmentList(value, location) {
  if (!Array.isArray(value) || value.length === 0) {
    fail(`${location}.environments must be a non-empty array.`);
  }
  const seen = new Set();
  for (const environment of value) {
    if (!environments.includes(environment)) {
      fail(`${location}.environments contains unsupported value: ${environment}`);
    }
    if (seen.has(environment)) {
      fail(`${location}.environments contains duplicate value: ${environment}`);
    }
    seen.add(environment);
  }
}

function validateString(value, location, pattern) {
  if (typeof value !== 'string' || value.length === 0) {
    fail(`${location} must be a non-empty string.`);
  }
  if (pattern && !pattern.test(value)) {
    fail(`${location} has an invalid value: ${value}`);
  }
}

function placeholderForEnvironment(environmentName) {
  validateString(environmentName, 'environment name', envNamePattern);
  return `__${environmentName}__`;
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
  for (const key of Object.keys(reference)) {
    if (!credentialReferenceKeys.has(key)) {
      fail(`${location}: unsupported reference option ${key}.`);
    }
  }
  validateString(reference.$env, `${location}.$env`, envNamePattern);
  if (reference.$type !== undefined && !supportedValueTypes.has(reference.$type)) {
    fail(`${location} has unsupported type: ${reference.$type}`);
  }
  for (const key of ['$required', '$rejectPlaceholder']) {
    if (reference[key] !== undefined && typeof reference[key] !== 'boolean') {
      fail(`${location}.${key} must be a boolean.`);
    }
  }
  if (
    reference.$placeholderValues !== undefined &&
    (!Array.isArray(reference.$placeholderValues) ||
      reference.$placeholderValues.some((item) => typeof item !== 'string'))
  ) {
    fail(`${location}.$placeholderValues must be an array of strings.`);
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

function loadConfiguration() {
  const workflowManifest = readJson(paths.workflowManifest);
  const credentialManifest = readJson(paths.credentialManifest);
  const datatableManifest = readJson(paths.datatableManifest);

  if (workflowManifest.schemaVersion !== 3) fail('workflow-manifest schemaVersion must be 3.');
  if (credentialManifest.schemaVersion !== 1) fail('credential-manifest schemaVersion must be 1.');
  if (datatableManifest.schemaVersion !== 2) fail('datatable-manifest schemaVersion must be 2.');
  if (!Array.isArray(workflowManifest.workflows) || workflowManifest.workflows.length === 0) {
    fail('workflow-manifest must contain workflows.');
  }
  if (!Array.isArray(credentialManifest.credentials)) {
    fail('credential-manifest credentials must be an array.');
  }
  if (!Array.isArray(datatableManifest.tables) || datatableManifest.tables.length === 0) {
    fail('datatable-manifest must contain tables.');
  }

  if (!fs.existsSync(paths.credentialTemplates)) {
    fail('n8n-credentials/templates directory is missing.');
  }
  const credentialTemplateFiles = fs
    .readdirSync(paths.credentialTemplates)
    .filter((file) => file.endsWith('.credential.template.json'))
    .sort();
  if (credentialTemplateFiles.length === 0) {
    fail('n8n-credentials/templates must contain credential templates.');
  }
  for (const file of credentialTemplateFiles) {
    const template = readJson(path.join(paths.credentialTemplates, file));
    if (template.schemaVersion !== 1) fail(`${file}: schemaVersion must be 1.`);
    validateString(template.type, `${file}.type`);
    if (!isReference(template.id) || !isReference(template.name)) {
      fail(`${file}: id and name must be environment references.`);
    }
    if (!template.data || Array.isArray(template.data) || typeof template.data !== 'object') {
      fail(`${file}: data must be an object.`);
    }
    validateReferences(template, `templates/${file}`);
  }

  const credentialDefinitions = new Map();
  const credentialIds = new Set();
  const credentialNames = new Set();

  credentialManifest.credentials.forEach((entry, index) => {
    const location = `credential-manifest.credentials[${index}]`;
    for (const field of ['key', 'type', 'file']) validateString(entry[field], `${location}.${field}`);
    validateEnvironmentList(entry.environments, location);
    if (credentialDefinitions.has(entry.key)) fail(`${location}.key is duplicated: ${entry.key}`);

    const filePath = path.join(paths.credentials, entry.file);
    if (!fs.existsSync(filePath)) fail(`${location}.file does not exist: ${entry.file}`);
    const template = readJson(filePath);
    if (template.schemaVersion !== 1) fail(`${entry.file}: schemaVersion must be 1.`);
    if (template.type !== entry.type) fail(`${entry.file}: type does not match credential-manifest.`);
    if (!isReference(template.id) || !isReference(template.name)) {
      fail(`${entry.file}: id and name must be environment references.`);
    }
    validateReferences(template, entry.file);

    const idEnv = template.id.$env;
    const nameEnv = template.name.$env;
    if (credentialIds.has(idEnv)) fail(`${entry.file}: credential ID environment is duplicated.`);
    if (credentialNames.has(nameEnv)) fail(`${entry.file}: credential name environment is duplicated.`);
    credentialIds.add(idEnv);
    credentialNames.add(nameEnv);
    credentialDefinitions.set(entry.key, { ...entry, template, filePath, idEnv, nameEnv });
  });

  const tableDefinitions = new Map();
  const tableKeys = new Set();
  const tableFiles = new Set();
  datatableManifest.tables.forEach((entry, index) => {
    const location = `datatable-manifest.tables[${index}]`;
    validateString(entry.key, `${location}.key`);
    validateString(entry.file, `${location}.file`);
    validateEnvironmentList(entry.environments, location);
    if (tableKeys.has(entry.key)) fail(`${location}.key is duplicated: ${entry.key}`);
    if (tableFiles.has(entry.file)) fail(`${location}.file is duplicated: ${entry.file}`);
    tableKeys.add(entry.key);
    tableFiles.add(entry.file);

    const filePath = path.join(paths.datatables, entry.file);
    if (!fs.existsSync(filePath)) fail(`${location}.file does not exist: ${entry.file}`);
    const table = readJson(filePath);
    const tableLocation = `n8n-datatables/${entry.file}`;
    if (table.schemaVersion !== 1) fail(`${entry.file}: schemaVersion must be 1.`);
    validateString(table.name, `${tableLocation}.name`);
    const normalizedName = table.name.toLowerCase();
    if (tableDefinitions.has(normalizedName)) {
      fail(`${tableLocation}.name is duplicated: ${table.name}`);
    }
    if (!Array.isArray(table.columns) || table.columns.length === 0) {
      fail(`${tableLocation}.columns must be a non-empty array.`);
    }
    const columns = new Set();
    table.columns.forEach((column, columnIndex) => {
      const columnLocation = `${tableLocation}.columns[${columnIndex}]`;
      validateString(column.name, `${columnLocation}.name`);
      if (!supportedColumnTypes.has(column.type)) {
        fail(`${columnLocation}.type is unsupported: ${column.type}`);
      }
      const normalizedColumn = column.name.toLowerCase();
      if (columns.has(normalizedColumn)) fail(`${columnLocation}.name is duplicated.`);
      columns.add(normalizedColumn);
    });
    if (table.projectIdEnv !== undefined) {
      validateString(table.projectIdEnv, `${tableLocation}.projectIdEnv`, envNamePattern);
    }
    tableDefinitions.set(normalizedName, { ...entry, table, filePath });
  });

  const workflowIds = new Set();
  const workflowNames = new Set();
  const workflowFiles = new Set();
  const workflowDefinitions = new Map();

  workflowManifest.workflows.forEach((entry, index) => {
    const location = `workflow-manifest.workflows[${index}]`;
    validateString(entry.id, `${location}.id`, identifierPattern);
    validateString(entry.name, `${location}.name`);
    validateString(entry.file, `${location}.file`);
    validateEnvironmentList(entry.environments, location);
    if (workflowIds.has(entry.id)) fail(`${location}.id is duplicated: ${entry.id}`);
    if (workflowNames.has(entry.name)) fail(`${location}.name is duplicated: ${entry.name}`);
    if (workflowFiles.has(entry.file)) fail(`${location}.file is duplicated: ${entry.file}`);
    workflowIds.add(entry.id);
    workflowNames.add(entry.name);
    workflowFiles.add(entry.file);

    if (
      !entry.activeByEnvironment ||
      Array.isArray(entry.activeByEnvironment) ||
      typeof entry.activeByEnvironment !== 'object'
    ) {
      fail(`${location}.activeByEnvironment must be an object.`);
    }
    for (const environment of entry.environments) {
      if (typeof entry.activeByEnvironment[environment] !== 'boolean') {
        fail(`${location}.activeByEnvironment.${environment} must be a boolean.`);
      }
    }
    if (
      !entry.importPolicyByEnvironment ||
      Array.isArray(entry.importPolicyByEnvironment) ||
      typeof entry.importPolicyByEnvironment !== 'object'
    ) {
      fail(`${location}.importPolicyByEnvironment must be an object.`);
    }
    for (const environment of entry.environments) {
      const policy = entry.importPolicyByEnvironment[environment];
      if (!supportedWorkflowImportPolicies.has(policy)) {
        fail(
          `${location}.importPolicyByEnvironment.${environment} must be update or skip.`,
        );
      }
    }

    const filePath = path.join(paths.workflows, entry.file);
    if (!fs.existsSync(filePath)) fail(`${location}.file does not exist: ${entry.file}`);
    const workflow = readJson(filePath);
    if (workflow.id !== entry.id || workflow.name !== entry.name) {
      fail(`${entry.file}: id/name does not match workflow-manifest.`);
    }
    if (!Array.isArray(workflow.nodes) || workflow.nodes.length === 0) {
      fail(`${entry.file}: nodes must be a non-empty array.`);
    }

    if (entry.credentials !== undefined && !Array.isArray(entry.credentials)) {
      fail(`${location}.credentials must be an array of credential keys.`);
    }
    if (entry.variables !== undefined && !Array.isArray(entry.variables)) {
      fail(`${location}.variables must be an array of environment names.`);
    }
    const credentialKeys = entry.credentials || [];
    const declaredPairs = new Set();
    const mappings = new Map();
    const variableEnvironments = Array.isArray(entry.variables) ? entry.variables : [];
    variableEnvironments.forEach((environmentName, variableIndex) => {
      const variableLocation = `${location}.variables[${variableIndex}]`;
      validateString(environmentName, variableLocation, envNamePattern);
      const placeholder = placeholderForEnvironment(environmentName);
      if (mappings.has(placeholder)) {
        fail(`${variableLocation} is duplicated.`);
      }
      mappings.set(placeholder, environmentName);
    });
    const declaredCredentialKeys = new Set();
    credentialKeys.forEach((credentialKey, credentialIndex) => {
      const credentialLocation = `${location}.credentials[${credentialIndex}]`;
      validateString(credentialKey, credentialLocation);
      if (declaredCredentialKeys.has(credentialKey)) {
        fail(`${credentialLocation} is duplicated: ${credentialKey}`);
      }
      declaredCredentialKeys.add(credentialKey);
      const definition = credentialDefinitions.get(credentialKey);
      if (!definition) fail(`${credentialLocation} is unmanaged: ${credentialKey}`);
      for (const environment of entry.environments) {
        if (!definition.environments.includes(environment)) {
          fail(`${credentialLocation} is unavailable in environment ${environment}.`);
        }
      }
      const credentialPlaceholders = {};
      for (const [field, environmentName] of [
        ['id', definition.idEnv],
        ['name', definition.nameEnv],
      ]) {
        const placeholder = placeholderForEnvironment(environmentName);
        if (mappings.has(placeholder)) {
          fail(`${credentialLocation} resolves duplicate placeholder ${placeholder}.`);
        }
        mappings.set(placeholder, environmentName);
        credentialPlaceholders[field] = placeholder;
      }
      declaredPairs.add(
        `${definition.type}\0${credentialPlaceholders.id}\0${credentialPlaceholders.name}`,
      );
    });

    const usedPairs = new Set();
    for (const node of workflow.nodes) {
      for (const [type, reference] of Object.entries(node.credentials || {})) {
        const pair = `${type}\0${reference.id}\0${reference.name}`;
        if (!declaredPairs.has(pair)) {
          fail(`${entry.file}: node "${node.name}" has an undeclared credential reference.`);
        }
        usedPairs.add(pair);
      }

      const dataTableId = node.parameters?.dataTableId;
      if (node.type === 'n8n-nodes-base.dataTable' && dataTableId?.mode === 'name') {
        const definition = tableDefinitions.get(String(dataTableId.value).toLowerCase());
        if (!definition) fail(`${entry.file}: unmanaged Data Table ${dataTableId.value}.`);
        for (const environment of entry.environments) {
          if (!definition.environments.includes(environment)) {
            fail(
              `${entry.file}: Data Table ${definition.table.name} is unavailable in ${environment}.`,
            );
          }
        }
      }
    }
    for (const pair of declaredPairs) {
      if (!usedPairs.has(pair)) fail(`${entry.file}: declared credential is unused.`);
    }
    const serializedWorkflow = JSON.stringify(workflow);
    for (const environmentName of variableEnvironments) {
      const placeholder = placeholderForEnvironment(environmentName);
      if (!serializedWorkflow.includes(JSON.stringify(placeholder))) {
        fail(`${entry.file}: declared variable ${environmentName} is unused.`);
      }
    }
    const workflowPlaceholders = new Set(
      serializedWorkflow.match(/__[A-Z][A-Z0-9_]*__/g) || [],
    );
    for (const placeholder of workflowPlaceholders) {
      if (!mappings.has(placeholder)) {
        fail(
          `${entry.file}: placeholder ${placeholder} is not declared by variables or credentials.`,
        );
      }
    }

    workflowDefinitions.set(entry.file, { ...entry, workflow, filePath, mappings });
  });

  const compose = fs.readFileSync(paths.compose, 'utf8');
  const n8nImage = compose.match(/image:\s*n8nio\/n8n:(\d+\.\d+\.\d+)\s*$/m);
  const runnerImage = compose.match(/image:\s*n8nio\/runners:(\d+\.\d+\.\d+)\s*$/m);
  const postgresImage = compose.match(/image:\s*postgres:(\d+\.\d+-alpine)\s*$/m);
  if (!n8nImage || !runnerImage || !postgresImage) {
    fail('docker-compose.yml must pin exact n8n, runner, and PostgreSQL patch versions.');
  }
  if (n8nImage[1] !== runnerImage[1]) {
    fail('n8n and task runner image versions must match.');
  }

  return {
    workflowManifest,
    credentialManifest,
    datatableManifest,
    workflowDefinitions,
    credentialDefinitions,
    tableDefinitions,
  };
}

function parseBoolean(value, location) {
  if (typeof value === 'boolean') return value;
  if (/^(true|1|yes)$/i.test(String(value))) return true;
  if (/^(false|0|no)$/i.test(String(value))) return false;
  fail(`${location}: expected a boolean.`);
}

function convertValue(value, reference, location) {
  const type = reference.$type || 'string';
  if (type === 'string') return String(value);
  if (type === 'boolean') return parseBoolean(value, location);
  if (type === 'number' || type === 'integer') {
    const converted = Number(value);
    if (!Number.isFinite(converted) || (type === 'integer' && !Number.isInteger(converted))) {
      fail(`${location}: expected ${type}.`);
    }
    if (reference.$min !== undefined && converted < reference.$min) fail(`${location}: below minimum.`);
    if (reference.$max !== undefined && converted > reference.$max) fail(`${location}: above maximum.`);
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
  const explicit = (reference.$placeholderValues || []).map((item) => item.toLowerCase());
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
  const hasValue =
    Object.prototype.hasOwnProperty.call(process.env, reference.$env) &&
    process.env[reference.$env] !== '';
  const hasDefault = Object.prototype.hasOwnProperty.call(reference, '$default');
  if (!hasValue && !hasDefault) {
    if (reference.$required === true) fail(`${location}: missing ${reference.$env}.`);
    return undefined;
  }
  const raw = hasValue ? process.env[reference.$env] : reference.$default;
  const converted = convertValue(raw, reference, location);
  if (reference.$rejectPlaceholder && isPlaceholder(converted, reference) && !allowPlaceholders) {
    fail(`${location}: ${reference.$env} contains a placeholder value.`);
  }
  return converted;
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

function resolveBooleanSetting(value, location, defaultValue) {
  if (value === undefined) return defaultValue;
  const resolved = resolveValue(value, location, false);
  return resolved === undefined ? defaultValue : parseBoolean(resolved, location);
}

function replaceCredentialEnvironmentReferences(template, actual, location) {
  if (isReference(template)) {
    if (actual === undefined) return undefined;
    return placeholderForEnvironment(template.$env);
  }
  if (Array.isArray(template)) {
    if (!Array.isArray(actual)) fail(`${location}: expected an array.`);
    if (actual.length > template.length) {
      fail(`${location}: exported credential contains undeclared array entries.`);
    }
    return actual.map((item, index) =>
      replaceCredentialEnvironmentReferences(template[index], item, `${location}[${index}]`),
    );
  }
  if (template !== null && typeof template === 'object') {
    if (actual === null || Array.isArray(actual) || typeof actual !== 'object') {
      fail(`${location}: expected an object.`);
    }
    const output = {};
    for (const [key, value] of Object.entries(actual)) {
      if (!Object.prototype.hasOwnProperty.call(template, key)) {
        fail(`${location}.${key}: exported credential field is not declared in its template.`);
      }
      output[key] = replaceCredentialEnvironmentReferences(
        template[key],
        value,
        `${location}.${key}`,
      );
    }
    return output;
  }
  return actual;
}

function environmentSegment(value) {
  const normalized = String(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  return normalized || 'VALUE';
}

function replaceUnmanagedCredentialValues(value, environmentPrefix, pathSegments = []) {
  if (Array.isArray(value)) {
    return value.map((item, index) =>
      replaceUnmanagedCredentialValues(item, environmentPrefix, [...pathSegments, String(index)]),
    );
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        replaceUnmanagedCredentialValues(item, environmentPrefix, [
          ...pathSegments,
          environmentSegment(key),
        ]),
      ]),
    );
  }
  const suffix = pathSegments.length > 0 ? pathSegments.join('_') : 'VALUE';
  return placeholderForEnvironment(`${environmentPrefix}_${suffix}`);
}

function selectedWorkflows(config, environment) {
  return [...config.workflowDefinitions.values()].filter((entry) =>
    entry.environments.includes(environment),
  );
}

function selectedDataTables(config, environment) {
  return [...config.tableDefinitions.values()].filter((definition) =>
    definition.environments.includes(environment),
  );
}

function selectedCredentials(config, environment, includeData) {
  const requiredKeys = new Set(
    selectedWorkflows(config, environment).flatMap((workflow) =>
      workflow.credentials || [],
    ),
  );
  const entries = [];
  for (const definition of config.credentialDefinitions.values()) {
    if (!definition.environments.includes(environment)) continue;
    const enabled = resolveBooleanSetting(
      definition.template.enabled,
      `${definition.file}.enabled`,
      true,
    );
    if (!enabled) {
      if (requiredKeys.has(definition.key)) {
        fail(
          `${definition.key} is disabled but is required by a workflow in ${environment}.`,
        );
      }
      continue;
    }
    const allowPlaceholders = resolveBooleanSetting(
      definition.template.allowPlaceholders,
      `${definition.file}.allowPlaceholders`,
      false,
    );
    const id = resolveValue(definition.template.id, `${definition.file}.id`, allowPlaceholders);
    const name = resolveValue(
      definition.template.name,
      `${definition.file}.name`,
      allowPlaceholders,
    );
    const credential = { id, name, type: definition.type };
    if (includeData) {
      credential.data = resolveValue(
        definition.template.data,
        `${definition.file}.data`,
        allowPlaceholders,
      );
    }
    entries.push({ definition, credential });
  }
  return entries;
}

function renderWorkflowValue(value, mappings) {
  if (typeof value === 'string' && mappings.has(value)) {
    const environmentName = mappings.get(value);
    const resolved = process.env[environmentName];
    if (!resolved || isPlaceholder(resolved)) fail(`Missing or placeholder ${environmentName}.`);
    return resolved;
  }
  if (Array.isArray(value)) return value.map((item) => renderWorkflowValue(item, mappings));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, renderWorkflowValue(item, mappings)]),
    );
  }
  return value;
}

function restoreWorkflowValue(template, actual, mappings, location = '$') {
  if (typeof template === 'string' && mappings.has(template)) {
    const environmentName = mappings.get(template);
    const expected = process.env[environmentName];
    if (!expected || actual !== expected) {
      fail(`Credential reference mismatch for ${environmentName} at ${location}.`);
    }
    return template;
  }
  if (Array.isArray(template)) {
    if (!Array.isArray(actual)) fail(`Expected array at ${location}.`);
    return actual.map((item, index) =>
      index < template.length
        ? restoreWorkflowValue(template[index], item, mappings, `${location}[${index}]`)
        : item,
    );
  }
  if (template !== null && typeof template === 'object') {
    if (actual === null || Array.isArray(actual) || typeof actual !== 'object') {
      fail(`Expected object at ${location}.`);
    }
    const output = { ...actual };
    for (const [key, templateValue] of Object.entries(template)) {
      if (Object.prototype.hasOwnProperty.call(actual, key)) {
        output[key] = restoreWorkflowValue(
          templateValue,
          actual[key],
          mappings,
          `${location}.${key}`,
        );
      }
    }
    return output;
  }
  return actual;
}

function findWorkflow(config, file) {
  const entry = config.workflowDefinitions.get(file);
  if (!entry) fail(`Workflow is not declared: ${file}`);
  return entry;
}

function normalizeManagedWorkflow(workflow) {
  const keys = ['id', 'name', 'nodes', 'connections', 'settings', 'staticData', 'pinData', 'tags'];
  const output = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(workflow, key)) output[key] = workflow[key];
  }
  return output;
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

function requireEnvironmentValue(name, minimumLength = 1) {
  const value = process.env[name];
  if (!value) fail(`Missing ${name}.`);
  if (value.length < minimumLength) fail(`${name} must contain at least ${minimumLength} characters.`);
  if (isPlaceholder(value)) fail(`${name} contains a placeholder value.`);
  return value;
}

function validateUrlEnvironment(name, requireHttps) {
  const value = requireEnvironmentValue(name);
  let url;
  try {
    url = new URL(value);
  } catch (error) {
    fail(`${name} must be an absolute URL: ${error.message}`);
  }
  if (requireHttps && url.protocol !== 'https:') fail(`${name} must use HTTPS in production.`);
}

function main() {
  const { command, options } = parseArguments(process.argv.slice(2));
  const config = loadConfiguration();

  if (command === 'validate') {
    for (const environment of environments) {
      if (selectedWorkflows(config, environment).length === 0) {
        fail(`No workflows selected for ${environment}.`);
      }
    }
    console.log('PASS: repository manifests');
    return;
  }

  if (command === 'preflight') {
    requireEnvironmentValue('POSTGRES_PASSWORD', 16);
    requireEnvironmentValue('N8N_ENCRYPTION_KEY', 32);
    requireEnvironmentValue('N8N_RUNNERS_AUTH_TOKEN', 32);
    const initializeBusinessDatabase = parseBoolean(
      process.env.INITIALIZE_BUSINESS_DB ?? 'true',
      'INITIALIZE_BUSINESS_DB',
    );
    if (initializeBusinessDatabase) {
      requireEnvironmentValue('BUSINESS_DB_NAME');
      requireEnvironmentValue('BUSINESS_DB_USER');
      requireEnvironmentValue('BUSINESS_DB_PASSWORD', 16);
    }

    const production = options.environment === 'prod';
    validateUrlEnvironment('WEBHOOK_URL', production);
    validateUrlEnvironment('N8N_EDITOR_BASE_URL', production);
    if (
      production &&
      !parseBoolean(process.env.N8N_SECURE_COOKIE ?? 'false', 'N8N_SECURE_COOKIE')
    ) {
      fail('N8N_SECURE_COOKIE must be true in production.');
    }

    const credentials = selectedCredentials(config, options.environment, true);
    const credentialIds = new Set();
    const credentialNames = new Set();
    for (const { credential } of credentials) {
      if (credentialIds.has(credential.id)) fail('Resolved credential IDs must be unique.');
      if (credentialNames.has(credential.name)) fail('Resolved credential names must be unique.');
      credentialIds.add(credential.id);
      credentialNames.add(credential.name);
    }
    for (const workflow of selectedWorkflows(config, options.environment)) {
      renderWorkflowValue(workflow.workflow, workflow.mappings);
    }
    console.log(`PASS: ${options.environment} environment preflight`);
    return;
  }

  if (command === 'workflow-rows') {
    for (const entry of selectedWorkflows(config, options.environment)) {
      process.stdout.write(
        [
          entry.id,
          entry.name,
          entry.file,
          String(entry.activeByEnvironment[options.environment]),
          entry.importPolicyByEnvironment[options.environment],
        ].join('\t') + '\n',
      );
    }
    return;
  }

  if (command === 'credential-rows') {
    for (const { definition } of selectedCredentials(config, options.environment, false)) {
      process.stdout.write(
        [definition.key, definition.type, definition.idEnv, definition.nameEnv].join('\t') + '\n',
      );
    }
    return;
  }

  if (command === 'render-datatables') {
    if (!options.output) fail('--output is required.');
    const tables = selectedDataTables(config, options.environment).map(
      ({ key, table }) => ({
        key,
        name: table.name,
        columns: table.columns,
        ...(table.projectIdEnv ? { projectIdEnv: table.projectIdEnv } : {}),
      }),
    );
    if (tables.length === 0) fail(`No Data Tables selected for ${options.environment}.`);
    writeJson(options.output, { schemaVersion: 1, tables });
    console.log(`Rendered ${tables.length} Data Table schema(s).`);
    return;
  }

  if (command === 'render-credentials') {
    if (!options.output) fail('--output is required.');
    const credentials = selectedCredentials(config, options.environment, true).map(
      (entry) => entry.credential,
    );
    if (credentials.length === 0) fail(`No credentials selected for ${options.environment}.`);
    writeJson(options.output, credentials);
    console.log(`Rendered ${credentials.length} credential(s).`);
    return;
  }

  if (command === 'sanitize-credentials') {
    if (!options.input || !options.output) fail('--input and --output are required.');
    const raw = readJson(options.input);
    const exportedCredentials = Array.isArray(raw) ? raw : [raw];
    const managedCredentials = selectedCredentials(config, options.environment, false);
    const managedByIdentity = new Map(
      managedCredentials.map((entry) => [
        `${entry.credential.type}\0${entry.credential.id}`,
        entry,
      ]),
    );
    const foundManagedKeys = new Set();
    const unmanagedTypeCounts = new Map();
    let unmanagedCount = 0;

    const sanitizedCredentials = exportedCredentials.map((exported) => {
      if (!exported || typeof exported !== 'object' || Array.isArray(exported)) {
        fail('Decrypted credential export must contain credential objects.');
      }
      validateString(exported.type, 'exported credential type');
      if (!exported.data || Array.isArray(exported.data) || typeof exported.data !== 'object') {
        fail(`Exported ${exported.type} credential was not exported with decrypted data.`);
      }
      const managed = managedByIdentity.get(`${exported.type}\0${exported.id}`);
      if (managed) {
        const { definition } = managed;
        foundManagedKeys.add(definition.key);

        return {
          ...exported,
          id: placeholderForEnvironment(definition.idEnv),
          name: placeholderForEnvironment(definition.nameEnv),
          data: replaceCredentialEnvironmentReferences(
            definition.template.data,
            exported.data,
            `${definition.file}.data`,
          ),
        };
      }

      unmanagedCount += 1;
      const typeSegment = environmentSegment(exported.type);
      const typeCount = (unmanagedTypeCounts.get(typeSegment) || 0) + 1;
      unmanagedTypeCounts.set(typeSegment, typeCount);
      const environmentPrefix = `UNMANAGED_${typeSegment}_${typeCount}`;

      return {
        ...exported,
        id: placeholderForEnvironment(`${environmentPrefix}_CREDENTIAL_ID`),
        name: placeholderForEnvironment(`${environmentPrefix}_CREDENTIAL_NAME`),
        data: replaceUnmanagedCredentialValues(exported.data, `${environmentPrefix}_DATA`),
      };
    });

    for (const { definition } of managedCredentials) {
      if (!foundManagedKeys.has(definition.key)) {
        fail(`Decrypted export is missing managed credential ${definition.key}.`);
      }
    }

    writeJson(options.output, sanitizedCredentials);
    console.log(
      `Sanitized ${sanitizedCredentials.length} credential(s), including ${unmanagedCount} unmanaged credential(s).`,
    );
    return;
  }

  if (['render-workflow', 'sanitize-workflow', 'verify-workflow'].includes(command)) {
    if (!options.file || !options.input) fail('--file and --input are required.');
    const entry = findWorkflow(config, options.file);
    const inputRaw = readJson(options.input);
    const actual = Array.isArray(inputRaw) ? inputRaw[0] : inputRaw;

    if (command === 'render-workflow') {
      if (!options.output) fail('--output is required.');
      writeJson(options.output, renderWorkflowValue(actual, entry.mappings));
      return;
    }

    if (command === 'sanitize-workflow') {
      if (!options.output) fail('--output is required.');
      const sanitized = restoreWorkflowValue(entry.workflow, actual, entry.mappings);
      writeJson(options.output, {
        ...normalizeManagedWorkflow(sanitized),
        active: false,
      });
      return;
    }

    if (
      actual.id !== entry.id ||
      actual.name !== entry.name ||
      actual.active !== entry.activeByEnvironment[options.environment]
    ) {
      fail(`${entry.file}: workflow identity or active state mismatch.`);
    }
    if (entry.importPolicyByEnvironment[options.environment] === 'skip') return;

    const sanitized = restoreWorkflowValue(entry.workflow, actual, entry.mappings);
    const expected = normalizeManagedWorkflow(entry.workflow);
    const projected = projectActual(expected, normalizeManagedWorkflow(sanitized));
    if (stableStringify(expected) !== stableStringify(projected)) {
      fail(`${entry.file}: managed workflow content drifted from Git.`);
    }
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

  if (command === 'verify-credential') {
    if (!options.input || !options.type || !options.idEnv || !options.nameEnv) {
      fail('--input, --type, --id-env and --name-env are required.');
    }
    const id = process.env[options.idEnv];
    const name = process.env[options.nameEnv];
    if (!id || !name) fail('Credential metadata environment is missing.');
    const raw = readJson(options.input);
    const credentials = Array.isArray(raw) ? raw : [raw];
    const credential = credentials.find((item) => item.id === id);
    if (!credential || credential.name !== name || credential.type !== options.type) {
      fail('Credential identity or type mismatch.');
    }
    return;
  }

  fail(`Unsupported command: ${command}`);
}

try {
  main();
} catch (error) {
  console.error(`FAIL: ${error.message}`);
  process.exit(2);
}

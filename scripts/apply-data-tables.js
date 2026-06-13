#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const { createRequire } = require('node:module');

const requireFromN8n = createRequire('/usr/local/lib/node_modules/n8n/package.json');
const { Container } = requireFromN8n('@n8n/di');
const { ProjectRepository, UserRepository } = requireFromN8n('@n8n/db');
const { BaseCommand } = requireFromN8n('./dist/commands/base-command');
const {
  DataTableService,
} = requireFromN8n('./dist/modules/data-table/data-table.service');

const allowedTypes = new Set(['string', 'number', 'boolean', 'date']);
const allowedEnvironments = new Set(['dev', 'staging', 'prod']);
const allowedModes = new Set(['apply', 'verify']);

function readConfiguration() {
  const configPath = process.env.DATATABLE_CONFIG_PATH;
  if (!configPath) throw new Error('DATATABLE_CONFIG_PATH is missing.');
  let configuration;
  try {
    configuration = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    throw new Error(`Data Table configuration is invalid: ${error.message}`);
  }
  validateConfiguration(configuration);
  return configuration;
}

function validateConfiguration(configuration) {
  if (configuration.schemaVersion !== 1) {
    throw new Error('Rendered Data Table schemaVersion must be 1.');
  }
  if (!Array.isArray(configuration.tables) || configuration.tables.length === 0) {
    throw new Error('Rendered Data Table configuration must contain tables.');
  }
  const tableNames = new Set();
  const tableKeys = new Set();
  for (const table of configuration.tables) {
    if (!table || typeof table.key !== 'string' || table.key.trim() === '') {
      throw new Error('Every rendered Data Table requires a key.');
    }
    if (tableKeys.has(table.key)) throw new Error(`Duplicate Data Table key: ${table.key}`);
    tableKeys.add(table.key);
    if (!table || typeof table.name !== 'string' || table.name.trim() === '') {
      throw new Error('Every Data Table requires a name.');
    }
    const tableName = table.name.toLowerCase();
    if (tableNames.has(tableName)) throw new Error(`Duplicate Data Table: ${table.name}`);
    tableNames.add(tableName);
    if (
      table.projectIdEnv !== undefined &&
      (typeof table.projectIdEnv !== 'string' || table.projectIdEnv.length === 0)
    ) {
      throw new Error(`Data Table ${table.name} has an invalid projectIdEnv.`);
    }
    if (!Array.isArray(table.columns) || table.columns.length === 0) {
      throw new Error(`Data Table ${table.name} requires columns.`);
    }
    const columnNames = new Set();
    for (const column of table.columns) {
      if (!column || typeof column.name !== 'string' || !allowedTypes.has(column.type)) {
        throw new Error(`Data Table ${table.name} has an invalid column.`);
      }
      const columnName = column.name.toLowerCase();
      if (columnNames.has(columnName)) {
        throw new Error(`Duplicate Data Table column: ${table.name}.${column.name}`);
      }
      columnNames.add(columnName);
    }
  }
}

class ReconcileDataTablesCommand extends BaseCommand {
  async run() {
    const configuration = readConfiguration();
    const environment = process.env.DEPLOY_ENV || 'dev';
    const mode = process.env.DATA_TABLE_MODE || 'apply';
    if (!allowedEnvironments.has(environment)) throw new Error(`Invalid DEPLOY_ENV: ${environment}`);
    if (!allowedModes.has(mode)) throw new Error(`Invalid DATA_TABLE_MODE: ${mode}`);

    const tables = configuration.tables;
    const defaultProjectId = await this.resolveDefaultProjectId();
    const service = Container.get(DataTableService);
    for (const table of tables) {
      await this.reconcileTable(service, defaultProjectId, table, mode);
    }
    console.log(
      `Data Table configuration ${mode === 'apply' ? 'applied' : 'verified'}: ${tables.length} table(s).`,
    );
  }

  async resolveDefaultProjectId() {
    const configuredProjectId = process.env.N8N_IMPORT_PROJECT_ID?.trim();
    const projects = Container.get(ProjectRepository);
    if (configuredProjectId) {
      const project = await projects.findOneBy({ id: configuredProjectId });
      if (!project) throw new Error('N8N_IMPORT_PROJECT_ID does not exist.');
      return project.id;
    }

    const owner = await Container.get(UserRepository)
      .buildUserQuery({ filter: { isOwner: true }, skip: 0, take: 1 })
      .getOne();
    if (!owner) {
      throw new Error('Complete n8n owner setup or configure N8N_IMPORT_PROJECT_ID.');
    }
    return (await projects.getPersonalProjectForUserOrFail(owner.id)).id;
  }

  async resolveProjectId(defaultProjectId, table) {
    if (!table.projectIdEnv) return defaultProjectId;
    const projectId = process.env[table.projectIdEnv]?.trim();
    if (!projectId) throw new Error(`Missing ${table.projectIdEnv} for Data Table ${table.name}.`);
    const project = await Container.get(ProjectRepository).findOneBy({ id: projectId });
    if (!project) throw new Error(`Project for Data Table ${table.name} does not exist.`);
    return project.id;
  }

  async reconcileTable(service, defaultProjectId, table, mode) {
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
      throw new Error(`Multiple Data Tables named ${table.name} exist in the target project.`);
    }
    if (matches.length === 0) {
      if (mode === 'verify') throw new Error(`Data Table is missing: ${table.name}`);
      await service.createDataTable(projectId, { name: table.name, columns: table.columns });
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
          throw new Error(`Data Table column is missing: ${table.name}.${column.name}`);
        }
        await service.addColumn(existing.id, projectId, column);
        console.log(`Added Data Table column: ${table.name}.${column.name}`);
      } else if (current.type !== column.type) {
        throw new Error(
          `Data Table column type mismatch: ${table.name}.${column.name} ` +
            `(actual=${current.type}, expected=${column.type}).`,
        );
      }
    }
    console.log(`Verified Data Table: ${table.name}`);
  }
}

async function main() {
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

main()
  .catch((error) => {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit(process.exitCode ?? 0));

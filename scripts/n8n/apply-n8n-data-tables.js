'use strict';

const { createRequire } = require('node:module');

const requireFromN8n = createRequire('/usr/local/lib/node_modules/n8n/package.json');
const { Container } = requireFromN8n('@n8n/di');
const { ProjectRepository, UserRepository } = requireFromN8n('@n8n/db');
const { BaseCommand } = requireFromN8n('./dist/commands/base-command');
const {
  DataTableService,
} = requireFromN8n('./dist/modules/data-table/data-table.service');

const allowedTypes = new Set(['string', 'number', 'boolean', 'date']);

function readManifest() {
  const encodedManifest = process.env.DATA_TABLE_MANIFEST_B64;

  if (!encodedManifest) {
    throw new Error('DATA_TABLE_MANIFEST_B64 is missing.');
  }

  let manifest;
  try {
    manifest = JSON.parse(Buffer.from(encodedManifest, 'base64').toString('utf8'));
  } catch (error) {
    throw new Error(`Data Table manifest is not valid JSON: ${error.message}`);
  }

  validateManifest(manifest);
  return manifest;
}

function validateManifest(manifest) {
  if (!Array.isArray(manifest.tables) || manifest.tables.length === 0) {
    throw new Error('data-tables.json must contain a non-empty tables array.');
  }

  const tableNames = new Set();

  for (const table of manifest.tables) {
    if (!table || typeof table.name !== 'string' || table.name.trim() === '') {
      throw new Error('Every data table must have a non-empty name.');
    }

    const normalizedTableName = table.name.trim().toLowerCase();
    if (tableNames.has(normalizedTableName)) {
      throw new Error(`Duplicate data table name in manifest: ${table.name}`);
    }
    tableNames.add(normalizedTableName);

    if (
      table.projectId !== undefined &&
      (typeof table.projectId !== 'string' || table.projectId.trim() === '')
    ) {
      throw new Error(`Data table ${table.name} has an invalid projectId.`);
    }

    if (!Array.isArray(table.columns) || table.columns.length === 0) {
      throw new Error(`Data table ${table.name} must contain at least one column.`);
    }

    const columnNames = new Set();
    for (const column of table.columns) {
      if (!column || typeof column.name !== 'string' || column.name.trim() === '') {
        throw new Error(`Data table ${table.name} contains a column without a valid name.`);
      }

      const normalizedColumnName = column.name.trim().toLowerCase();
      if (columnNames.has(normalizedColumnName)) {
        throw new Error(`Duplicate column ${column.name} in data table ${table.name}.`);
      }
      columnNames.add(normalizedColumnName);

      if (!allowedTypes.has(column.type)) {
        throw new Error(
          `Column ${table.name}.${column.name} has invalid type ${column.type}. ` +
            'Allowed types: string, number, boolean, date.',
        );
      }
    }
  }
}

class ApplyDataTablesCommand extends BaseCommand {
  async run() {
    const manifest = readManifest();
    const defaultProjectId = await this.resolveDefaultProjectId();
    const dataTableService = Container.get(DataTableService);

    for (const table of manifest.tables) {
      await this.reconcileTable(dataTableService, defaultProjectId, table);
    }

    console.log(`Data Table manifest applied: ${manifest.tables.length} table(s)`);
  }

  async resolveDefaultProjectId() {
    const configuredProjectId = process.env.N8N_IMPORT_PROJECT_ID?.trim();
    const projectRepository = Container.get(ProjectRepository);

    if (configuredProjectId) {
      const project = await projectRepository.findOneBy({ id: configuredProjectId });
      if (!project) {
        throw new Error(`N8N_IMPORT_PROJECT_ID does not exist: ${configuredProjectId}`);
      }
      return project.id;
    }

    const owner = await Container.get(UserRepository)
      .buildUserQuery({
        filter: { isOwner: true },
        skip: 0,
        take: 1,
      })
      .getOne();
    if (!owner) {
      throw new Error(
        'No n8n owner user exists. Complete the initial owner setup or set N8N_IMPORT_PROJECT_ID.',
      );
    }

    const project = await projectRepository.getPersonalProjectForUserOrFail(owner.id);
    return project.id;
  }

  async resolveProjectId(defaultProjectId, table) {
    if (!table.projectId) {
      return defaultProjectId;
    }

    const project = await Container.get(ProjectRepository).findOneBy({
      id: table.projectId,
    });

    if (!project) {
      throw new Error(`Project for Data Table ${table.name} does not exist: ${table.projectId}`);
    }

    return project.id;
  }

  async reconcileTable(dataTableService, defaultProjectId, table) {
    const projectId = await this.resolveProjectId(defaultProjectId, table);
    const result = await dataTableService.getManyAndCount({
      filter: {
        name: table.name,
        projectId,
      },
      skip: 0,
      take: 100,
    });
    const matches = result.data.filter(
      (candidate) => candidate.name.toLowerCase() === table.name.toLowerCase(),
    );

    if (matches.length > 1) {
      throw new Error(
        `More than one Data Table is named ${table.name} in project ${projectId}.`,
      );
    }

    if (matches.length === 0) {
      await dataTableService.createDataTable(projectId, {
        name: table.name,
        columns: table.columns,
      });
      console.log(`Created n8n Data Table: ${table.name}`);
      return;
    }

    const existing = matches[0];
    const columns = await dataTableService.getColumns(existing.id, projectId);
    const existingByName = new Map(
      columns.map((column) => [column.name.toLowerCase(), column]),
    );

    for (const column of table.columns) {
      const current = existingByName.get(column.name.toLowerCase());

      if (!current) {
        await dataTableService.addColumn(existing.id, projectId, column);
        console.log(`Added Data Table column: ${table.name}.${column.name}`);
        continue;
      }

      if (current.type !== column.type) {
        throw new Error(
          `Data Table column type mismatch for ${table.name}.${column.name}: ` +
            `actual=${current.type}, expected=${column.type}.`,
        );
      }
    }

    console.log(`Verified n8n Data Table: ${table.name}`);
  }
}

async function main() {
  const command = new ApplyDataTablesCommand();
  let initialized = false;

  try {
    await command.moduleRegistry.loadModules();
    await command.init();
    initialized = true;
    await command.run();
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (initialized) {
      await command.dbConnection.close();
    }
  }
}

main()
  .catch((error) => {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    process.exit(process.exitCode ?? 0);
  });

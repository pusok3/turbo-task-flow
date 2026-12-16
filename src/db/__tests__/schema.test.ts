/** @jest-environment node */
import { NodeSqliteDriver } from '@/db/__tests__/nodeDriver';
import { MIGRATIONS, SCHEMA_VERSION, migrateDatabase } from '@/db/schema';

async function tableNames(driver: NodeSqliteDriver): Promise<string[]> {
  const rows = await driver.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  return rows.map((row) => row.name);
}

describe('versioned schema migrations', () => {
  it('migrates a new database to the current version and creates all tables', async () => {
    const driver = new NodeSqliteDriver();
    try {
      expect(MIGRATIONS.map((migration) => migration.version)).toEqual([1, 2, 3]);
      expect(SCHEMA_VERSION).toBe(3);
      await migrateDatabase(driver);
      const version = await driver.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
      expect(version?.user_version).toBe(SCHEMA_VERSION);
      expect(await tableNames(driver)).toEqual([
        'app_settings',
        'attachments',
        'categories',
        'instance_steps',
        'outbox',
        'sync_backups',
        'sync_conflicts',
        'task_instances',
        'template_steps',
        'templates',
      ]);
    } finally {
      await driver.closeAsync();
    }
  });

  it('is idempotent when run against an already-current database', async () => {
    const driver = new NodeSqliteDriver();
    try {
      await migrateDatabase(driver);
      await migrateDatabase(driver);
      const version = await driver.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
      expect(version?.user_version).toBe(SCHEMA_VERSION);
    } finally {
      await driver.closeAsync();
    }
  });

  it('upgrades a version-1 database with the subtask parent column', async () => {
    const driver = new NodeSqliteDriver();
    try {
      await driver.withTransactionAsync(async () => {
        await driver.execAsync(MIGRATIONS[0].sql);
        await driver.execAsync('PRAGMA user_version = 1');
      });
      await migrateDatabase(driver);
      const columns = await driver.getAllAsync<{ name: string }>(
        'PRAGMA table_info(instance_steps)',
      );
      expect(columns.map((column) => column.name)).toContain('parent_instance_step_id');
      const templateColumns = await driver.getAllAsync<{ name: string }>(
        'PRAGMA table_info(template_steps)',
      );
      expect(templateColumns.map((column) => column.name)).toContain('parent_step_id');
      const version = await driver.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
      expect(version?.user_version).toBe(SCHEMA_VERSION);
    } finally {
      await driver.closeAsync();
    }
  });

  it('refuses to open a database written by a newer app version', async () => {
    const driver = new NodeSqliteDriver();
    try {
      await driver.execAsync('PRAGMA user_version = 999');
      await expect(migrateDatabase(driver)).rejects.toThrow(/newer database schema/i);
    } finally {
      await driver.closeAsync();
    }
  });
});

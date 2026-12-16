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
      expect(MIGRATIONS.map((migration) => migration.version)).toEqual([1]);
      expect(SCHEMA_VERSION).toBe(1);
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

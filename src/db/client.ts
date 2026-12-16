import type { SQLiteDatabase } from 'expo-sqlite';

import type { SqlDriver, SqlValue } from '@/db/driver';
import { migrateDatabase } from '@/db/schema';

export const DATABASE_NAME = 'turbo-task-flow.db';

let driverPromise: Promise<SqlDriver> | null = null;
let testDriver: SqlDriver | null = null;

function createExpoDriver(db: SQLiteDatabase): SqlDriver {
  return {
    async execAsync(sql) {
      await db.execAsync(sql);
    },
    async runAsync(sql, ...params: SqlValue[]) {
      await db.runAsync(sql, ...params);
    },
    async getFirstAsync<T>(sql: string, ...params: SqlValue[]) {
      return db.getFirstAsync<T>(sql, ...params);
    },
    async getAllAsync<T>(sql: string, ...params: SqlValue[]) {
      return db.getAllAsync<T>(sql, ...params);
    },
    async withTransactionAsync(task) {
      await db.withTransactionAsync(task);
    },
    async closeAsync() {
      await db.closeAsync();
    },
  };
}

async function openProductionDriver(): Promise<SqlDriver> {
  const SQLite = await import('expo-sqlite');
  const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
  await db.execAsync('PRAGMA journal_mode = WAL;');
  await db.execAsync('PRAGMA synchronous = NORMAL;');
  await db.execAsync('PRAGMA foreign_keys = ON;');
  return createExpoDriver(db);
}

/**
 * Opens and migrates the transactional local database. Tests can inject a
 * driver implementing the same tiny SQL interface (see db/__tests__).
 */
export async function getDatabase(): Promise<SqlDriver> {
  if (!driverPromise) {
    driverPromise = (async () => {
      const driver = testDriver ?? (await openProductionDriver());
      await migrateDatabase(driver);
      return driver;
    })().catch((error) => {
      driverPromise = null;
      throw error;
    });
  }
  return driverPromise;
}

export function setDatabaseDriverForTests(driver: SqlDriver): void {
  testDriver = driver;
  driverPromise = null;
}

export async function closeDatabaseForTests(): Promise<void> {
  const pending = driverPromise;
  driverPromise = null;
  testDriver = null;
  if (pending) {
    const driver = await pending.catch(() => null);
    await driver?.closeAsync().catch(() => undefined);
  }
}

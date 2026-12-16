export type Migration = {
  version: number;
  sql: string;
};

/**
 * Versioned schema migrations. Every syncable table keeps:
 * revision        local/remote record revision
 * base_revision   remote revision this local copy was based on
 * base_hash       content hash of that remote revision
 * remote_file_id  Drive file ID of the record file
 * remote_fingerprint Drive checksum/version of the last known remote copy
 * dirty           1 while local changes have not been pushed
 * synced_at       last successful upload or pull for this record
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  base_hash TEXT,
  remote_file_id TEXT,
  remote_fingerprint TEXT,
  dirty INTEGER NOT NULL DEFAULT 1,
  synced_at TEXT
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  category_id TEXT NOT NULL,
  cover_asset TEXT,
  custom_image_id TEXT,
  description TEXT NOT NULL DEFAULT '',
  step_order TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  base_hash TEXT,
  remote_file_id TEXT,
  remote_fingerprint TEXT,
  dirty INTEGER NOT NULL DEFAULT 1,
  synced_at TEXT
);

CREATE TABLE IF NOT EXISTS template_steps (
  id TEXT PRIMARY KEY NOT NULL,
  template_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  asset_key TEXT,
  custom_image_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  base_hash TEXT,
  remote_file_id TEXT,
  remote_fingerprint TEXT,
  dirty INTEGER NOT NULL DEFAULT 1,
  synced_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_template_steps_template
  ON template_steps(template_id, sort_order);

CREATE TABLE IF NOT EXISTS task_instances (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  source_template_id TEXT,
  source_template_title TEXT NOT NULL DEFAULT '',
  category_id TEXT NOT NULL,
  category_label TEXT NOT NULL,
  cover_asset TEXT,
  custom_image_id TEXT,
  description TEXT NOT NULL DEFAULT '',
  snapshot_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'completed', 'archived')),
  instance_note TEXT NOT NULL DEFAULT '',
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  base_hash TEXT,
  remote_file_id TEXT,
  remote_fingerprint TEXT,
  dirty INTEGER NOT NULL DEFAULT 1,
  synced_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON task_instances(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS instance_steps (
  id TEXT PRIMARY KEY NOT NULL,
  instance_id TEXT NOT NULL,
  source_step_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  asset_key TEXT,
  custom_image_id TEXT,
  checked INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  base_hash TEXT,
  remote_file_id TEXT,
  remote_fingerprint TEXT,
  dirty INTEGER NOT NULL DEFAULT 1,
  synced_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_instance_steps_instance
  ON instance_steps(instance_id, sort_order);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY NOT NULL,
  content_hash TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  local_path TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  base_hash TEXT,
  remote_file_id TEXT,
  remote_fingerprint TEXT,
  dirty INTEGER NOT NULL DEFAULT 1,
  synced_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_attachments_hash ON attachments(content_hash);

CREATE TABLE IF NOT EXISTS outbox (
  op_id TEXT PRIMARY KEY NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  UNIQUE (entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS sync_conflicts (
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  entity_label TEXT NOT NULL DEFAULT '',
  local_revision INTEGER NOT NULL,
  local_hash TEXT,
  remote_revision INTEGER,
  remote_hash TEXT,
  remote_file_id TEXT,
  remote_payload TEXT,
  detected_at TEXT NOT NULL,
  PRIMARY KEY (entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS sync_backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`,
  },
  {
    version: 2,
    sql: `
ALTER TABLE instance_steps ADD COLUMN parent_instance_step_id TEXT;
CREATE INDEX IF NOT EXISTS idx_instance_steps_parent
  ON instance_steps(instance_id, parent_instance_step_id, sort_order);
`,
  },
  {
    version: 3,
    sql: `
ALTER TABLE template_steps ADD COLUMN parent_step_id TEXT;
CREATE INDEX IF NOT EXISTS idx_template_steps_parent
  ON template_steps(template_id, parent_step_id, sort_order);
`,
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export async function migrateDatabase(
  driver: import('@/db/driver').SqlDriver,
): Promise<void> {
  const row = await driver.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;
  if (current > SCHEMA_VERSION) {
    throw new Error(
      `This app cannot open a newer database schema (${current}). Update Turbo Task Flow first.`,
    );
  }
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    await driver.withTransactionAsync(async () => {
      await driver.execAsync(migration.sql);
      await driver.execAsync(`PRAGMA user_version = ${migration.version}`);
    });
  }
}

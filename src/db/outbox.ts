import type { SqlDriver } from '@/db/driver';
import type { EntityType } from '@/domain/models';
import { newOpId } from '@/lib/id';

export const OUTBOX_PUSH_PRIORITY: Record<EntityType, number> = {
  attachment: 0,
  category: 1,
  template: 2,
  template_step: 3,
  instance: 4,
  instance_step: 5,
};

/**
 * Coalesces all local writes for one record into a single persistent outbox
 * entry. The payload is read from the local row when pushing, so the final
 * write is never lost when rapid edits coalesce.
 */
export async function enqueueEntity(
  db: SqlDriver,
  entityType: EntityType,
  entityId: string,
  now: string,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO outbox (
       op_id, entity_type, entity_id, created_at, updated_at, attempts, next_attempt_at, last_error
     ) VALUES (?, ?, ?, ?, ?, 0, NULL, NULL)
     ON CONFLICT(entity_type, entity_id) DO UPDATE SET
       op_id = excluded.op_id,
       updated_at = excluded.updated_at,
       attempts = 0,
       next_attempt_at = NULL,
       last_error = NULL`,
    newOpId(),
    entityType,
    entityId,
    now,
    now,
  );
}

export async function removeOutboxEntry(
  db: SqlDriver,
  entityType: EntityType,
  entityId: string,
): Promise<void> {
  await db.runAsync(
    'DELETE FROM outbox WHERE entity_type = ? AND entity_id = ?',
    entityType,
    entityId,
  );
}

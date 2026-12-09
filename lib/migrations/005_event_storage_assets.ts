import type { PoolClient } from "pg";

export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE event_storage_assets (
      object_path TEXT PRIMARY KEY,
      owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event_id VARCHAR(64) REFERENCES events(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX idx_event_storage_assets_event
      ON event_storage_assets(event_id)
      WHERE event_id IS NOT NULL;
  `);
}

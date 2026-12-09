import type { PoolClient } from "pg";

export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_email VARCHAR(255);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_pending_email_unique
      ON users (LOWER(pending_email))
      WHERE pending_email IS NOT NULL;
  `);
}

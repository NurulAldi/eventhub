import type { PoolClient } from "pg";

export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE event_lifecycle_email_attempts (
      id BIGSERIAL PRIMARY KEY,
      outbox_id BIGINT NOT NULL REFERENCES event_lifecycle_email_outbox(id),
      attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
      outcome VARCHAR(24) NOT NULL
        CHECK (outcome IN ('sent', 'retry', 'dead', 'needs_review')),
      provider_message_id VARCHAR(255),
      error_message TEXT,
      attempted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(outbox_id, attempt_number)
    );

    CREATE INDEX idx_event_lifecycle_email_attempts_outbox
      ON event_lifecycle_email_attempts(outbox_id, attempted_at DESC);
  `);
}

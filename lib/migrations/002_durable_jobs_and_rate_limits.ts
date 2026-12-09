import type { PoolClient } from "pg";

export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE rate_limit_buckets (
      key_hash CHAR(64) PRIMARY KEY,
      request_count INTEGER NOT NULL CHECK (request_count > 0),
      reset_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX idx_rate_limit_buckets_reset_at ON rate_limit_buckets(reset_at);

    CREATE TABLE cron_job_runs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      job_name VARCHAR(100) NOT NULL,
      status VARCHAR(16) NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
      started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TIMESTAMPTZ,
      result JSONB,
      error TEXT
    );

    CREATE INDEX idx_cron_job_runs_name_started
      ON cron_job_runs(job_name, started_at DESC);

    CREATE TABLE event_lifecycle_email_outbox (
      id BIGSERIAL PRIMARY KEY,
      event_id VARCHAR(64) NOT NULL,
      email_type VARCHAR(64) NOT NULL,
      recipient_email VARCHAR(255) NOT NULL,
      recipient_name VARCHAR(255) NOT NULL,
      event_title VARCHAR(255) NOT NULL,
      event_ends_at TIMESTAMPTZ NOT NULL,
      event_time_zone VARCHAR(64) NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sending', 'retry', 'sent', 'dead', 'needs_review')),
      attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
      available_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      locked_until TIMESTAMPTZ,
      provider_message_id VARCHAR(255),
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      sent_at TIMESTAMPTZ,
      UNIQUE(event_id, email_type)
    );

    CREATE INDEX idx_event_lifecycle_outbox_due
      ON event_lifecycle_email_outbox(status, available_at, id);
    CREATE INDEX idx_event_lifecycle_outbox_stale
      ON event_lifecycle_email_outbox(status, locked_until);

  `);
}

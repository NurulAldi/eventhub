import type { PoolClient } from "pg";

/** Operasional pembayaran: outbox email transaksional dan audit tindakan admin. */
export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE payment_email_outbox (
      id BIGSERIAL PRIMARY KEY,
      order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      email_type VARCHAR(32) NOT NULL
        CHECK (email_type IN ('payment_success', 'payment_late', 'refund_confirmed', 'payment_review')),
      recipient_email VARCHAR(255) NOT NULL,
      recipient_name VARCHAR(255) NOT NULL,
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      status VARCHAR(16) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sending', 'sent', 'retry', 'dead', 'needs_review')),
      attempt_count INTEGER NOT NULL DEFAULT 0,
      available_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      locked_until TIMESTAMPTZ,
      provider_message_id VARCHAR(128),
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      sent_at TIMESTAMPTZ,
      UNIQUE (order_id, email_type)
    );
    CREATE INDEX idx_payment_email_outbox_due
      ON payment_email_outbox (available_at) WHERE status IN ('pending', 'retry', 'sending');

    CREATE TABLE payment_admin_audit (
      id BIGSERIAL PRIMARY KEY,
      order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
      action VARCHAR(32) NOT NULL,
      detail JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX idx_payment_admin_audit_order ON payment_admin_audit (order_id, id);

    ALTER TABLE refunds
      ADD COLUMN IF NOT EXISTS failure_reason TEXT,
      ADD COLUMN IF NOT EXISTS revoke_benefit BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS method VARCHAR(16) NOT NULL DEFAULT 'api'
        CHECK (method IN ('api', 'manual'));
  `);
}

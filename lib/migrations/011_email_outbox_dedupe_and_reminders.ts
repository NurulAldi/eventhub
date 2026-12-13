import type { PoolClient } from "pg";

/**
 * Tambah dedupe_key pada payment_email_outbox agar refund parsial/final ke-2+
 * tetap terkirim, serta simpan listing_expires_at/archive_expires_at dan
 * dedupe_key pada event_lifecycle_email_outbox agar pengingat perpanjangan akurat.
 */
export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    ALTER TABLE payment_email_outbox
      ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(160);

    UPDATE payment_email_outbox
       SET dedupe_key = email_type
     WHERE dedupe_key IS NULL;

    ALTER TABLE payment_email_outbox
      ALTER COLUMN dedupe_key SET NOT NULL;

    ALTER TABLE payment_email_outbox
      DROP CONSTRAINT IF EXISTS payment_email_outbox_order_id_email_type_key;

    ALTER TABLE payment_email_outbox
      ADD CONSTRAINT payment_email_outbox_order_id_dedupe_key_key UNIQUE (order_id, dedupe_key);

    ALTER TABLE event_lifecycle_email_outbox
      ADD COLUMN IF NOT EXISTS listing_expires_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS archive_expires_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(160);

    UPDATE event_lifecycle_email_outbox
       SET dedupe_key = email_type
     WHERE dedupe_key IS NULL;

    ALTER TABLE event_lifecycle_email_outbox
      ALTER COLUMN dedupe_key SET NOT NULL;

    ALTER TABLE event_lifecycle_email_outbox
      DROP CONSTRAINT IF EXISTS event_lifecycle_email_outbox_event_id_email_type_key;

    ALTER TABLE event_lifecycle_email_outbox
      ADD CONSTRAINT event_lifecycle_email_outbox_event_id_dedupe_key_key UNIQUE (event_id, dedupe_key);
  `);
}

import type { PoolClient } from "pg";

/**
 * Order, transaksi provider, inbox webhook, fulfillment, dan riwayat status.
 * Relasi ke events memakai RESTRICT agar riwayat pembayaran tidak ikut terhapus.
 */
export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE orders (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      -- Snapshot produk saat order dibuat agar riwayat tidak berubah ketika harga diperbarui.
      product_snapshot JSONB NOT NULL,
      amount_idr INTEGER NOT NULL CHECK (amount_idr > 0),
      currency CHAR(3) NOT NULL DEFAULT 'IDR',
      status VARCHAR(24) NOT NULL DEFAULT 'pending'
        CHECK (status IN (
          'pending', 'paid', 'failed', 'cancelled', 'expired', 'paid_late',
          'refund_pending', 'partially_refunded', 'refunded', 'disputed'
        )),
      event_id VARCHAR(64) REFERENCES events(id) ON DELETE RESTRICT,
      idempotency_key VARCHAR(100) NOT NULL,
      provider VARCHAR(32) NOT NULL DEFAULT 'midtrans',
      provider_token TEXT,
      provider_redirect_url TEXT,
      expires_at TIMESTAMPTZ NOT NULL,
      paid_at TIMESTAMPTZ,
      needs_review BOOLEAN NOT NULL DEFAULT FALSE,
      review_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (user_id, idempotency_key)
    );

    CREATE INDEX idx_orders_user_created ON orders (user_id, created_at DESC);
    CREATE INDEX idx_orders_pending_expiry ON orders (expires_at) WHERE status = 'pending';
    CREATE INDEX idx_orders_needs_review ON orders (created_at) WHERE needs_review;

    CREATE TABLE order_status_history (
      id BIGSERIAL PRIMARY KEY,
      order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      from_status VARCHAR(24),
      to_status VARCHAR(24) NOT NULL,
      reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX idx_order_status_history_order ON order_status_history (order_id, id);

    CREATE TABLE payment_attempts (
      id BIGSERIAL PRIMARY KEY,
      order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      provider VARCHAR(32) NOT NULL,
      provider_transaction_id VARCHAR(128) NOT NULL,
      provider_status VARCHAR(32) NOT NULL,
      payment_type VARCHAR(64),
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (provider, provider_transaction_id)
    );
    CREATE INDEX idx_payment_attempts_order ON payment_attempts (order_id);

    -- Inbox append-only: hanya notifikasi dengan signature valid yang disimpan.
    CREATE TABLE webhook_inbox (
      id BIGSERIAL PRIMARY KEY,
      provider VARCHAR(32) NOT NULL,
      provider_event_id VARCHAR(200) NOT NULL,
      order_id UUID,
      payload JSONB NOT NULL,
      received_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      processed_at TIMESTAMPTZ,
      result VARCHAR(64),
      UNIQUE (provider, provider_event_id)
    );

    CREATE TABLE order_fulfillments (
      order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      benefit_type VARCHAR(32) NOT NULL,
      reference_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (order_id, benefit_type)
    );

    CREATE TABLE refunds (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      amount_idr INTEGER NOT NULL CHECK (amount_idr > 0),
      status VARCHAR(24) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'confirmed', 'rejected', 'failed')),
      reason TEXT NOT NULL,
      provider_refund_id VARCHAR(128),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      confirmed_at TIMESTAMPTZ
    );
    CREATE INDEX idx_refunds_order ON refunds (order_id);

    ALTER TABLE posting_entitlements
      ADD CONSTRAINT posting_entitlements_order_fk
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  `);
}

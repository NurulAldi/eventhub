import type { PoolClient } from "pg";

/**
 * Fondasi monetisasi: katalog produk, entitlement akses posting, dan audit.
 * Non-destruktif; tidak menyentuh users.email_verified.
 * Harga bersifat hipotesis pilot (IDR) dan dapat diubah lewat UPDATE products.
 */
export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE products (
      id SERIAL PRIMARY KEY,
      sku VARCHAR(64) NOT NULL UNIQUE,
      kind VARCHAR(32) NOT NULL
        CHECK (kind IN ('posting_access', 'listing_extension', 'category_pin', 'featured')),
      name VARCHAR(150) NOT NULL,
      price_idr INTEGER NOT NULL CHECK (price_idr > 0),
      currency CHAR(3) NOT NULL DEFAULT 'IDR',
      duration_days INTEGER NOT NULL CHECK (duration_days > 0),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    INSERT INTO products (sku, kind, name, price_idr, duration_days) VALUES
      ('posting_30d',  'posting_access',    'Akses Posting 1 Bulan',        19900,  30),
      ('posting_365d', 'posting_access',    'Akses Posting 1 Tahun',       159000, 365),
      ('extend_7d',    'listing_extension', 'Perpanjangan Tampil 7 Hari',    9900,   7),
      ('extend_30d',   'listing_extension', 'Perpanjangan Tampil 1 Bulan',  24900,  30),
      ('pin_7d',       'category_pin',      'Pin Kategori 7 Hari',          19900,   7),
      ('pin_30d',      'category_pin',      'Pin Kategori 30 Hari',         49900,  30),
      ('featured_7d',  'featured',          'Featured Global 7 Hari',       39900,   7),
      ('featured_30d', 'featured',          'Featured Global 30 Hari',      99900,  30);

    CREATE TABLE posting_entitlements (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      source VARCHAR(32) NOT NULL
        CHECK (source IN ('purchase', 'admin_grant', 'legacy_rollout')),
      -- order_id diisi saat tabel orders tersedia (migration pembayaran); FK ditambahkan di sana.
      order_id UUID,
      granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
      note TEXT,
      starts_at TIMESTAMPTZ NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (expires_at > starts_at)
    );

    CREATE INDEX idx_posting_entitlements_user
      ON posting_entitlements (user_id, expires_at DESC);

    -- Grant transisi legacy hanya satu kali per akun (idempoten).
    CREATE UNIQUE INDEX idx_posting_entitlements_legacy_once
      ON posting_entitlements (user_id)
      WHERE source = 'legacy_rollout';

    -- Satu entitlement per order pembelian.
    CREATE UNIQUE INDEX idx_posting_entitlements_order_once
      ON posting_entitlements (order_id)
      WHERE order_id IS NOT NULL;

    CREATE TABLE entitlement_audit (
      id BIGSERIAL PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      entitlement_id UUID REFERENCES posting_entitlements(id) ON DELETE SET NULL,
      actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
      action VARCHAR(32) NOT NULL
        CHECK (action IN ('grant', 'revoke', 'extend', 'legacy_rollout')),
      detail JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX idx_entitlement_audit_user
      ON entitlement_audit (user_id, created_at DESC);
  `);
}

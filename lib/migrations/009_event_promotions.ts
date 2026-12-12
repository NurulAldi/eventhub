import type { PoolClient } from "pg";

/**
 * Pin Kategori & Featured Global. Satu event hanya boleh punya satu penempatan
 * (reserved/active). Kapasitas dihitung di transaksi dengan advisory lock.
 */
export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE event_promotions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      event_id VARCHAR(64) NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
      order_id UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
      type VARCHAR(16) NOT NULL CHECK (type IN ('pin', 'featured')),
      -- Kategori event saat dibeli; wajib untuk pin, kosong untuk featured.
      category VARCHAR(100),
      duration_days INTEGER NOT NULL CHECK (duration_days > 0),
      status VARCHAR(16) NOT NULL DEFAULT 'reserved'
        CHECK (status IN ('reserved', 'active', 'expired', 'cancelled')),
      reserved_until TIMESTAMPTZ,
      starts_at TIMESTAMPTZ,
      ends_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK ((type = 'pin' AND category IS NOT NULL) OR (type = 'featured' AND category IS NULL)),
      CHECK (status <> 'active' OR (starts_at IS NOT NULL AND ends_at IS NOT NULL AND ends_at > starts_at)),
      CHECK (status <> 'reserved' OR reserved_until IS NOT NULL)
    );

    -- Satu penempatan aktif/tertahan per event: Pin dan Featured tidak ditumpuk.
    CREATE UNIQUE INDEX idx_event_promotions_one_per_event
      ON event_promotions (event_id)
      WHERE status IN ('reserved', 'active');

    CREATE INDEX idx_event_promotions_active
      ON event_promotions (type, LOWER(category), starts_at)
      WHERE status = 'active';
  `);
}

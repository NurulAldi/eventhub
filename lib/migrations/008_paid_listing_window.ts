import type { PoolClient } from "pg";

/**
 * Masa tampil berbayar. Kolom NULL berarti kebijakan bawaan berlaku
 * (listing = event_ends_at + 7 hari, arsip = event_ends_at + 8 hari), sehingga
 * perubahan jadwal event tidak membuat nilai tersimpan menjadi usang.
 * Kolom hanya terisi setelah perpanjangan dibayar. Tidak ada baris yang dihapus.
 */
export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    ALTER TABLE events
      ADD COLUMN IF NOT EXISTS listing_expires_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS archive_expires_at TIMESTAMPTZ;

    ALTER TABLE events
      ADD CONSTRAINT events_archive_after_listing
      CHECK (
        listing_expires_at IS NULL
        OR archive_expires_at IS NULL
        OR archive_expires_at > listing_expires_at
      );

    -- Cron pengarsipan membaca expiry efektif; index parsial untuk event yang diperpanjang.
    CREATE INDEX IF NOT EXISTS idx_events_extended_archive
      ON events (archive_expires_at)
      WHERE archive_expires_at IS NOT NULL AND archived_at IS NULL;
  `);
}

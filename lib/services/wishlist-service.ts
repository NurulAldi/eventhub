import { query, queryOne } from "@/lib/db";
import { Event } from "@/types";
import { DatabaseEventRow, mapRowToEvent, syncEventStatuses } from "./event-service";

/**
 * Status event yang masih dianggap aktif/tampil. Event dengan status lain
 * (pending_review, needs_revision, rejected, completed, cancelled, dst.)
 * tidak boleh tersisa di wishlist pengguna.
 */
export const ACTIVE_WISHLIST_EVENT_STATUSES = ["active", "published"] as const;

const activeStatusList = ACTIVE_WISHLIST_EVENT_STATUSES.map((status) => `'${status}'`).join(", ");

/**
 * Menghapus event yang sudah tidak aktif dari wishlist semua pengguna.
 * Dipanggil setelah status event berubah dan setelah sinkronisasi status otomatis.
 * @returns jumlah baris wishlist yang dihapus
 */
export async function removeInactiveEventsFromWishlists(eventIds?: string[]): Promise<number> {
  const params: unknown[] = [];
  let filter = "";
  if (eventIds) {
    if (eventIds.length === 0) return 0;
    params.push(eventIds);
    filter = `AND w.event_id = ANY($1::varchar[])`;
  }

  // Sebelum menghapus event yang dibatalkan dari wishlist, kirim notifikasi
  // pembatalan ke pengguna yang menyimpannya (bila preferensi update_event aktif).
  await query(
    `INSERT INTO user_notifications (id, user_id, role, title, message, href, read)
     SELECT
       'cancelled-' || e.id,
       w.user_id,
       'user',
       'Event dibatalkan',
       'Event ' || e.title || ' telah dibatalkan oleh penyelenggara.',
       '/event/' || e.id,
       FALSE
     FROM user_wishlists w
     JOIN events e ON e.id = w.event_id
     LEFT JOIN notification_preferences p ON p.user_id = w.user_id
     WHERE e.status = 'cancelled'
       AND e.archived_at IS NULL
       AND COALESCE(p.update_event, TRUE) = TRUE
       ${filter}
     ON CONFLICT (user_id, id) DO NOTHING`,
    params
  );

  const result = await query(
    `DELETE FROM user_wishlists w
     USING events e
     WHERE w.event_id = e.id
       AND (e.status NOT IN (${activeStatusList}) OR e.archived_at IS NOT NULL)
       ${filter}
     RETURNING w.event_id`,
    params
  );
  return result.length;
}

/**
 * Mengambil daftar eventId yang dibookmark oleh pengguna
 */
export async function getUserWishlistEventIds(userId: string): Promise<string[]> {
  if (!userId) return [];
  await syncEventStatuses();
  const rows = await query<{ event_id: string }>(
    `SELECT w.event_id
     FROM user_wishlists w
     JOIN events e ON e.id = w.event_id
     WHERE w.user_id = $1
       AND e.archived_at IS NULL
       AND e.status IN (${activeStatusList})
       AND (e.event_type = 'information' OR COALESCE(e.listing_expires_at, e.event_ends_at + INTERVAL '7 days') > CURRENT_TIMESTAMP)
     ORDER BY w.created_at DESC`,
    [userId]
  );
  return rows.map((r) => r.event_id);
}

/**
 * Mengambil seluruh event yang ada di wishlist pengguna beserta datanya
 * Menghilangkan event yang sudah dihapus oleh admin
 */
export async function getUserWishlistEvents(userId: string): Promise<Event[]> {
  if (!userId) return [];
  await syncEventStatuses();
  const sql = `
    SELECT e.*
    FROM user_wishlists w
    JOIN events e ON w.event_id = e.id
    WHERE w.user_id = $1
      AND e.archived_at IS NULL
      AND e.status IN (${activeStatusList})
      AND (e.event_type = 'information' OR COALESCE(e.listing_expires_at, e.event_ends_at + INTERVAL '7 days') > CURRENT_TIMESTAMP)
    ORDER BY w.created_at DESC;
  `;
  const rows = await query<DatabaseEventRow>(sql, [userId]);
  return rows.map(mapRowToEvent);
}

/**
 * Memeriksa apakah event tertentu ada di wishlist pengguna
 */
export async function isEventInWishlist(userId: string, eventId: string): Promise<boolean> {
  if (!userId || !eventId) return false;
  await syncEventStatuses();
  const row = await queryOne<{ user_id: string }>(
    `SELECT w.user_id
     FROM user_wishlists w
     JOIN events e ON e.id = w.event_id
     WHERE w.user_id = $1 AND w.event_id = $2
       AND e.archived_at IS NULL
       AND e.status IN (${activeStatusList})
       AND (e.event_type = 'information' OR COALESCE(e.listing_expires_at, e.event_ends_at + INTERVAL '7 days') > CURRENT_TIMESTAMP)`,
    [userId, eventId]
  );
  return !!row;
}

/**
 * Toggle bookmark event untuk pengguna
 */
export async function toggleUserWishlist(
  userId: string,
  eventId: string
): Promise<{ isInWishlist: boolean }> {
  if (!userId) throw new Error("User belum login.");
  if (!eventId) throw new Error("ID event wajib diisi.");
  await syncEventStatuses();

  // Pastikan event ada di database
  const event = await queryOne<{
    id: string;
    status: string;
    event_type: string;
    event_ends_at: Date | string | null;
    listing_expires_at: Date | string | null;
    archived_at: Date | string | null;
  }>(
    `SELECT id, status, event_type, event_ends_at, listing_expires_at, archived_at FROM events WHERE id = $1`,
    [eventId]
  );
  if (!event) {
    throw new Error("Event tidak ditemukan.");
  }

  const existing = await queryOne<{ user_id: string }>(
    `SELECT user_id FROM user_wishlists WHERE user_id = $1 AND event_id = $2`,
    [userId, eventId]
  );

  if (existing) {
    await query(
      `DELETE FROM user_wishlists WHERE user_id = $1 AND event_id = $2`,
      [userId, eventId]
    );
    return { isInWishlist: false };
  } else {
    // Event yang tidak aktif tidak boleh masuk wishlist.
    const effectiveExpiryMs = event.listing_expires_at
      ? new Date(event.listing_expires_at).getTime()
      : event.event_ends_at
        ? new Date(event.event_ends_at).getTime() + 7 * 24 * 60 * 60 * 1000
        : null;
    if (
      event.archived_at ||
      (event.event_type !== "information" && (effectiveExpiryMs === null || effectiveExpiryMs <= Date.now())) ||
      !ACTIVE_WISHLIST_EVENT_STATUSES.includes(event.status as (typeof ACTIVE_WISHLIST_EVENT_STATUSES)[number])
    ) {
      throw new Error("Event ini tidak aktif sehingga tidak dapat disimpan ke wishlist.");
    }
    await query(
      `INSERT INTO user_wishlists (user_id, event_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, event_id) DO NOTHING`,
      [userId, eventId]
    );
    return { isInWishlist: true };
  }
}

/**
 * Menambahkan event ke wishlist
 */
export async function addToUserWishlist(userId: string, eventId: string): Promise<boolean> {
  if (!userId || !eventId) return false;
  await syncEventStatuses();
  const res = await query(
    `INSERT INTO user_wishlists (user_id, event_id)
     SELECT $1, id
     FROM events
     WHERE id = $2
       AND archived_at IS NULL
       AND status IN (${activeStatusList})
       AND (event_type = 'information' OR COALESCE(listing_expires_at, event_ends_at + INTERVAL '7 days') > CURRENT_TIMESTAMP)
     ON CONFLICT (user_id, event_id) DO NOTHING
     RETURNING event_id`,
    [userId, eventId]
  );
  return res.length > 0;
}

/**
 * Menghapus event dari wishlist
 */
export async function removeFromUserWishlist(userId: string, eventId: string): Promise<boolean> {
  if (!userId || !eventId) return false;
  await query(
    `DELETE FROM user_wishlists WHERE user_id = $1 AND event_id = $2`,
    [userId, eventId]
  );
  return true;
}

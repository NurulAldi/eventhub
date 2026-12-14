import type { PoolClient } from "pg";
import { query, queryOne } from "@/lib/db";
import { isAutomatedPaymentActive } from "@/lib/monetization/config";
import {
  PROMOTION_CAPACITY,
  fittingDurations,
  getPromotionEligibility,
  hasCapacity,
  promotionLockKey,
  PROMOTION_DURATIONS,
  type PromotableEvent,
  type PromotionEligibility,
  type PromotionType,
} from "@/lib/monetization/promotion-rules";

export class PromotionError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

export interface PromotionEventRow {
  id: string;
  title: string;
  category: string;
  created_by: string | null;
  event_type: string | null;
  status: string;
  event_ends_at: Date | string | null;
  archived_at: Date | string | null;
}

export const PROMOTION_EVENT_COLUMNS =
  "id, title, category, created_by, event_type, status, event_ends_at, archived_at";

export function toPromotable(row: PromotionEventRow): PromotableEvent {
  return {
    eventType: row.event_type,
    status: row.status,
    eventEndsAt: row.event_ends_at ? new Date(row.event_ends_at) : null,
    archivedAt: row.archived_at ? new Date(row.archived_at) : null,
  };
}

/** Bersihkan penempatan kedaluwarsa agar slot dan unique index segera bebas. */
export async function releaseStalePromotions(client?: PoolClient): Promise<void> {
  const run = (sql: string) => (client ? client.query(sql) : query(sql));
  await run(`UPDATE event_promotions SET status = 'expired', updated_at = CURRENT_TIMESTAMP
              WHERE id IN (
                SELECT id FROM event_promotions
                WHERE status = 'active' AND ends_at <= CURRENT_TIMESTAMP
                FOR UPDATE SKIP LOCKED
              )`);
  await run(`UPDATE event_promotions SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
              WHERE id IN (
                SELECT id FROM event_promotions
                WHERE status = 'reserved' AND reserved_until <= CURRENT_TIMESTAMP
                FOR UPDATE SKIP LOCKED
              )`);
}

/** Kunci advisory transaksi per slot (Featured global / Pin per kategori). */
async function lockSlot(client: PoolClient, type: PromotionType, category: string | null) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [promotionLockKey(type, category)]);
}

/** Jumlah slot terisi: aktif + reservasi yang belum kedaluwarsa. */
async function countOccupied(
  client: PoolClient,
  type: PromotionType,
  category: string | null,
  excludeOrderId?: string
): Promise<number> {
  const { rows } = await client.query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM event_promotions
      WHERE type = $1
        AND ($2::text IS NULL OR LOWER(category) = LOWER($2))
        AND ($3::uuid IS NULL OR order_id <> $3::uuid)
        AND ((status = 'active' AND ends_at > CURRENT_TIMESTAMP)
          OR (status = 'reserved' AND reserved_until > CURRENT_TIMESTAMP))`,
    [type, type === "pin" ? category : null, excludeOrderId ?? null]
  );
  return Number(rows[0].n);
}

async function eventHasPlacement(client: PoolClient, eventId: string, excludeOrderId?: string) {
  const { rowCount } = await client.query(
    `SELECT 1 FROM event_promotions
      WHERE event_id = $1 AND status IN ('reserved', 'active')
        AND ($2::uuid IS NULL OR order_id <> $2::uuid)
        AND (status = 'reserved' AND reserved_until > CURRENT_TIMESTAMP
             OR status = 'active' AND ends_at > CURRENT_TIMESTAMP)`,
    [eventId, excludeOrderId ?? null]
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Reservasi slot di dalam transaksi checkout. Jika penuh atau event tidak layak,
 * melempar PromotionError sebelum order dibuat dan sebelum uang diminta.
 * `orderId` diberikan setelah order dibuat (lihat attachReservation).
 */
export async function assertCanReserve(
  client: PoolClient,
  event: PromotionEventRow,
  type: PromotionType,
  durationDays: number
): Promise<void> {
  const category = type === "pin" ? event.category : null;
  await lockSlot(client, type, category);
  await releaseStalePromotions(client);

  const lockedEvent = (
    await client.query<PromotionEventRow>(
      `SELECT ${PROMOTION_EVENT_COLUMNS} FROM events WHERE id = $1 FOR SHARE`,
      [event.id]
    )
  ).rows[0];
  if (!lockedEvent) throw new PromotionError("Event tidak ditemukan.", 404);

  const eligibility = getPromotionEligibility(toPromotable(lockedEvent), durationDays, new Date());
  if (!eligibility.eligible) throw new PromotionError(eligibility.message ?? "Event tidak layak.", 409);
  if (await eventHasPlacement(client, event.id)) {
    throw new PromotionError("Event ini sudah memiliki promosi aktif atau sedang diproses.", 409);
  }
  if (!hasCapacity(await countOccupied(client, type, category))) {
    throw new PromotionError(
      type === "featured"
        ? "Slot Featured Global sedang penuh. Coba lagi nanti."
        : `Slot Pin untuk kategori ${event.category} sedang penuh. Coba lagi nanti.`,
      409
    );
  }
}

export async function createReservation(
  client: PoolClient,
  params: {
    eventId: string;
    orderId: string;
    type: PromotionType;
    category: string | null;
    durationDays: number;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO event_promotions
       (event_id, order_id, type, category, duration_days, status, reserved_until)
     SELECT $1, o.id, $3, $4, $5, 'reserved', o.expires_at FROM orders o WHERE o.id = $2`,
    [params.eventId, params.orderId, params.type, params.type === "pin" ? params.category : null, params.durationDays]
  );
}

/** Lepas reservasi saat order tidak jadi dibayar (expired/failed/cancelled). */
export async function cancelReservationForOrder(client: PoolClient, orderId: string): Promise<void> {
  await client.query(
    `UPDATE event_promotions SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
      WHERE order_id = $1 AND status = 'reserved'`,
    [orderId]
  );
}

/**
 * Fulfillment: ubah reservasi menjadi aktif sejak waktu bayar. Dicek ulang di bawah
 * lock yang sama dengan checkout (event masih layak, slot masih ada) karena callback
 * dapat tiba setelah reservasi dilepas. Mengembalikan false bila manfaat tidak dapat
 * diberikan (pemanggil mengalihkan order ke refund).
 */
export async function activatePromotionForOrder(
  client: PoolClient,
  orderId: string,
  paidAt: Date
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const initialPromo = (
    await client.query<{
      id: string;
      event_id: string;
      type: PromotionType;
      category: string | null;
      duration_days: number;
      status: string;
    }>("SELECT id, event_id, type, category, duration_days, status FROM event_promotions WHERE order_id = $1", [
      orderId,
    ])
  ).rows[0];
  if (!initialPromo) return { ok: false, reason: "Reservasi promosi tidak ditemukan." };
  if (initialPromo.status === "active") return { ok: true };

  await lockSlot(client, initialPromo.type, initialPromo.category);
  await releaseStalePromotions(client);

  const promo = (
    await client.query<{
      id: string;
      event_id: string;
      type: PromotionType;
      category: string | null;
      duration_days: number;
      status: string;
    }>("SELECT id, event_id, type, category, duration_days, status FROM event_promotions WHERE order_id = $1 FOR UPDATE", [
      orderId,
    ])
  ).rows[0];
  if (!promo) return { ok: false, reason: "Reservasi promosi tidak ditemukan." };
  if (promo.status === "active") return { ok: true };

  const event = (
    await client.query<PromotionEventRow>(
      `SELECT ${PROMOTION_EVENT_COLUMNS} FROM events WHERE id = $1 FOR UPDATE`,
      [promo.event_id]
    )
  ).rows[0];
  if (!event) return { ok: false, reason: "Event tidak ditemukan." };

  const targetCategory = promo.type === "pin" ? event.category : promo.category;
  if (
    promo.type === "pin" &&
    (promo.category ?? "").toLowerCase() !== event.category.toLowerCase()
  ) {
    await lockSlot(client, promo.type, targetCategory);
    await releaseStalePromotions(client);
  }

  const eligibility = getPromotionEligibility(toPromotable(event), promo.duration_days, paidAt);
  if (!eligibility.eligible) return { ok: false, reason: eligibility.message ?? "Event tidak layak." };
  if (await eventHasPlacement(client, event.id, orderId)) {
    return { ok: false, reason: "Event sudah memiliki promosi lain." };
  }
  if (!hasCapacity(await countOccupied(client, promo.type, targetCategory, orderId))) {
    return { ok: false, reason: "Slot promosi sudah penuh saat pembayaran diterima." };
  }

  await client.query(
    `UPDATE event_promotions
        SET status = 'active',
            category = $4,
            starts_at = $2::timestamptz,
            ends_at = $2::timestamptz + ($3 * INTERVAL '1 day'),
            reserved_until = NULL,
            updated_at = CURRENT_TIMESTAMP
      WHERE id = $1`,
    [promo.id, paidAt, promo.duration_days, targetCategory]
  );
  return { ok: true };
}

export interface PromotionOffer {
  event: { id: string; title: string; category: string; status: string };
  eligibility: PromotionEligibility;
  current: {
    orderId: string | null;
    type: PromotionType;
    category: string | null;
    endsAt: string | null;
    status: string;
    redirectUrl: string | null;
    expiresAt: string | null;
  } | null;
  options: {
    sku: string;
    type: PromotionType;
    name: string;
    priceIdr: number;
    durationDays: number;
    slotsLeft: number;
  }[];
}

/** Penawaran Pin/Featured untuk pemilik event; hanya durasi yang muat yang ditawarkan. */
export async function getPromotionOffer(userId: string, eventId: string): Promise<PromotionOffer | null> {
  await releaseStalePromotions();
  const row = await queryOne<PromotionEventRow>(
    `SELECT ${PROMOTION_EVENT_COLUMNS} FROM events WHERE id = $1`,
    [eventId]
  );
  if (!row || row.created_by !== userId) return null;

  const now = new Date();
  const promotable = toPromotable(row);
  const eligibility = getPromotionEligibility(promotable, Math.min(...PROMOTION_DURATIONS), now);

  const currentRow = await queryOne<{
    order_id: string | null;
    type: PromotionType;
    category: string | null;
    ends_at: Date | string | null;
    status: string;
    provider_redirect_url: string | null;
    expires_at: Date | string | null;
  }>(
    `SELECT ep.order_id, ep.type, ep.category, ep.ends_at, ep.status, o.provider_redirect_url, o.expires_at
       FROM event_promotions ep
       LEFT JOIN orders o ON o.id = ep.order_id
      WHERE ep.event_id = $1 AND ep.status IN ('reserved', 'active') LIMIT 1`,
    [eventId]
  );
  const current = currentRow
    ? {
        orderId: currentRow.order_id ?? null,
        type: currentRow.type,
        category: currentRow.category,
        endsAt: currentRow.ends_at ? new Date(currentRow.ends_at).toISOString() : null,
        status: currentRow.status,
        redirectUrl: isAutomatedPaymentActive() ? (currentRow.provider_redirect_url ?? null) : null,
        expiresAt: currentRow.expires_at ? new Date(currentRow.expires_at).toISOString() : null,
      }
    : null;

  let options: PromotionOffer["options"] = [];
  if (eligibility.eligible && !current) {
    const fits = new Set(fittingDurations(promotable, now, PROMOTION_DURATIONS));
    const products = await query<{ sku: string; kind: string; name: string; price_idr: number; duration_days: number }>(
      `SELECT sku, kind, name, price_idr, duration_days FROM products
        WHERE kind IN ('category_pin', 'featured') AND is_active = TRUE
        ORDER BY kind, duration_days`
    );
    const occupied = async (type: PromotionType) => {
      const r = await queryOne<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM event_promotions
          WHERE type = $1 AND ($2::text IS NULL OR LOWER(category) = LOWER($2))
            AND ((status = 'active' AND ends_at > CURRENT_TIMESTAMP)
              OR (status = 'reserved' AND reserved_until > CURRENT_TIMESTAMP))`,
        [type, type === "pin" ? row.category : null]
      );
      return Number(r?.n ?? 0);
    };
    const used = { pin: await occupied("pin"), featured: await occupied("featured") };
    options = products
      .filter((p) => fits.has(p.duration_days))
      .map((p) => {
        const type: PromotionType = p.kind === "featured" ? "featured" : "pin";
        return {
          sku: p.sku,
          type,
          name: p.name,
          priceIdr: p.price_idr,
          durationDays: p.duration_days,
          slotsLeft: Math.max(0, PROMOTION_CAPACITY - used[type]),
        };
      });
  }

  return {
    event: { id: row.id, title: row.title, category: row.category, status: row.status },
    eligibility,
    current,
    options,
  };
}

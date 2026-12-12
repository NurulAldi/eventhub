import { DAY_MS } from "@/lib/monetization/config";

export const PROMOTION_CAPACITY = 3;
export const PROMOTION_DURATIONS = [7, 30] as const;

export type PromotionType = "pin" | "featured";

export interface PromotableEvent {
  eventType?: string | null;
  status: string;
  eventEndsAt: Date | null;
  archivedAt?: Date | null;
}

export type PromotionDenial = "not_event" | "archived" | "status" | "ended" | "too_short";

const MESSAGES: Record<PromotionDenial, string> = {
  not_event: "Hanya event yang dapat dipromosikan.",
  archived: "Event yang sudah diarsipkan tidak dapat dipromosikan.",
  status: "Hanya event yang sudah disetujui dan tampil publik yang dapat dipromosikan.",
  ended: "Event yang sudah selesai tidak dapat dipromosikan.",
  too_short: "Sisa waktu event tidak cukup untuk durasi promosi ini.",
};

export interface PromotionEligibility {
  eligible: boolean;
  reason?: PromotionDenial;
  message?: string;
}

/**
 * Event layak dipromosikan selama seluruh durasi (dihitung sejak `at`, yaitu
 * waktu pembayaran) muat sebelum event berakhir.
 */
export function getPromotionEligibility(
  e: PromotableEvent,
  durationDays: number,
  at: Date
): PromotionEligibility {
  const deny = (reason: PromotionDenial): PromotionEligibility => ({
    eligible: false,
    reason,
    message: MESSAGES[reason],
  });
  if (e.eventType && e.eventType !== "event") return deny("not_event");
  if (e.archivedAt) return deny("archived");
  if (!["active", "published"].includes(e.status)) return deny("status");
  if (!e.eventEndsAt || e.eventEndsAt.getTime() <= at.getTime()) return deny("ended");
  if (at.getTime() + durationDays * DAY_MS > e.eventEndsAt.getTime()) return deny("too_short");
  return { eligible: true };
}

/** Durasi yang muat seluruhnya; durasi lain tidak boleh ditawarkan. */
export function fittingDurations(e: PromotableEvent, at: Date, offered: readonly number[]): number[] {
  return offered.filter((d) => getPromotionEligibility(e, d, at).eligible);
}

export function hasCapacity(occupied: number): boolean {
  return occupied < PROMOTION_CAPACITY;
}

export function promotionKindToType(kind: string): PromotionType | null {
  if (kind === "category_pin") return "pin";
  if (kind === "featured") return "featured";
  return null;
}

/** Kunci advisory lock: Featured global satu kunci, Pin satu kunci per kategori. */
export function promotionLockKey(type: PromotionType, category: string | null): string {
  return type === "featured" ? "promo:featured" : `promo:pin:${(category ?? "").trim().toLowerCase()}`;
}

/**
 * Fragmen ORDER BY bersama untuk semua daftar publik.
 *  - Featured: hanya bila tidak ada filter kategori (beranda / "Semua kategori").
 *  - Pin: hanya bila ada filter kategori dan kategorinya sama.
 * Di dalam kelompok promosi: starts_at, event_ends_at, id. Selebihnya urutan biasa.
 * `categoryParam` adalah nomor placeholder ($n) untuk filter kategori, bila ada.
 */
export function buildPromotionOrderSql(categoryParam?: number): string {
  const active = `p.event_id = events.id AND p.status = 'active'
        AND p.starts_at <= CURRENT_TIMESTAMP AND p.ends_at > CURRENT_TIMESTAMP`;
  const match = categoryParam
    ? `p.type = 'pin' AND LOWER(p.category) = LOWER($${categoryParam})`
    : `p.type = 'featured'`;
  const group = `(SELECT 1 FROM event_promotions p WHERE ${active} AND ${match} LIMIT 1)`;
  const startsAt = `(SELECT p.starts_at FROM event_promotions p WHERE ${active} AND ${match} LIMIT 1)`;
  return `CASE WHEN ${group} IS NOT NULL THEN 0 ELSE 1 END ASC,
      ${startsAt} ASC NULLS LAST,
      CASE WHEN ${group} IS NOT NULL THEN event_ends_at END ASC NULLS LAST,
      CASE WHEN ${group} IS NOT NULL THEN id END ASC NULLS LAST`;
}

/** Kolom tambahan untuk label promosi (penempatan aktif apa pun) pada daftar publik. */
export const PROMOTION_LABEL_COLUMNS = `
  (SELECT p.type FROM event_promotions p
    WHERE p.event_id = events.id AND p.status = 'active'
      AND p.starts_at <= CURRENT_TIMESTAMP AND p.ends_at > CURRENT_TIMESTAMP LIMIT 1) AS promo_type,
  (SELECT p.category FROM event_promotions p
    WHERE p.event_id = events.id AND p.status = 'active'
      AND p.starts_at <= CURRENT_TIMESTAMP AND p.ends_at > CURRENT_TIMESTAMP LIMIT 1) AS promo_category`;

export function promotionLabel(type: PromotionType, category?: string | null): string {
  return type === "featured" ? "Featured · Promosi" : `Pin · ${category ?? ""} · Promosi`;
}

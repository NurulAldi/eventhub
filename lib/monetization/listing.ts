import { DAY_MS } from "@/lib/monetization/config";

/** Kebijakan bawaan: tampil 7 hari setelah selesai, tersembunyi 1 hari, lalu arsip. */
export const DEFAULT_LISTING_DAYS = 7;
export const HIDDEN_DAYS_BEFORE_ARCHIVE = 1;

export interface ListingState {
  eventType?: string | null;
  status: string;
  eventEndsAt: Date | null;
  listingExpiresAt?: Date | null;
  archiveExpiresAt?: Date | null;
  archivedAt?: Date | null;
}

export function effectiveListingExpiresAt(s: ListingState): Date | null {
  if (s.listingExpiresAt) return s.listingExpiresAt;
  return s.eventEndsAt ? new Date(s.eventEndsAt.getTime() + DEFAULT_LISTING_DAYS * DAY_MS) : null;
}

export function effectiveArchiveExpiresAt(s: ListingState): Date | null {
  if (s.archiveExpiresAt) return s.archiveExpiresAt;
  return s.eventEndsAt
    ? new Date(s.eventEndsAt.getTime() + (DEFAULT_LISTING_DAYS + HIDDEN_DAYS_BEFORE_ARCHIVE) * DAY_MS)
    : null;
}

export type IneligibleReason =
  | "not_event"
  | "not_ended"
  | "status"
  | "archived"
  | "grace_over";

export interface ExtensionEligibility {
  eligible: boolean;
  reason?: IneligibleReason;
  message?: string;
}

const MESSAGES: Record<IneligibleReason, string> = {
  not_event: "Hanya event yang dapat diperpanjang masa tampilnya.",
  not_ended: "Perpanjangan tersedia setelah event selesai.",
  status: "Event yang dibatalkan atau belum disetujui tidak dapat diperpanjang.",
  archived: "Event yang sudah diarsipkan tidak dapat dipulihkan melalui pembelian.",
  grace_over: "Masa tenggang perpanjangan sudah berakhir.",
};

/**
 * Perpanjangan hanya selama masa tenggang: setelah event selesai dan sebelum
 * tanggal arsip efektif. `at` adalah waktu pembayaran (atau sekarang saat checkout).
 */
export function getExtensionEligibility(s: ListingState, at: Date): ExtensionEligibility {
  const deny = (reason: IneligibleReason): ExtensionEligibility => ({
    eligible: false,
    reason,
    message: MESSAGES[reason],
  });

  if (s.eventType && s.eventType !== "event") return deny("not_event");
  if (s.archivedAt) return deny("archived");
  if (!["active", "published", "completed"].includes(s.status)) return deny("status");
  if (!s.eventEndsAt || s.eventEndsAt.getTime() > at.getTime()) return deny("not_ended");
  const archiveAt = effectiveArchiveExpiresAt(s);
  if (!archiveAt || at.getTime() >= archiveAt.getTime()) return deny("grace_over");
  return { eligible: true };
}

export interface ExtensionWindow {
  listingExpiresAt: Date;
  archiveExpiresAt: Date;
}

/**
 * Listing aktif: tambah dari listing_expires_at saat ini. Listing sudah berakhir
 * (masa tersembunyi): mulai dari waktu pembayaran. Arsip selalu 1 hari setelah listing.
 */
export function computeExtensionWindow(s: ListingState, paidAt: Date, days: number): ExtensionWindow {
  if (!Number.isInteger(days) || days <= 0) {
    throw new Error("Durasi perpanjangan harus bilangan bulat positif.");
  }
  const currentListing = effectiveListingExpiresAt(s);
  const base =
    currentListing && currentListing.getTime() > paidAt.getTime() ? currentListing : paidAt;
  const listingExpiresAt = new Date(base.getTime() + days * DAY_MS);
  return {
    listingExpiresAt,
    archiveExpiresAt: new Date(listingExpiresAt.getTime() + HIDDEN_DAYS_BEFORE_ARCHIVE * DAY_MS),
  };
}

export function isListingVisible(s: ListingState, now: Date): boolean {
  const until = effectiveListingExpiresAt(s);
  return !s.archivedAt && !!until && until.getTime() > now.getTime();
}

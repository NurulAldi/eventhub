import { query, queryOne } from "@/lib/db";
import {
  effectiveArchiveExpiresAt,
  effectiveListingExpiresAt,
  getExtensionEligibility,
  type ExtensionEligibility,
  type ListingState,
} from "@/lib/monetization/listing";

export interface ExtensionOption {
  sku: string;
  name: string;
  priceIdr: number;
  durationDays: number;
}

export interface ExtensionOffer {
  event: { id: string; title: string; status: string; eventEndsAt: string | null };
  eligibility: ExtensionEligibility;
  /** Batas tampil publik & arsip yang berlaku saat ini (bawaan atau hasil perpanjangan). */
  listingExpiresAt: string | null;
  archiveExpiresAt: string | null;
  options: ExtensionOption[];
}

interface Row {
  id: string;
  title: string;
  created_by: string | null;
  event_type: string | null;
  status: string;
  event_ends_at: Date | string | null;
  listing_expires_at: Date | string | null;
  archive_expires_at: Date | string | null;
  archived_at: Date | string | null;
}

/** Penawaran perpanjangan untuk pemilik event; null jika event bukan milik user. */
export async function getExtensionOffer(
  userId: string,
  eventId: string
): Promise<ExtensionOffer | null> {
  const row = await queryOne<Row>(
    `SELECT id, title, created_by, event_type, status, event_ends_at,
            listing_expires_at, archive_expires_at, archived_at
       FROM events WHERE id = $1`,
    [eventId]
  );
  if (!row || row.created_by !== userId) return null;

  const d = (v: Date | string | null) => (v ? new Date(v) : null);
  const state: ListingState = {
    eventType: row.event_type,
    status: row.status,
    eventEndsAt: d(row.event_ends_at),
    listingExpiresAt: d(row.listing_expires_at),
    archiveExpiresAt: d(row.archive_expires_at),
    archivedAt: d(row.archived_at),
  };
  const eligibility = getExtensionEligibility(state, new Date());

  const options = eligibility.eligible
    ? (
        await query<{ sku: string; name: string; price_idr: number; duration_days: number }>(
          `SELECT sku, name, price_idr, duration_days FROM products
            WHERE kind = 'listing_extension' AND is_active = TRUE
            ORDER BY duration_days`
        )
      ).map((p) => ({
        sku: p.sku,
        name: p.name,
        priceIdr: p.price_idr,
        durationDays: p.duration_days,
      }))
    : [];

  return {
    event: {
      id: row.id,
      title: row.title,
      status: row.status,
      eventEndsAt: state.eventEndsAt?.toISOString() ?? null,
    },
    eligibility,
    listingExpiresAt: effectiveListingExpiresAt(state)?.toISOString() ?? null,
    archiveExpiresAt: effectiveArchiveExpiresAt(state)?.toISOString() ?? null,
    options,
  };
}

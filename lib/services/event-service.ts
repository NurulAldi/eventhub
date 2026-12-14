/**
 * Event Service Layer
 * Memisahkan logika bisnis, validasi, dan akses data database dari API Route Handlers.
 */

import { getPool, query, queryOne } from "@/lib/db";
import { PROMOTION_LABEL_COLUMNS, buildPromotionOrderSql } from "@/lib/monetization/promotion-rules";
import {
  associateEventStorageAssets,
  deleteStorageObjectPaths,
} from "@/lib/services/storage-service";
import { removeInactiveEventsFromWishlists } from "@/lib/services/wishlist-service";
import { DescriptionBlock, Event, EventCategory, EventStatus, EventTimeZone } from "@/types";
import {
  getEventScheduleTimestamps,
  type EventTimeZone as SupportedEventTimeZone,
} from "@/lib/event-time";

export interface EventFilters {
  category?: string;
  search?: string;
  price?: "semua" | "gratis" | "berbayar" | string;
  location?: "semua" | "online" | "offline" | string;
  status?: string;
  sortBy?: "terbaru" | "populer" | "deadline-terdekat" | "harga-rendah" | string;
}

export class EventDeletionConflictError extends Error {
  constructor() {
    super("Event tidak dapat dihapus karena sudah memiliki pendaftaran atau tiket.");
    this.name = "EventDeletionConflictError";
  }
}

export interface CreateEventDTO {
  id?: string;
  eventType?: "event" | "information";
  title: string;
  description: string;
  descriptionBlocks?: DescriptionBlock[];
  date: string;
  durationDays?: number;
  time?: string;
  timeZone?: EventTimeZone;
  location: string;
  latitude?: number;
  longitude?: number;
  eventMode?: "online" | "offline" | "hybrid";
  category: EventCategory | string;
  image?: string;
  price?: number;
  organizer: string;
  createdBy?: string;
  quota?: number;
  registeredCount?: number;
  status?: EventStatus;
  requirements?: string[];
  contactPic?: string;
  isPopular?: boolean;
  organizerType?: string;
  institution?: string;
  organizerContact?: string;
  registrationDeadline?: string;
  registrationUrl?: string;
  purpose?: string;
  targetParticipants?: string;
  speakers?: string;
  facilities?: string[];
  rejectionReason?: string;
}

export interface DatabaseEventRow {
  id: string;
  event_type?: "event" | "information" | null;
  title: string;
  description: string;
  description_blocks: unknown;
  date: string;
  duration_days?: number | null;
  time: string | null;
  time_zone?: string | null;
  event_starts_at?: Date | string | null;
  event_ends_at?: Date | string | null;
  archived_at?: Date | string | null;
  listing_expires_at?: Date | string | null;
  archive_expires_at?: Date | string | null;
  promo_type?: "pin" | "featured" | null;
  promo_category?: string | null;
  location: string;
  latitude?: number | null;
  longitude?: number | null;
  event_mode?: "online" | "offline" | "hybrid" | null;
  category: string;
  image: string;
  price: number;
  organizer: string;
  created_by?: string | null;
  quota: number;
  registered_count: number;
  status: string;
  requirements: unknown;
  contact_pic: string | null;
  is_popular: boolean;
  organizer_type?: string | null;
  institution?: string | null;
  organizer_contact?: string | null;
  registration_deadline?: string | null;
  registration_url?: string | null;
  purpose?: string | null;
  target_participants?: string | null;
  speakers?: string | null;
  facilities?: unknown;
  rejection_reason?: string | null;
  activated_at?: string | null;
  created_at: string;
  updated_at: string;
}

function getEventImageUrls(
  data: Pick<CreateEventDTO, "image" | "descriptionBlocks">
): Array<string | null | undefined> {
  return [
    data.image,
    ...(data.descriptionBlocks || [])
      .filter((block) =>
        block &&
        typeof block === "object" &&
        block.type === "image" &&
        typeof block.content === "string"
      )
      .map((block) => block.content),
  ];
}

/**
 * Mapper dari baris database PostgreSQL ke objek TypeScript Event
 */
export function mapRowToEvent(row: DatabaseEventRow): Event {
  let parsedRequirements: string[] = [];
  let parsedFacilities: string[] = [];
  const parsedDescriptionBlocks = Array.isArray(row.description_blocks)
    ? row.description_blocks as DescriptionBlock[]
    : [];
  if (Array.isArray(row.requirements)) {
    parsedRequirements = row.requirements;
  } else if (typeof row.requirements === "string") {
    try {
      parsedRequirements = JSON.parse(row.requirements);
    } catch {
      parsedRequirements = [];
    }
  }
  if (Array.isArray(row.facilities)) {
    parsedFacilities = row.facilities;
  } else if (typeof row.facilities === "string") {
    try {
      const parsed = JSON.parse(row.facilities);
      parsedFacilities = Array.isArray(parsed) ? parsed : row.facilities.split("\n").map((item) => item.trim()).filter(Boolean);
    } catch {
      parsedFacilities = row.facilities.split("\n").map((item) => item.trim()).filter(Boolean);
    }
  }

  return {
    id: String(row.id),
    eventType: row.event_type || "event",
    title: row.title,
    description: row.description,
    descriptionBlocks: parsedDescriptionBlocks,
    date: row.date,
    durationDays: row.duration_days !== null && row.duration_days !== undefined ? Number(row.duration_days) : 1,
    time: row.time || undefined,
    timeZone: (row.time_zone || "Asia/Jakarta") as EventTimeZone,
    eventStartsAt: row.event_starts_at ? new Date(row.event_starts_at).toISOString() : undefined,
    eventEndsAt: row.event_ends_at ? new Date(row.event_ends_at).toISOString() : undefined,
    archivedAt: row.archived_at ? new Date(row.archived_at).toISOString() : undefined,
    listingExpiresAt: row.listing_expires_at ? new Date(row.listing_expires_at).toISOString() : undefined,
    archiveExpiresAt: row.archive_expires_at ? new Date(row.archive_expires_at).toISOString() : undefined,
    promotion: row.promo_type
      ? { type: row.promo_type, category: row.promo_category ?? undefined }
      : undefined,
    location: row.location,
    latitude: row.latitude != null ? Number(row.latitude) : undefined,
    longitude: row.longitude != null ? Number(row.longitude) : undefined,
    eventMode: row.event_mode || undefined,
    category: row.category as EventCategory,
    image: row.image,
    price: Number(row.price) || 0,
    organizer: row.organizer,
    createdBy: row.created_by || undefined,
    quota: row.quota !== null && row.quota !== undefined ? Number(row.quota) : undefined,
    registeredCount: row.registered_count !== null && row.registered_count !== undefined ? Number(row.registered_count) : 0,
    status: (row.status as EventStatus) || "active",
    updatedAt: row.updated_at || undefined,
    requirements: parsedRequirements,
    contactPic: row.contact_pic || undefined,
    isPopular: Boolean(row.is_popular),
    organizerType: row.organizer_type || undefined,
    institution: row.institution || undefined,
    organizerContact: row.organizer_contact || undefined,
    registrationDeadline: row.registration_deadline || undefined,
    registrationUrl: row.registration_url || undefined,
    purpose: row.purpose || undefined,
    targetParticipants: row.target_participants || undefined,
    speakers: row.speakers || undefined,
    facilities: parsedFacilities,
    rejectionReason: row.rejection_reason || undefined,
  };
}

/**
 * Validasi data event sebelum disimpan
 */
export class EventConflictError extends Error {
  status = 409;
}

export function validateEventInput(
  data: Partial<CreateEventDTO>,
  isUpdate = false,
  options?: { requireCoordinates?: boolean }
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;
  const parseDate = (value: string | undefined) => {
    if (!value) return null;
    const match = datePattern.exec(value.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      return null;
    }
    return parsed;
  };
  const parseTimeRange = (value: string | undefined) => {
    if (!value) return null;
    const match = value.match(/^([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-3]):([0-5]\d)(?:\s*(?:WIB|WITA|WIT))?$/);
    if (!match) return null;
    if (Number(match[2]) % 5 !== 0 || Number(match[4]) % 5 !== 0) return null;
    return {
      start: Number(match[1]) * 60 + Number(match[2]),
      end: Number(match[3]) * 60 + Number(match[4]),
    };
  };

  if (!isUpdate || data.title !== undefined) {
    if (!data.title || data.title.trim().length < 3) {
      errors.push("Judul event wajib diisi minimal 3 karakter.");
    }
  }

  if (!isUpdate || data.description !== undefined) {
    if (!data.description || data.description.trim().length < 10) {
      errors.push("Deskripsi event wajib diisi minimal 10 karakter.");
    }
  }

  if (!isUpdate || data.date !== undefined) {
    if (!data.date || !data.date.trim()) {
      errors.push("Tanggal event wajib diisi.");
    }
  }

  const isInformation = data.eventType === "information";
  const effectiveEventMode = data.eventMode !== undefined ? data.eventMode : undefined;
  if (!isInformation && (!isUpdate || data.location !== undefined || (effectiveEventMode !== undefined && effectiveEventMode !== "online"))) {
    const isOnline = data.eventMode === "online";
    if (!isOnline) {
      if (data.location !== undefined && (!data.location || !data.location.trim())) {
        errors.push("Lokasi event wajib diisi.");
      } else if (!isUpdate && (!data.location || !data.location.trim())) {
        errors.push("Lokasi event wajib diisi.");
      }

      // Validasi koordinat hanya jika: (1) bukan update, atau
      // (2) salah satu koordinat secara eksplisit dikirim dalam payload update,
      // atau (3) mode event berubah dari online ke offline/hybrid.
      // Jangan validasi koordinat pada update yang hanya mengubah status/field lain.
      const coordinateSentExplicitly =
        data.latitude !== undefined ||
        data.longitude !== undefined ||
        Boolean(options?.requireCoordinates);
      if (!isUpdate || coordinateSentExplicitly) {
        if (
          data.latitude === undefined ||
          data.longitude === undefined ||
          !Number.isFinite(data.latitude) ||
          !Number.isFinite(data.longitude) ||
          data.latitude < -90 ||
          data.latitude > 90 ||
          data.longitude < -180 ||
          data.longitude > 180
        ) {
          errors.push("Titik lokasi pada peta wajib dipilih.");
        }
      }
    }
  }

  if (!isUpdate || data.category !== undefined) {
    if (!data.category || !data.category.trim()) {
      errors.push("Kategori event wajib diisi.");
    }
  }

  if (!isUpdate || data.organizer !== undefined) {
    if (!data.organizer || !data.organizer.trim()) {
      errors.push("Penyelenggara event wajib diisi.");
    }
  }

  const MAX_PG_INT4 = 2_147_483_647;
  if (
    data.price !== undefined &&
    (typeof data.price !== "number" || !Number.isInteger(data.price) || data.price < 0 || data.price > MAX_PG_INT4)
  ) {
    errors.push("Harga event harus berupa bilangan bulat positif atau 0 (gratis).");
  }

  const minQuota = isInformation ? 0 : 1;
  if (
    data.quota !== undefined &&
    (typeof data.quota !== "number" || !Number.isInteger(data.quota) || data.quota < minQuota || data.quota > MAX_PG_INT4)
  ) {
    errors.push(
      isInformation
        ? "Kuota event harus berupa bilangan bulat lebih besar atau sama dengan 0."
        : "Kuota event harus berupa bilangan bulat minimal 1 peserta."
    );
  }

  if (data.durationDays !== undefined && (!Number.isInteger(data.durationDays) || data.durationDays < 1)) {
    errors.push("Durasi event harus berupa jumlah hari minimal 1.");
  }

  if (data.descriptionBlocks !== undefined && data.descriptionBlocks.length > 10) {
    errors.push("Deskripsi event maksimal terdiri dari 10 blok konten.");
  }

  const eventDate = parseDate(data.date);
  const deadline = parseDate(data.registrationDeadline);
  if (data.date !== undefined && !eventDate) {
    errors.push("Tanggal event harus menggunakan format yang valid.");
  }
  if (Boolean(data.registrationDeadline?.trim()) && !deadline) {
    errors.push("Deadline pendaftaran harus menggunakan format yang valid.");
  }
  if (eventDate && deadline && deadline >= eventDate) {
    errors.push("Deadline pendaftaran harus sebelum tanggal pelaksanaan.");
  }

  if (!isInformation && data.date !== undefined) {
    try {
      getEventScheduleTimestamps(
        data.date,
        data.durationDays ?? 1,
        data.time,
        data.timeZone ?? "Asia/Jakarta"
      );
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "Jadwal event tidak valid.");
    }
  }

  if (!isInformation && Boolean(data.time?.trim())) {
    const timeRange = parseTimeRange(data.time);
    if (!timeRange) {
      errors.push("Waktu event harus menggunakan format HH:mm - HH:mm.");
    } else if ((data.durationDays ?? 1) <= 1 && timeRange.end <= timeRange.start) {
      errors.push("Waktu selesai harus setelah waktu mulai.");
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export async function syncEventStatuses(): Promise<void> {
  await query(`
    UPDATE events
    SET
      status = CASE
          WHEN registration_deadline ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND registered_count = 0
            AND ((registration_deadline::date + 1)::timestamp AT TIME ZONE time_zone) <= CURRENT_TIMESTAMP
          THEN 'cancelled'
        WHEN event_ends_at IS NOT NULL
          AND event_ends_at <= CURRENT_TIMESTAMP
          THEN 'completed'
        ELSE status
      END,
      updated_at = CURRENT_TIMESTAMP
    WHERE status IN ('active', 'published') AND event_type = 'event' AND archived_at IS NULL
      AND (
        (
          registration_deadline ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND registered_count = 0
          AND ((registration_deadline::date + 1)::timestamp AT TIME ZONE time_zone) <= CURRENT_TIMESTAMP
        )
        OR (event_ends_at IS NOT NULL AND event_ends_at <= CURRENT_TIMESTAMP)
      );
  `);

  // Event yang otomatis ditutup/dibatalkan juga harus hilang dari wishlist.
  await removeInactiveEventsFromWishlists();
}

/**
 * Mengambil daftar event berdasarkan filter dan sorting
 */
export async function getUserSubmissions(userId: string): Promise<Event[]> {
  if (!userId) return [];
  await syncEventStatuses();
  const rows = await query<DatabaseEventRow>(
    `SELECT *, ${PROMOTION_LABEL_COLUMNS} FROM events
     WHERE created_by = $1
     ORDER BY COALESCE(updated_at, created_at) DESC NULLS LAST, created_at DESC;`,
    [userId]
  );
  return rows.map(mapRowToEvent);
}

export async function getAdminEvents(): Promise<Event[]> {
  await syncEventStatuses();
  const rows = await query<DatabaseEventRow>(
    `SELECT * FROM events
     WHERE archived_at IS NULL
     ORDER BY CASE WHEN status IN ('active', 'published') THEN 0 ELSE 1 END ASC,
              COALESCE(activated_at, updated_at, created_at) DESC NULLS LAST,
              date DESC;`
  );
  return rows.map(mapRowToEvent);
}

export async function getPendingEventSubmissions(): Promise<Event[]> {
  const rows = await query<DatabaseEventRow>(
    `SELECT * FROM events
     WHERE status = 'pending_review' AND archived_at IS NULL
     ORDER BY created_at DESC NULLS LAST;`
  );
  return rows.map(mapRowToEvent);
}

export async function getAllEvents(filters: EventFilters = {}): Promise<Event[]> {
  await syncEventStatuses();
  const conditions: string[] = [];
  const params: unknown[] = [];
  let paramIndex = 1;

  // Filter Kategori
  let categoryParamIndex: number | undefined;
  if (filters.category && filters.category !== "Semua") {
    categoryParamIndex = paramIndex;
    conditions.push(`LOWER(category) = LOWER($${paramIndex++})`);
    params.push(filters.category);
  }

  // Filter Pencarian (title, description, organizer, location)
  if (filters.search && filters.search.trim()) {
    const searchPattern = `%${filters.search.trim()}%`;
    conditions.push(`(
      title ILIKE $${paramIndex} OR
      description ILIKE $${paramIndex} OR
      organizer ILIKE $${paramIndex} OR
      location ILIKE $${paramIndex}
    )`);
    params.push(searchPattern);
    paramIndex++;
  }

  // Filter Harga
  if (filters.price === "gratis") {
    conditions.push(`event_type = 'event' AND price = 0`);
  } else if (filters.price === "berbayar") {
    conditions.push(`event_type = 'event' AND price > 0`);
  }

  // Filter Lokasi (online vs offline)
  if (filters.location === "online") {
    conditions.push(`event_type = 'event' AND event_mode = 'online'`);
  } else if (filters.location === "offline") {
    conditions.push(`event_type = 'event' AND event_mode = 'offline'`);
  }

  // Filter Status
  if (filters.status && filters.status !== "Semua") {
    conditions.push(`status = $${paramIndex++}`);
    params.push(filters.status);
  }

  // Clause WHERE
  const publicStatusClause = `archived_at IS NULL
    AND status IN ('active', 'published', 'completed', 'cancelled')
    AND (
      event_type = 'information'
      OR (
        event_ends_at IS NOT NULL
        AND COALESCE(listing_expires_at, event_ends_at + INTERVAL '7 days') > CURRENT_TIMESTAMP
      )
    )`;
  const deadlineStatusClause = `event_type = 'event'
    AND archived_at IS NULL
    AND event_ends_at IS NOT NULL
    AND COALESCE(listing_expires_at, event_ends_at + INTERVAL '7 days') > CURRENT_TIMESTAMP
    AND status IN ('active', 'published')
    AND (
      CASE
        WHEN registration_deadline IS NULL THEN TRUE
        WHEN registration_deadline ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          THEN ((registration_deadline::date + 1)::timestamp AT TIME ZONE time_zone) > CURRENT_TIMESTAMP
        ELSE TRUE
      END
    )`;
  const baseStatusClause = filters.sortBy === "deadline-terdekat"
    ? deadlineStatusClause
    : publicStatusClause;
  const combinedWhereClause = `WHERE ${[...conditions, baseStatusClause].join(" AND ")}`;

  // Sorting
  const openStatusFirst = "CASE WHEN status IN ('active', 'published') THEN 0 ELSE 1 END ASC";
  let orderClause = `ORDER BY ${openStatusFirst}, COALESCE(activated_at, updated_at, created_at) DESC NULLS LAST, date DESC`;
  if (filters.sortBy === "populer") {
    orderClause = `ORDER BY ${openStatusFirst}, CASE WHEN quota > 0 THEN registered_count::numeric / quota ELSE 0 END DESC, registered_count DESC, date DESC`;
  } else if (filters.sortBy === "deadline-terdekat") {
    orderClause = `ORDER BY ${openStatusFirst},
      CASE
        WHEN registration_deadline ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          THEN registration_deadline::date
        ELSE NULL
      END ASC NULLS LAST,
      date ASC,
      created_at DESC`;
  } else if (filters.sortBy === "harga-rendah") {
    orderClause = `ORDER BY CASE WHEN event_type = 'information' THEN 1 ELSE 0 END ASC, ${openStatusFirst}, price ASC, date DESC`;
  } else if (filters.sortBy === "terbaru") {
    orderClause = `ORDER BY ${openStatusFirst}, COALESCE(activated_at, updated_at, created_at) DESC NULLS LAST, date DESC`;
  }

  // Ranking promosi berbayar yang sama untuk semua daftar publik (Featured / Pin).
  orderClause = orderClause.replace("ORDER BY ", `ORDER BY ${buildPromotionOrderSql(categoryParamIndex)}, `);
  const sql = `SELECT *, ${PROMOTION_LABEL_COLUMNS} FROM events ${combinedWhereClause} ${orderClause};`;
  const rows = await query<DatabaseEventRow>(sql, params);

  return rows.map(mapRowToEvent);
}

/**
 * Mengambil satu event berdasarkan ID
 */
export async function getEventById(id: string): Promise<Event | null> {
  if (!id || typeof id !== "string") return null;

  await syncEventStatuses();
  const sql = `SELECT * FROM events WHERE id = $1 LIMIT 1;`;
  const row = await queryOne<DatabaseEventRow>(sql, [id]);

  return row ? mapRowToEvent(row) : null;
}

export async function getVisibleEventById(
  id: string,
  viewerId?: string,
  isAdmin = false
): Promise<Event | null> {
  if (!id || typeof id !== "string") return null;

  await syncEventStatuses();
  if (isAdmin) return getEventById(id);

  const row = viewerId
    ? await queryOne<DatabaseEventRow>(
        `SELECT * FROM events
         WHERE id = $1
           AND (
             created_by = $2
             OR (
               archived_at IS NULL
               AND status IN ('active', 'published', 'completed', 'cancelled')
               AND (
                 event_type = 'information'
                 OR (
                   event_ends_at IS NOT NULL
                   AND COALESCE(listing_expires_at, event_ends_at + INTERVAL '7 days') > CURRENT_TIMESTAMP
                 )
               )
             )
           )
         LIMIT 1`,
        [id, viewerId]
      )
    : await queryOne<DatabaseEventRow>(
        `SELECT * FROM events
         WHERE id = $1
           AND archived_at IS NULL
           AND status IN ('active', 'published', 'completed', 'cancelled')
           AND (
             event_type = 'information'
             OR (
               event_ends_at IS NOT NULL
               AND COALESCE(listing_expires_at, event_ends_at + INTERVAL '7 days') > CURRENT_TIMESTAMP
             )
           )
         LIMIT 1`,
        [id]
      );

  return row ? mapRowToEvent(row) : null;
}

/**
 * Membuat event baru di database
 */
export async function createEvent(data: CreateEventDTO, createdBy?: string): Promise<Event> {
  const eventData = data.eventType === "information"
    ? {
        ...data,
        time: "",
        location: "Informasi umum",
        latitude: undefined,
        longitude: undefined,
        eventMode: "offline" as const,
        price: 0,
        quota: 0,
        registeredCount: 0,
        registrationDeadline: undefined,
        registrationUrl: undefined,
        requirements: [],
        contactPic: undefined,
        purpose: undefined,
        targetParticipants: undefined,
        speakers: undefined,
        facilities: undefined,
      }
    : data;
  const validation = validateEventInput(eventData, false);
  if (!validation.valid) {
    throw new Error(validation.errors.join(", "));
  }

  const id = data.id || `evt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const defaultImage = "https://images.unsplash.com/photo-1515187029135-18ee286d815b?auto=format&fit=crop&w=800&q=80";

  const sql = `
    INSERT INTO events (
      id, title, description, description_blocks, date, duration_days, time, time_zone,
      event_starts_at, event_ends_at, location,
      latitude, longitude, event_mode,
      category, image, price, organizer, quota, event_type,
      registered_count, status, requirements, contact_pic, is_popular,
      organizer_type, institution, organizer_contact, registration_deadline, registration_url,
      purpose, target_participants, speakers, facilities, rejection_reason, created_by
    ) VALUES (
      $1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11,
      $12, $13, $14, $15, $16, $17, $18, $19,
      $20, $21, $22, $23::jsonb, $24,
      $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36
    )
    RETURNING *;
  `;

  const timeZone = (eventData.timeZone || "Asia/Jakarta") as SupportedEventTimeZone;
  const schedule = eventData.eventType === "information"
    ? null
    : getEventScheduleTimestamps(
        eventData.date,
        eventData.durationDays ?? 1,
        eventData.time,
        timeZone
      );
  const params = [
    id,
    data.title.trim(),
    data.description.trim(),
    JSON.stringify(data.descriptionBlocks || []),
    data.date.trim(),
    data.durationDays !== undefined ? Math.max(1, Math.floor(Number(data.durationDays))) : 1,
    eventData.time ? eventData.time.trim() : null,
    timeZone,
    schedule?.startsAt ?? null,
    schedule?.endsAt ?? null,
    (eventData.location || (eventData.eventMode === "online" ? "Online" : "")).trim(),
    eventData.latitude ?? null,
    eventData.longitude ?? null,
    eventData.eventMode || "offline",
    data.category.trim(),
    data.image ? data.image.trim() : defaultImage,
    Number(eventData.price) || 0,
    data.organizer.trim(),
    eventData.quota !== undefined ? Number(eventData.quota) : 100,
    eventData.eventType || "event",
    eventData.registeredCount !== undefined ? Number(eventData.registeredCount) : 0,
    data.status || "pending_review",
    JSON.stringify(eventData.requirements || []),
    eventData.contactPic || null,
    Boolean(data.isPopular),
    data.organizerType || null,
    data.institution || null,
    data.organizerContact || null,
    eventData.registrationDeadline || null,
    eventData.registrationUrl || null,
    eventData.purpose || null,
    eventData.targetParticipants || null,
    eventData.speakers || null,
    eventData.facilities ? JSON.stringify(eventData.facilities) : null,
    data.rejectionReason || null,
    createdBy || null,
  ];

  const client = await getPool().connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    const result = await client.query<DatabaseEventRow>(sql, params);
    const row = result.rows[0];
    if (!row) {
      throw new Error("Gagal menyimpan data event ke database.");
    }

    if (createdBy) {
      await associateEventStorageAssets(client, id, createdBy, getEventImageUrls(data));
    }

    await client.query("COMMIT");
    transactionOpen = false;
    return mapRowToEvent(row);
  } catch (error) {
    if (transactionOpen) await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Memperbarui data event yang sudah ada
 */
export async function updateEvent(
  id: string,
  data: Partial<CreateEventDTO>,
  options: { allowRejected?: boolean; actorId?: string } = {}
): Promise<Event | null> {
  if (!id) throw new Error("ID event diperlukan untuk pembaruan.");

  const existing = await getEventById(id);
  if (!existing) return null;
  if (existing.status === "rejected" && !options.allowRejected) {
    throw new Error("Pengajuan event yang ditolak tidak dapat diedit.");
  }

  const isInformation = (data.eventType ?? existing.eventType ?? "event") === "information";
  const isConvertingToInformation = data.eventType === "information" && existing.eventType !== "information";
  const eventData = isInformation && isConvertingToInformation
    ? {
        ...data,
        eventType: "information" as const,
        time: "",
        location: "Informasi umum",
        eventMode: "offline" as const,
        price: 0,
        quota: 0,
        registrationDeadline: "",
        registrationUrl: "",
        requirements: [],
        contactPic: "",
        purpose: "",
        targetParticipants: "",
        speakers: "",
        facilities: [],
      }
    : data;
  const isAdminStatusOnlyUpdate =
    Boolean(options.allowRejected) &&
    Object.keys(data).length > 0 &&
    Object.keys(data).every((key) => key === "status" || key === "rejectionReason");

  const mergedSchedule = {
    eventType: eventData.eventType ?? existing.eventType ?? "event",
    date: eventData.date ?? existing.date,
    durationDays: eventData.durationDays ?? existing.durationDays,
    timeZone: eventData.timeZone ?? existing.timeZone ?? "Asia/Jakarta",
    registrationDeadline:
      isInformation || eventData.registrationDeadline === ""
        ? undefined
        : eventData.registrationDeadline ?? existing.registrationDeadline,
    time: eventData.time === "" ? undefined : eventData.time ?? existing.time,
  };
  if (!isAdminStatusOnlyUpdate) {
    const scheduleValidation = validateEventInput(mergedSchedule, true);
    if (!scheduleValidation.valid) {
      throw new Error(scheduleValidation.errors.join(", "));
    }
  }

  const mergedData: Partial<CreateEventDTO> = {
    ...existing,
    ...eventData,
    ...(isInformation || eventData.registrationDeadline === "" ? { registrationDeadline: undefined } : {}),
    ...(eventData.time === "" ? { time: undefined } : {}),
  };
  const targetEventType = eventData.eventType ?? existing.eventType ?? "event";
  const targetEventMode = eventData.eventMode ?? existing.eventMode ?? "offline";
  const switchedToPhysicalMode =
    targetEventType !== "information" &&
    targetEventMode !== "online" &&
    (existing.eventMode === "online" || existing.eventType === "information");
  const coordinateSentInPayload =
    eventData.latitude !== undefined || eventData.longitude !== undefined;
  if (!isAdminStatusOnlyUpdate) {
    const validation = validateEventInput(mergedData, true, {
      requireCoordinates: switchedToPhysicalMode || coordinateSentInPayload,
    });
    if (!validation.valid) {
      throw new Error(validation.errors.join(", "));
    }
  }

  const updates: string[] = [];
  const params: unknown[] = [];
  let paramIndex = 1;

  if (eventData.eventType !== undefined) {
    updates.push(`event_type = $${paramIndex++}`);
    params.push(eventData.eventType);
  }

  if (eventData.title !== undefined) {
    updates.push(`title = $${paramIndex++}`);
    params.push(eventData.title.trim());
  }

  if (eventData.description !== undefined) {
    updates.push(`description = $${paramIndex++}`);
    params.push(eventData.description.trim());
  }

  if (eventData.date !== undefined) {
    updates.push(`date = $${paramIndex++}`);
    params.push(eventData.date.trim());
  }

  if (eventData.durationDays !== undefined) {
    updates.push(`duration_days = $${paramIndex++}`);
    params.push(Math.max(1, Math.floor(Number(eventData.durationDays))));
  }

  if (eventData.time !== undefined) {
    updates.push(`time = $${paramIndex++}`);
    params.push(eventData.time ? eventData.time.trim() : null);
  }

  if (eventData.timeZone !== undefined) {
    updates.push(`time_zone = $${paramIndex++}`);
    params.push(eventData.timeZone);
  }

  if (eventData.location !== undefined) {
    updates.push(`location = $${paramIndex++}`);
    params.push(eventData.location.trim());
  }

  if (eventData.eventMode !== undefined) {
    updates.push(`event_mode = $${paramIndex++}`);
    params.push(eventData.eventMode);
  }

  if (isInformation || targetEventMode === "online") {
    updates.push(`latitude = NULL`);
    updates.push(`longitude = NULL`);
  } else {
    if (eventData.latitude !== undefined) {
      updates.push(`latitude = $${paramIndex++}`);
      params.push(eventData.latitude);
    }

    if (eventData.longitude !== undefined) {
      updates.push(`longitude = $${paramIndex++}`);
      params.push(eventData.longitude);
    }
  }

  if (eventData.category !== undefined) {
    updates.push(`category = $${paramIndex++}`);
    params.push(eventData.category.trim());
  }

  if (eventData.image !== undefined) {
    updates.push(`image = $${paramIndex++}`);
    params.push(eventData.image.trim());
  }

  if (eventData.price !== undefined) {
    updates.push(`price = $${paramIndex++}`);
    params.push(Number(eventData.price));
  }

  if (eventData.organizer !== undefined) {
    updates.push(`organizer = $${paramIndex++}`);
    params.push(eventData.organizer.trim());
  }

  if (eventData.quota !== undefined) {
    updates.push(`quota = $${paramIndex++}`);
    params.push(Number(eventData.quota));
  }

  if (eventData.registeredCount !== undefined) {
    updates.push(`registered_count = $${paramIndex++}`);
    params.push(Number(eventData.registeredCount));
  }

  if (eventData.status !== undefined) {
    updates.push(`status = $${paramIndex++}`);
    params.push(eventData.status);
    if (eventData.status === "active" && existing.status !== "active") {
      updates.push(`activated_at = CURRENT_TIMESTAMP`);
    }
    if (
      (eventData.status === "active" || eventData.status === "pending_review") &&
      eventData.rejectionReason === undefined
    ) {
      updates.push(`rejection_reason = NULL`);
    }
  }

  if (eventData.requirements !== undefined) {
    updates.push(`requirements = $${paramIndex++}::jsonb`);
    params.push(JSON.stringify(eventData.requirements));
  }

  if (eventData.descriptionBlocks !== undefined) {
    updates.push(`description_blocks = $${paramIndex++}::jsonb`);
    params.push(JSON.stringify(eventData.descriptionBlocks));
  }

  if (eventData.contactPic !== undefined) {
    updates.push(`contact_pic = $${paramIndex++}`);
    params.push(eventData.contactPic ? eventData.contactPic.trim() : null);
  }

  if (eventData.isPopular !== undefined) {
    updates.push(`is_popular = $${paramIndex++}`);
    params.push(Boolean(eventData.isPopular));
  }

  const optionalFields: Array<[keyof CreateEventDTO, string]> = [
    ["organizerType", "organizer_type"],
    ["institution", "institution"],
    ["organizerContact", "organizer_contact"],
    ["registrationDeadline", "registration_deadline"],
    ["registrationUrl", "registration_url"],
    ["purpose", "purpose"],
    ["targetParticipants", "target_participants"],
    ["speakers", "speakers"],
    ["rejectionReason", "rejection_reason"],
  ];
  for (const [field, column] of optionalFields) {
    if (eventData[field] !== undefined) {
      updates.push(`${column} = $${paramIndex++}`);
      params.push(eventData[field] || null);
    }
  }

  // Kolom facilities bertipe TEXT dan menyimpan daftar sebagai string JSON,
  // sama seperti saat createEvent.
  if (eventData.facilities !== undefined) {
    const facilities = Array.isArray(eventData.facilities) ? eventData.facilities : [];
    updates.push(`facilities = $${paramIndex++}`);
    params.push(facilities.length ? JSON.stringify(facilities) : null);
  }

  if (updates.length === 0) {
    return existing;
  }

  const scheduleChanged =
    eventData.eventType !== undefined ||
    eventData.date !== undefined ||
    eventData.durationDays !== undefined ||
    eventData.time !== undefined ||
    eventData.timeZone !== undefined;

  if ((eventData.eventType ?? existing.eventType) === "information") {
    updates.push(`event_starts_at = NULL`);
    updates.push(`event_ends_at = NULL`);
  } else if (scheduleChanged) {
    const schedule = getEventScheduleTimestamps(
      mergedSchedule.date,
      mergedSchedule.durationDays ?? 1,
      mergedSchedule.time,
      mergedSchedule.timeZone ?? "Asia/Jakarta"
    );
    updates.push(`event_starts_at = $${paramIndex++}`);
    params.push(schedule.startsAt);
    updates.push(`event_ends_at = $${paramIndex++}`);
    params.push(schedule.endsAt);
  }

  updates.push(`updated_at = CURRENT_TIMESTAMP`);
  params.push(id);

  const sql = `
    UPDATE events
    SET ${updates.join(", ")}
    WHERE id = $${paramIndex}
    RETURNING *;
  `;

  const client = await getPool().connect();
  let transactionOpen = false;
  let updatedRow: DatabaseEventRow | undefined;
  try {
    await client.query("BEGIN");
    transactionOpen = true;

    const lockedRow = (
      await client.query<{
        registered_count: number;
        event_type: string;
        status: string;
        archived_at: Date | string | null;
      }>(
        "SELECT registered_count, event_type, status, archived_at FROM events WHERE id = $1 FOR UPDATE",
        [id]
      )
    ).rows[0];
    if (!lockedRow) {
      await client.query("COMMIT");
      transactionOpen = false;
      return null;
    }
    if (!options.allowRejected) {
      if (lockedRow.archived_at) {
        throw new EventConflictError("Event yang telah diarsipkan tidak dapat diedit.");
      }
      if (["rejected", "completed", "cancelled"].includes(lockedRow.status)) {
        throw new EventConflictError(`Event dengan status '${lockedRow.status}' tidak dapat diedit.`);
      }
    }
    const currentRegistered = Number(lockedRow.registered_count || 0);
    if (isConvertingToInformation && currentRegistered > 0) {
      throw new Error("Event yang sudah memiliki peserta terdaftar tidak dapat diubah menjadi tipe informasi.");
    }
    if (
      !isInformation &&
      eventData.quota !== undefined &&
      Number(eventData.quota) < currentRegistered
    ) {
      throw new Error(`Kuota tidak boleh lebih kecil dari jumlah peserta terdaftar (${currentRegistered}).`);
    }

    const result = await client.query<DatabaseEventRow>(sql, params);
    updatedRow = result.rows[0];
    if (!updatedRow) {
      await client.query("COMMIT");
      transactionOpen = false;
      return null;
    }

    if (options.actorId) {
      await associateEventStorageAssets(
        client,
        id,
        options.actorId,
        getEventImageUrls(eventData)
      );
    }

    await client.query("COMMIT");
    transactionOpen = false;
  } catch (error) {
    if (transactionOpen) await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  // Event yang berubah dari aktif menjadi status lain (misalnya pending_review
  // setelah pengajuan diperbaiki) harus hilang dari wishlist pengguna.
  if (updatedRow.status !== existing.status) {
    await removeInactiveEventsFromWishlists([id]);
  }

  return mapRowToEvent(updatedRow);
}

/**
 * Mendaftarkan satu peserta dan menaikkan kuota secara atomik.
 */
export async function registerEvent(id: string): Promise<Event | null> {
  if (!id) throw new Error("ID event diperlukan untuk pendaftaran.");

  await syncEventStatuses();
  const sql = `
    UPDATE events
    SET registered_count = registered_count + 1,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = $1
      AND status IN ('active', 'published')
      AND archived_at IS NULL
      AND event_ends_at > CURRENT_TIMESTAMP
      AND registered_count < quota
    RETURNING *;
  `;
  const row = await queryOne<DatabaseEventRow>(sql, [id]);
  return row ? mapRowToEvent(row) : null;
}

/**
 * Menghapus event yang belum memiliki pendaftaran/tiket beserta gambar terkait.
 */
export async function deleteEvent(id: string): Promise<boolean> {
  if (!id) return false;

  const client = await getPool().connect();
  let transactionOpen = false;
  let storageObjectPaths: string[] = [];
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    const eventResult = await client.query<{ id: string }>(
      `SELECT id FROM events WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (!eventResult.rows[0]) {
      await client.query("COMMIT");
      transactionOpen = false;
      return false;
    }

    const registrationResult = await client.query<{ exists: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM event_registrations WHERE event_id = $1
       ) AS exists`,
      [id]
    );
    if (registrationResult.rows[0]?.exists) {
      throw new EventDeletionConflictError();
    }

    const assetsResult = await client.query<{ object_path: string }>(
      `DELETE FROM event_storage_assets WHERE event_id = $1 RETURNING object_path`,
      [id]
    );
    storageObjectPaths = assetsResult.rows.map((asset) => asset.object_path);
    await client.query(
      `UPDATE orders SET event_id = NULL WHERE event_id = $1`,
      [id]
    );
    await client.query(
      `DELETE FROM event_promotions WHERE event_id = $1`,
      [id]
    );
    await client.query("DELETE FROM events WHERE id = $1", [id]);
    await client.query("COMMIT");
    transactionOpen = false;
  } catch (error) {
    if (transactionOpen) await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  // Target storage berasal dari relasi aset event, bukan URL yang disimpan pada event.
  await deleteStorageObjectPaths(storageObjectPaths);

  return true;
}

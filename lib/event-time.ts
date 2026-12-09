export const EVENT_TIME_ZONES = [
  "Asia/Jakarta",
  "Asia/Makassar",
  "Asia/Jayapura",
] as const;

export type EventTimeZone = (typeof EVENT_TIME_ZONES)[number];

const TIME_ZONE_DETAILS: Record<EventTimeZone, { offsetMinutes: number; abbreviation: string }> = {
  "Asia/Jakarta": { offsetMinutes: 7 * 60, abbreviation: "WIB" },
  "Asia/Makassar": { offsetMinutes: 8 * 60, abbreviation: "WITA" },
  "Asia/Jayapura": { offsetMinutes: 9 * 60, abbreviation: "WIT" },
};

const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000;

function parseDate(date: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(0);
  parsed.setUTCHours(0, 0, 0, 0);
  parsed.setUTCFullYear(year, month - 1, day);

  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

function addCalendarDays(date: string, days: number): string {
  const parts = parseDate(date);
  if (!parts) throw new Error("Tanggal event harus menggunakan tanggal kalender yang valid.");

  const parsed = new Date(0);
  parsed.setUTCHours(0, 0, 0, 0);
  parsed.setUTCFullYear(parts.year, parts.month - 1, parts.day + days);
  return parsed.toISOString().slice(0, 10);
}

function parseTimeRange(time?: string | null): {
  start: string;
  end: string;
  abbreviation?: string;
} | null {
  if (!time?.trim()) return null;

  const match = /^([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-3]):([0-5]\d)(?:\s*(WIB|WITA|WIT))?$/.exec(time.trim());
  if (!match) {
    throw new Error("Waktu event harus menggunakan format HH:mm - HH:mm dengan zona waktu Indonesia.");
  }

  return {
    start: `${match[1]}:${match[2]}`,
    end: `${match[3]}:${match[4]}`,
    abbreviation: match[5],
  };
}

function localDateTimeToUtc(date: string, time: string, timeZone: EventTimeZone): Date {
  const dateParts = parseDate(date);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!dateParts || !timeMatch) {
    throw new Error("Tanggal atau waktu event tidak valid.");
  }

  const localAsUtc = new Date(0);
  localAsUtc.setUTCHours(Number(timeMatch[1]), Number(timeMatch[2]), 0, 0);
  localAsUtc.setUTCFullYear(dateParts.year, dateParts.month - 1, dateParts.day);

  return new Date(localAsUtc.getTime() - TIME_ZONE_DETAILS[timeZone].offsetMinutes * 60_000);
}

export function isEventTimeZone(value: string): value is EventTimeZone {
  return EVENT_TIME_ZONES.includes(value as EventTimeZone);
}

export function getEventTimeZoneAbbreviation(timeZone: EventTimeZone): string {
  return TIME_ZONE_DETAILS[timeZone].abbreviation;
}

export function getEventLocalDateEndExclusive(date: string, timeZone: string): Date {
  if (!isEventTimeZone(timeZone)) {
    throw new Error("Zona waktu event harus WIB, WITA, atau WIT.");
  }
  return localDateTimeToUtc(addCalendarDays(date, 1), "00:00", timeZone);
}

export function getEventScheduleTimestamps(
  date: string,
  durationDays: number,
  time: string | null | undefined,
  timeZone: string
): { startsAt: Date; endsAt: Date } {
  if (!isEventTimeZone(timeZone)) {
    throw new Error("Zona waktu event harus WIB, WITA, atau WIT.");
  }
  if (!Number.isInteger(durationDays) || durationDays < 1) {
    throw new Error("Durasi event minimal satu hari.");
  }

  const dateParts = parseDate(date);
  if (!dateParts) throw new Error("Tanggal event harus menggunakan tanggal kalender yang valid.");

  const timeRange = parseTimeRange(time);
  const expectedAbbreviation = TIME_ZONE_DETAILS[timeZone].abbreviation;
  if (timeRange?.abbreviation && timeRange.abbreviation !== expectedAbbreviation) {
    throw new Error("Zona waktu pada waktu event tidak sesuai dengan zona waktu yang dipilih.");
  }

  const startsAt = localDateTimeToUtc(date, timeRange?.start || "00:00", timeZone);
  const finalEventDate = addCalendarDays(date, durationDays - 1);
  const endsAt = timeRange
    ? localDateTimeToUtc(finalEventDate, timeRange.end, timeZone)
    : localDateTimeToUtc(addCalendarDays(date, durationDays), "00:00", timeZone);

  if (endsAt <= startsAt) {
    throw new Error("Waktu selesai harus setelah waktu mulai.");
  }

  return { startsAt, endsAt };
}

export function getEventSubmissionWindowError(
  date: string,
  durationDays: number,
  time: string | null | undefined,
  timeZone: string,
  now = new Date()
): string | null {
  let startsAt: Date;
  try {
    startsAt = getEventScheduleTimestamps(date, durationDays, time, timeZone).startsAt;
  } catch (error) {
    return error instanceof Error ? error.message : "Jadwal event tidak valid.";
  }

  if (startsAt < now) {
    return "Tanggal dan waktu mulai event tidak boleh berada di masa lalu.";
  }
  if (startsAt.getTime() > now.getTime() + 30 * DAY_IN_MILLISECONDS) {
    return "Event hanya dapat dijadwalkan maksimal 30 hari ke depan.";
  }

  return null;
}

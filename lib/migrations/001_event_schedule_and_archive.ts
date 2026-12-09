import type { PoolClient } from "pg";
import {
  getEventScheduleTimestamps,
  type EventTimeZone,
} from "@/lib/event-time";

interface LegacyEventRow {
  id: string;
  date: string;
  duration_days: number;
  time: string | null;
}

function inferLegacyTimeZone(time: string | null): EventTimeZone {
  if (/\bWIT\s*$/i.test(time || "")) return "Asia/Jayapura";
  if (/\bWITA\s*$/i.test(time || "")) return "Asia/Makassar";
  return "Asia/Jakarta";
}

export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    ALTER TABLE events
      ADD COLUMN time_zone VARCHAR(64) NOT NULL DEFAULT 'Asia/Jakarta',
      ADD COLUMN event_starts_at TIMESTAMPTZ,
      ADD COLUMN event_ends_at TIMESTAMPTZ,
      ADD COLUMN archived_at TIMESTAMPTZ;
  `);
  await client.query(`
    ALTER TABLE events
      ADD CONSTRAINT events_time_zone_supported
      CHECK (time_zone IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));
  `);

  const legacyEvents = await client.query<LegacyEventRow>(
    `SELECT id, date, duration_days, time
     FROM events
     WHERE event_type = 'event' AND event_starts_at IS NULL`
  );

  let preservedUnparsedCount = 0;
  for (const event of legacyEvents.rows) {
    const timeZone = inferLegacyTimeZone(event.time);

    try {
      const { startsAt, endsAt } = getEventScheduleTimestamps(
        event.date,
        Math.max(1, Number(event.duration_days) || 1),
        event.time,
        timeZone
      );

      await client.query(
        `UPDATE events
         SET time_zone = $2, event_starts_at = $3, event_ends_at = $4
         WHERE id = $1`,
        [event.id, timeZone, startsAt, endsAt]
      );
    } catch (error) {
      preservedUnparsedCount += 1;
      console.warn(
        `[migration 001] Event ${event.id} retained without derived timestamps: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  await client.query(`
    UPDATE events
    SET archived_at = CURRENT_TIMESTAMP
    WHERE event_type = 'event'
      AND archived_at IS NULL
      AND event_ends_at <= CURRENT_TIMESTAMP - INTERVAL '8 days';
  `);
  await client.query(`
    CREATE INDEX idx_events_event_ends_at ON events(event_ends_at);
    CREATE INDEX idx_events_archived_at ON events(archived_at);
  `);

  if (preservedUnparsedCount > 0) {
    console.warn(
      `[migration 001] ${preservedUnparsedCount} legacy event(s) were preserved and not archived because their schedule could not be parsed.`
    );
  }
}

import assert from "node:assert/strict";
import test from "node:test";
import {
  getEventLocalDateEndExclusive,
  getEventScheduleTimestamps,
  getEventSubmissionWindowError,
} from "../lib/event-time";
import { getEmailRetryDelayMs } from "../lib/event-lifecycle-jobs";

test("email retry backoff grows exponentially and is capped", () => {
  assert.equal(getEmailRetryDelayMs(1), 15 * 60 * 1000);
  assert.equal(getEmailRetryDelayMs(2), 30 * 60 * 1000);
  assert.equal(getEmailRetryDelayMs(5), 4 * 60 * 60 * 1000);
  assert.equal(getEmailRetryDelayMs(6), 6 * 60 * 60 * 1000);
  assert.throws(() => getEmailRetryDelayMs(0));
});

test("registration deadline ends at midnight in the event timezone", () => {
  assert.equal(
    getEventLocalDateEndExclusive("2026-12-10", "Asia/Jakarta").toISOString(),
    "2026-12-10T17:00:00.000Z"
  );
  assert.equal(
    getEventLocalDateEndExclusive("2026-12-10", "Asia/Jayapura").toISOString(),
    "2026-12-10T15:00:00.000Z"
  );
});

test("event schedule timestamps respect WIB, WITA, and WIT offsets", () => {
  const cases = [
    { timeZone: "Asia/Jakarta", abbreviation: "WIB", expectedHour: 2 },
    { timeZone: "Asia/Makassar", abbreviation: "WITA", expectedHour: 1 },
    { timeZone: "Asia/Jayapura", abbreviation: "WIT", expectedHour: 0 },
  ] as const;

  for (const item of cases) {
    const schedule = getEventScheduleTimestamps(
      "2026-12-10",
      1,
      `09:00 - 10:00 ${item.abbreviation}`,
      item.timeZone
    );
    assert.equal(schedule.startsAt.toISOString(), `2026-12-10T${String(item.expectedHour).padStart(2, "0")}:00:00.000Z`);
  }
});

test("multi-day event end timestamp uses the final event day", () => {
  const schedule = getEventScheduleTimestamps(
    "2026-12-10",
    3,
    "09:00 - 10:30 WITA",
    "Asia/Makassar"
  );

  assert.equal(schedule.endsAt.toISOString(), "2026-12-12T02:30:00.000Z");
});

test("event schedule rejects invalid dates and mismatched timezone labels", () => {
  assert.throws(() => getEventScheduleTimestamps("2026-02-30", 1, "09:00 - 10:00 WIB", "Asia/Jakarta"));
  assert.throws(() => getEventScheduleTimestamps("2026-12-10", 1, "09:00 - 10:00 WIB", "Asia/Makassar"));
});

test("submission window is exactly 30 days from the event start instant", () => {
  const now = new Date("2026-01-01T00:00:00.000Z");

  assert.equal(
    getEventSubmissionWindowError("2026-01-31", 1, "07:00 - 08:00 WIB", "Asia/Jakarta", now),
    null
  );
  assert.equal(
    getEventSubmissionWindowError("2026-02-01", 1, "07:00 - 08:00 WIB", "Asia/Jakarta", now),
    "Event hanya dapat dijadwalkan maksimal 30 hari ke depan."
  );
});

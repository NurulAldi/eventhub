import assert from "node:assert/strict";
import test from "node:test";
import { getCalendarDaysDiff } from "../lib/event-lifecycle";
import { validateEventInput } from "../lib/services/event-service";
import { createEventSchema, updateEventSchema } from "../lib/validations";
import { requestMidtransRefund } from "../lib/payments/midtrans";
import { decideOutcome } from "../lib/monetization/order-state";

test("getCalendarDaysDiff respects WIB, WITA, and WIT timezones", () => {
  // 2026-05-10 15:30:00Z = 22:30 WIB (May 10), 23:30 WITA (May 10), 00:30 WIT (May 11)
  const instant = new Date("2026-05-10T15:30:00Z");
  assert.equal(getCalendarDaysDiff("2026-05-10", instant, "Asia/Jakarta"), 0);
  assert.equal(getCalendarDaysDiff("2026-05-10", instant, "Asia/Makassar"), 0);
  assert.equal(getCalendarDaysDiff("2026-05-10", instant, "Asia/Jayapura"), -1);
});

test("validateEventInput rejects invalid calendar dates like 2026-02-31", () => {
  const result = validateEventInput({
    eventType: "event",
    title: "Seminar Kampus",
    description: "Deskripsi seminar kampus minimal 10 karakter.",
    category: "Seminar",
    date: "2026-03-10",
    registrationDeadline: "2026-02-31",
    location: "Aula Utama",
    latitude: -6.2,
    longitude: 106.8,
    eventMode: "offline",
    organizer: "BEM",
    price: 0,
    quota: 100,
    durationDays: 1,
    timeZone: "Asia/Jakarta",
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes("Deadline pendaftaran")));
});

test("validateEventInput rejects decimal and overflow price/quota", () => {
  const decimalResult = validateEventInput(
    { price: 15000.5, quota: 50.5 },
    true
  );
  assert.equal(decimalResult.valid, false);
  assert.equal(decimalResult.errors.length, 2);

  const overflowResult = validateEventInput(
    { price: 2147483648, quota: 2147483648 },
    true
  );
  assert.equal(overflowResult.valid, false);
  assert.equal(overflowResult.errors.length, 2);

  assert.equal(createEventSchema.safeParse({ price: 15000.5 }).success, false);
  assert.equal(updateEventSchema.safeParse({ quota: 50.5 }).success, false);
  assert.equal(updateEventSchema.safeParse({ price: 2147483648 }).success, false);
});

test("validateEventInput allows multi-day overnight events and empty optional strings", () => {
  const result = validateEventInput({
    eventType: "event",
    title: "Hackathon Kampus 2 Hari",
    description: "Hackathon semalam suntuk untuk mahasiswa.",
    category: "Lomba",
    date: "2026-06-10",
    durationDays: 2,
    time: "18:00 - 08:00 WIB",
    timeZone: "Asia/Jakarta",
    registrationDeadline: "",
    location: "Gedung Serbaguna",
    latitude: -6.2,
    longitude: 106.8,
    eventMode: "offline",
    organizer: "HMIF",
    price: 0,
    quota: 100,
  });
  assert.equal(result.valid, true, result.errors.join("; "));
});

test("requestMidtransRefund treats HTTP 200 non-JSON / missing status_code as ambiguous failure", async () => {
  const prevKey = process.env.MIDTRANS_SERVER_KEY;
  const prevProd = process.env.MIDTRANS_IS_PRODUCTION;
  const prevFetch = globalThis.fetch;

  process.env.MIDTRANS_SERVER_KEY = "SB-Mid-server-test-key";
  process.env.MIDTRANS_IS_PRODUCTION = "false";
  globalThis.fetch = (async () =>
    new Response("<html>gateway ok</html>", {
      status: 200,
      headers: { "Content-Type": "text/html" },
    })) as typeof fetch;

  try {
    const res = await requestMidtransRefund({
      orderId: "order-123",
      amount: 50000,
      reason: "Test refund",
      refundKey: "refund-123",
    });
    assert.equal(res.ok, false);
    assert.equal(res.ambiguous, true);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.MIDTRANS_SERVER_KEY;
    else process.env.MIDTRANS_SERVER_KEY = prevKey;
    if (prevProd === undefined) delete process.env.MIDTRANS_IS_PRODUCTION;
    else process.env.MIDTRANS_IS_PRODUCTION = prevProd;
  }
});

test("requestMidtransRefund treats HTTP 200 JSON status_code 5xx as ambiguous", async () => {
  const prevKey = process.env.MIDTRANS_SERVER_KEY;
  const prevProd = process.env.MIDTRANS_IS_PRODUCTION;
  const prevFetch = globalThis.fetch;

  process.env.MIDTRANS_SERVER_KEY = "SB-Mid-server-test-key";
  process.env.MIDTRANS_IS_PRODUCTION = "false";
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ status_code: "504", status_message: "Gateway Timeout" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;

  try {
    const res = await requestMidtransRefund({
      orderId: "order-504",
      amount: 50000,
      reason: "Test refund 504",
      refundKey: "refund-504",
    });
    assert.equal(res.ok, false);
    assert.equal(res.ambiguous, true);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.MIDTRANS_SERVER_KEY;
    else process.env.MIDTRANS_SERVER_KEY = prevKey;
    if (prevProd === undefined) delete process.env.MIDTRANS_IS_PRODUCTION;
    else process.env.MIDTRANS_IS_PRODUCTION = prevProd;
  }
});

test("decideOutcome handles chargeback on paid_late, refund_pending, and terminal states", () => {
  const expiresAt = new Date("2026-06-01T12:00:00Z");

  const paidLateOutcome = decideOutcome({
    currentStatus: "paid_late",
    providerStatus: "chargeback",
    paidAt: null,
    expiresAt,
  });
  assert.equal(paidLateOutcome.target, "disputed");
  assert.ok(paidLateOutcome.needsReview);

  const refundPendingOutcome = decideOutcome({
    currentStatus: "refund_pending",
    providerStatus: "partial_chargeback",
    paidAt: null,
    expiresAt,
  });
  assert.equal(refundPendingOutcome.target, "disputed");
  assert.ok(refundPendingOutcome.needsReview);

  const refundedOutcome = decideOutcome({
    currentStatus: "refunded",
    providerStatus: "chargeback",
    paidAt: null,
    expiresAt,
  });
  assert.equal(refundedOutcome.target, null);
  assert.ok(refundedOutcome.needsReview);
});

test("quota: 0 is rejected for regular events but allowed for information posts", () => {
  const baseEvent = {
    eventType: "event" as const,
    title: "Seminar Teknologi",
    description: "Deskripsi seminar teknologi minimal sepuluh karakter.",
    category: "Seminar",
    date: "2026-07-10",
    location: "Aula Utama",
    image: "https://example.com/poster.jpg",
    organizer: "BEM",
    quota: 0,
  };
  assert.equal(createEventSchema.safeParse(baseEvent).success, false);
  assert.equal(createEventSchema.safeParse({ ...baseEvent, eventType: "information" }).success, true);
  assert.equal(updateEventSchema.safeParse({ quota: 0 }).success, false);
  assert.equal(updateEventSchema.safeParse({ eventType: "information", quota: 0 }).success, true);

  assert.equal(validateEventInput({ eventType: "event", quota: 0 }, true).valid, false);
  assert.equal(validateEventInput({ eventType: "information", quota: 0 }, true).valid, true);
});

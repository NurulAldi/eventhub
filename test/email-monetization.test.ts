import assert from "node:assert/strict";
import test from "node:test";
import { EmailDeliveryError, sendListingExpiryReminder } from "../lib/email-monetization";

test("Resend idempotency conflict is held for review, not retried blindly", async () => {
  const originalFetch = globalThis.fetch;
  const previousEnvironment = {
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.EMAIL_FROM,
    appUrl: process.env.APP_URL,
  };
  process.env.RESEND_API_KEY = "test-api-key";
  process.env.EMAIL_FROM = "test@example.com";
  process.env.APP_URL = "https://eventhub.example";
  globalThis.fetch = async () => new Response(null, { status: 409 });

  try {
    await assert.rejects(
      sendListingExpiryReminder(
        {
          email: "organizer@example.com",
          name: "Organizer",
          eventTitle: "Test Event",
          eventEndsAt: new Date("2026-01-01T00:00:00Z"),
          eventTimeZone: "Asia/Jakarta",
        },
        "event-lifecycle-reminder:test-event"
      ),
      (error: unknown) =>
        error instanceof EmailDeliveryError && error.disposition === "unknown"
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (previousEnvironment.apiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousEnvironment.apiKey;
    if (previousEnvironment.from === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = previousEnvironment.from;
    if (previousEnvironment.appUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previousEnvironment.appUrl;
  }
});

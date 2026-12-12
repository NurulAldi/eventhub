import assert from "node:assert/strict";
import test from "node:test";
import {
  PROMOTION_CAPACITY,
  buildPromotionOrderSql,
  fittingDurations,
  getPromotionEligibility,
  hasCapacity,
  promotionKindToType,
  promotionLabel,
  promotionLockKey,
  type PromotableEvent,
} from "../lib/monetization/promotion-rules";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-01T00:00:00Z");
const event = (days: number, extra: Partial<PromotableEvent> = {}): PromotableEvent => ({
  eventType: "event",
  status: "active",
  eventEndsAt: new Date(now.getTime() + days * DAY),
  ...extra,
});

test("durasi harus muat seluruhnya sebelum event berakhir (batas inklusif)", () => {
  assert.equal(getPromotionEligibility(event(7), 7, now).eligible, true);
  assert.equal(getPromotionEligibility(event(6.99), 7, now).reason, "too_short");
  assert.deepEqual(fittingDurations(event(10), now, [7, 30]), [7]);
  assert.deepEqual(fittingDurations(event(40), now, [7, 30]), [7, 30]);
  assert.deepEqual(fittingDurations(event(3), now, [7, 30]), []);
});

test("hanya event published/active yang belum selesai/diarsipkan", () => {
  assert.equal(getPromotionEligibility(event(30, { status: "published" }), 7, now).eligible, true);
  for (const status of ["pending_review", "completed", "cancelled", "rejected", "needs_revision"]) {
    assert.equal(getPromotionEligibility(event(30, { status }), 7, now).reason, "status");
  }
  assert.equal(getPromotionEligibility(event(30, { archivedAt: now }), 7, now).reason, "archived");
  assert.equal(getPromotionEligibility(event(-1), 7, now).reason, "ended");
  assert.equal(getPromotionEligibility(event(30, { eventType: "information" }), 7, now).reason, "not_event");
});

test("kapasitas tiga slot", () => {
  assert.equal(PROMOTION_CAPACITY, 3);
  assert.equal(hasCapacity(2), true);
  assert.equal(hasCapacity(3), false);
});

test("SKU dipetakan ke tipe dan kunci lock berbeda per kategori", () => {
  assert.equal(promotionKindToType("category_pin"), "pin");
  assert.equal(promotionKindToType("featured"), "featured");
  assert.equal(promotionKindToType("posting_access"), null);
  assert.equal(promotionLockKey("featured", null), "promo:featured");
  assert.equal(promotionLockKey("pin", " Lomba "), promotionLockKey("pin", "lomba"));
  assert.notEqual(promotionLockKey("pin", "Lomba"), promotionLockKey("pin", "Seminar"));
});

test("ranking: featured tanpa kategori, pin hanya dengan kategori", () => {
  const all = buildPromotionOrderSql();
  assert.match(all, /p\.type = 'featured'/);
  assert.doesNotMatch(all, /'pin'/);
  const cat = buildPromotionOrderSql(2);
  assert.match(cat, /p\.type = 'pin' AND LOWER\(p\.category\) = LOWER\(\$2\)/);
  assert.doesNotMatch(cat, /'featured'/);
  for (const sql of [all, cat]) {
    assert.ok(sql.indexOf("starts_at") < sql.indexOf("event_ends_at"));
    assert.ok(sql.indexOf("event_ends_at") < sql.lastIndexOf("id END"));
  }
});

test("label promosi", () => {
  assert.equal(promotionLabel("featured"), "Featured · Promosi");
  assert.equal(promotionLabel("pin", "Lomba"), "Pin · Lomba · Promosi");
});

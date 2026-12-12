import assert from "node:assert/strict";
import test from "node:test";
import {
  ORDER_STATUSES,
  canTransition,
  decideOutcome,
  type OrderStatus,
} from "../lib/monetization/order-state";
import {
  computeNotificationSignature,
  parseMidtransTime,
  verifyNotificationSignature,
} from "../lib/payments/midtrans";

const expiresAt = new Date("2026-12-12T10:00:00Z");
const before = new Date("2026-12-12T09:59:59Z");
const exact = new Date("2026-12-12T10:00:00Z");
const after = new Date("2026-12-12T10:00:01Z");

const decide = (
  currentStatus: OrderStatus,
  providerStatus: string,
  paidAt: Date | null = before,
  fraudStatus?: string
) => decideOutcome({ currentStatus, providerStatus, paidAt, expiresAt, fraudStatus });

test("settlement sebelum atau tepat di batas memberi manfaat", () => {
  assert.deepEqual(
    { t: decide("pending", "settlement").target, g: decide("pending", "settlement").grantBenefit },
    { t: "paid", g: true }
  );
  assert.equal(decide("pending", "settlement", exact).target, "paid");
});

test("callback terlambat tapi paid_at sebelum expiry: expired → paid", () => {
  const out = decide("expired", "settlement", before);
  assert.equal(out.target, "paid");
  assert.equal(out.grantBenefit, true);
});

test("dibayar setelah expiry menjadi paid_late tanpa manfaat", () => {
  for (const status of ["pending", "expired"] as const) {
    const out = decide(status, "settlement", after);
    assert.equal(out.target, "paid_late");
    assert.equal(out.grantBenefit, false);
    assert.ok(out.needsReview);
  }
});

test("pembayaran setelah failed/cancelled menjadi paid_late tanpa manfaat", () => {
  for (const status of ["failed", "cancelled"] as const) {
    const out = decide(status, "settlement", before);
    assert.equal(out.target, "paid_late");
    assert.equal(out.grantBenefit, false);
  }
});

test("notifikasi duplikat pada order yang sudah paid tidak berefek", () => {
  for (const status of ["paid", "paid_late", "refunded", "disputed"] as const) {
    const out = decide(status, "settlement");
    assert.equal(out.target, null);
    assert.equal(out.grantBenefit, false);
  }
});

test("settlement tanpa waktu bayar tidak memberi manfaat", () => {
  const out = decide("pending", "settlement", null);
  assert.equal(out.target, null);
  assert.equal(out.grantBenefit, false);
  assert.ok(out.needsReview);
});

test("kartu capture hanya sukses jika fraud accept; challenge perlu review", () => {
  assert.equal(decide("pending", "capture", before, "accept").target, "paid");
  const challenge = decide("pending", "capture", before, "challenge");
  assert.equal(challenge.target, null);
  assert.ok(challenge.needsReview);
});

test("deny/cancel/expire hanya mengubah order pending", () => {
  assert.equal(decide("pending", "deny").target, "failed");
  assert.equal(decide("pending", "cancel").target, "cancelled");
  assert.equal(decide("pending", "expire").target, "expired");
  assert.equal(decide("paid", "cancel").target, null);
  assert.equal(decide("paid", "expire").target, null);
});

test("refund & chargeback ditandai review dan tidak otomatis mencabut manfaat", () => {
  const refund = decide("paid", "refund");
  assert.equal(refund.target, "refunded");
  assert.equal(refund.grantBenefit, false);
  assert.ok(refund.needsReview);
  assert.equal(decide("paid", "chargeback").target, "disputed");
  assert.equal(decide("pending", "refund").target, null);
});

test("status provider tidak dikenal ditandai review", () => {
  const out = decide("pending", "aneh");
  assert.equal(out.target, null);
  assert.ok(out.needsReview);
});

test("state machine: transisi ilegal ditolak", () => {
  assert.equal(canTransition("paid", "pending"), false);
  assert.equal(canTransition("paid", "expired"), false);
  assert.equal(canTransition("refunded", "paid"), false);
  assert.equal(canTransition("expired", "paid"), true);
  assert.equal(canTransition("pending", "paid_late"), true);
  for (const status of ORDER_STATUSES) assert.equal(canTransition(status, status), false);
});

test("signature Midtrans: valid diterima, dimanipulasi ditolak", () => {
  const key = "SB-Mid-server-test";
  const base = { order_id: "abc", status_code: "200", gross_amount: "19900.00" };
  const signature_key = computeNotificationSignature(base.order_id, base.status_code, base.gross_amount, key);
  assert.equal(verifyNotificationSignature({ ...base, signature_key }, key), true);
  assert.equal(verifyNotificationSignature({ ...base, gross_amount: "1.00", signature_key }, key), false);
  assert.equal(verifyNotificationSignature({ ...base, signature_key: "x" }, key), false);
  assert.equal(verifyNotificationSignature({ ...base }, key), false);
});

test("waktu Midtrans diparse sebagai WIB", () => {
  assert.equal(
    parseMidtransTime("2026-12-12 17:00:00")?.toISOString(),
    "2026-12-12T10:00:00.000Z"
  );
  assert.equal(parseMidtransTime("bukan tanggal"), null);
  assert.equal(parseMidtransTime(undefined), null);
});

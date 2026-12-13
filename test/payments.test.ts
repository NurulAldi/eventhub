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
  fetchTransactionStatus,
  MidtransApiError,
  parseMidtransTime,
  validateMidtransConfiguration,
  verifyNotificationSignature,
  MidtransConfigError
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
  const secondPartial = decide("partially_refunded", "partial_refund");
  assert.equal(secondPartial.target, null);
  assert.ok(secondPartial.needsReview);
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
  const signatureSecretKey = "signature-secret-test";
  const serverKey = "SB-Mid-server-not-the-signature-key";
  const previousSignatureSecretKey = process.env.MIDTRANS_SIGNATURE_SECRET_KEY;
  const previousServerKey = process.env.MIDTRANS_SERVER_KEY;
  process.env.MIDTRANS_SIGNATURE_SECRET_KEY = signatureSecretKey;
  process.env.MIDTRANS_SERVER_KEY = serverKey;
  const base = { order_id: "abc", status_code: "200", gross_amount: "19900.00" };
  const signature_key = computeNotificationSignature(
    base.order_id,
    base.status_code,
    base.gross_amount,
    signatureSecretKey
  );
  try {
    assert.equal(verifyNotificationSignature({ ...base, signature_key }), true);
    assert.equal(verifyNotificationSignature({ ...base, gross_amount: "1.00", signature_key }), false);
    assert.equal(verifyNotificationSignature({ ...base, signature_key: "x" }), false);
    assert.equal(verifyNotificationSignature({ ...base }), false);
    assert.equal(
      verifyNotificationSignature(
        {
          ...base,
          signature_key: computeNotificationSignature(base.order_id, base.status_code, base.gross_amount, serverKey),
        }
      ),
      false
    );
  } finally {
    if (previousSignatureSecretKey === undefined) delete process.env.MIDTRANS_SIGNATURE_SECRET_KEY;
    else process.env.MIDTRANS_SIGNATURE_SECRET_KEY = previousSignatureSecretKey;
    if (previousServerKey === undefined) delete process.env.MIDTRANS_SERVER_KEY;
    else process.env.MIDTRANS_SERVER_KEY = previousServerKey;
  }
});

test("waktu Midtrans diparse sebagai WIB", () => {
  assert.equal(
    parseMidtransTime("2026-12-12 17:00:00")?.toISOString(),
    "2026-12-12T10:00:00.000Z"
  );
  assert.equal(parseMidtransTime("bukan tanggal"), null);
  assert.equal(parseMidtransTime(undefined), null);
});

test("validasi checkout sandbox menolak production Server Key", () => {
  const previousKey = process.env.MIDTRANS_SERVER_KEY;
  const previousMode = process.env.MIDTRANS_IS_PRODUCTION;
  process.env.MIDTRANS_SERVER_KEY = "Mid-server-test";
  process.env.MIDTRANS_IS_PRODUCTION = "false";

  try {
    assert.throws(
      validateMidtransConfiguration,
      (error: unknown) =>
        error instanceof MidtransConfigError && /bukan Server Key Sandbox/.test(error.message)
    );
  } finally {
    if (previousKey === undefined) delete process.env.MIDTRANS_SERVER_KEY;
    else process.env.MIDTRANS_SERVER_KEY = previousKey;
    if (previousMode === undefined) delete process.env.MIDTRANS_IS_PRODUCTION;
    else process.env.MIDTRANS_IS_PRODUCTION = previousMode;
  }
});

test("validasi checkout menolak Signature Secret Key yang belum dikonfigurasi", () => {
  const previousServerKey = process.env.MIDTRANS_SERVER_KEY;
  const previousMode = process.env.MIDTRANS_IS_PRODUCTION;
  const previousSignatureSecretKey = process.env.MIDTRANS_SIGNATURE_SECRET_KEY;
  process.env.MIDTRANS_SERVER_KEY = "SB-Mid-server-test";
  process.env.MIDTRANS_IS_PRODUCTION = "false";
  delete process.env.MIDTRANS_SIGNATURE_SECRET_KEY;

  try {
    assert.throws(
      validateMidtransConfiguration,
      (error: unknown) =>
        error instanceof MidtransConfigError && /MIDTRANS_SIGNATURE_SECRET_KEY belum dikonfigurasi/.test(error.message)
    );
  } finally {
    if (previousServerKey === undefined) delete process.env.MIDTRANS_SERVER_KEY;
    else process.env.MIDTRANS_SERVER_KEY = previousServerKey;
    if (previousMode === undefined) delete process.env.MIDTRANS_IS_PRODUCTION;
    else process.env.MIDTRANS_IS_PRODUCTION = previousMode;
    if (previousSignatureSecretKey === undefined) delete process.env.MIDTRANS_SIGNATURE_SECRET_KEY;
    else process.env.MIDTRANS_SIGNATURE_SECRET_KEY = previousSignatureSecretKey;
  }
});

test("Status API menyertakan pesan 403 Midtrans tanpa mengekspos respons penuh", async () => {
  const previousServerKey = process.env.MIDTRANS_SERVER_KEY;
  const previousMode = process.env.MIDTRANS_IS_PRODUCTION;
  const previousFetch = globalThis.fetch;
  process.env.MIDTRANS_SERVER_KEY = "SB-Mid-server-test";
  process.env.MIDTRANS_IS_PRODUCTION = "false";
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        status_code: "403",
        status_message: "Server Key has no Core API Read permission",
        secret: "must-not-be-logged",
      }),
      { status: 403, headers: { "Content-Type": "application/json" } }
    );

  try {
    await assert.rejects(
      fetchTransactionStatus("order-test"),
      (error: unknown) =>
        error instanceof MidtransApiError &&
        error.status === 403 &&
        error.message.includes("Core API Read permission") &&
        !error.message.includes("must-not-be-logged")
    );
  } finally {
    globalThis.fetch = previousFetch;
    if (previousServerKey === undefined) delete process.env.MIDTRANS_SERVER_KEY;
    else process.env.MIDTRANS_SERVER_KEY = previousServerKey;
    if (previousMode === undefined) delete process.env.MIDTRANS_IS_PRODUCTION;
    else process.env.MIDTRANS_IS_PRODUCTION = previousMode;
  }
});

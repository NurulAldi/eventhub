import assert from "node:assert/strict";
import test from "node:test";
import { planRefund } from "../lib/monetization/refund-rules";

const base = { orderAmount: 19900, alreadyRefunded: 0 } as const;

test("refund penuh pada order paid", () => {
  const p = planRefund({ ...base, orderStatus: "paid" });
  assert.deepEqual(p, { ok: true, amount: 19900, full: true, nextStatus: "refunded" });
});

test("refund sebagian lalu sebagian lagi lalu sisa menjadi penuh", () => {
  const first = planRefund({ ...base, orderStatus: "paid", requested: 5000 });
  assert.ok(first.ok && !first.full && first.nextStatus === "partially_refunded");
  const second = planRefund({ orderAmount: 19900, orderStatus: "partially_refunded", alreadyRefunded: 5000, requested: 4900 });
  assert.ok(second.ok && second.amount === 4900 && !second.full && second.nextStatus === "partially_refunded");
  const third = planRefund({ orderAmount: 19900, orderStatus: "partially_refunded", alreadyRefunded: 9900 });
  assert.ok(third.ok && third.amount === 10000 && third.full && third.nextStatus === "refunded");
});

test("nominal melebihi sisa atau tidak valid ditolak", () => {
  assert.equal(planRefund({ ...base, orderStatus: "paid", requested: 20000 }).ok, false);
  assert.equal(planRefund({ ...base, orderStatus: "paid", requested: 0 }).ok, false);
  assert.equal(planRefund({ ...base, orderStatus: "paid", requested: 10.5 }).ok, false);
  assert.equal(planRefund({ orderAmount: 100, orderStatus: "partially_refunded", alreadyRefunded: 100 }).ok, false);
});

test("status yang tidak boleh direfund", () => {
  for (const s of ["pending", "failed", "cancelled", "expired", "refunded", "disputed"] as const) {
    assert.equal(planRefund({ ...base, orderStatus: s }).ok, false, s);
  }
});

test("paid_late dan refund_pending hanya refund penuh", () => {
  assert.equal(planRefund({ ...base, orderStatus: "paid_late" }).ok, true);
  assert.equal(planRefund({ ...base, orderStatus: "paid_late", requested: 1000 }).ok, false);
  assert.equal(planRefund({ ...base, orderStatus: "refund_pending" }).ok, true);
});

test("out-of-band refunded order dapat dicatat bila allowOutOfBandRefunded aktif", () => {
  const out = planRefund({ ...base, orderStatus: "refunded", allowOutOfBandRefunded: true });
  assert.deepEqual(out, { ok: true, amount: 19900, full: true, nextStatus: "refunded" });
});

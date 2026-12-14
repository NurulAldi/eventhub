import assert from "node:assert/strict";
import test from "node:test";
import {
  isAutomatedPaymentActive,
  PAYMENT_ACTIVATION_MESSAGE,
} from "../lib/monetization/config";
import { DEFAULT_CATALOG_PRODUCTS } from "../lib/monetization/catalog";

test("pembayaran otomatis nonaktif ketika mode sandbox atau env belum production", () => {
  const prevProd = process.env.MIDTRANS_IS_PRODUCTION;
  const prevKey = process.env.MIDTRANS_SERVER_KEY;
  const prevSig = process.env.MIDTRANS_SIGNATURE_SECRET_KEY;

  try {
    process.env.MIDTRANS_IS_PRODUCTION = "false";
    process.env.MIDTRANS_SERVER_KEY = "SB-Mid-server-sandbox";
    process.env.MIDTRANS_SIGNATURE_SECRET_KEY = "sig-test";
    assert.equal(isAutomatedPaymentActive(), false);

    process.env.MIDTRANS_IS_PRODUCTION = "true";
    process.env.MIDTRANS_SERVER_KEY = "SB-Mid-server-sandbox";
    assert.equal(isAutomatedPaymentActive(), false);

    process.env.MIDTRANS_SERVER_KEY = "Mid-server-prod";
    delete process.env.MIDTRANS_SIGNATURE_SECRET_KEY;
    assert.equal(isAutomatedPaymentActive(), false);

    process.env.MIDTRANS_SIGNATURE_SECRET_KEY = "sig-prod";
    assert.equal(isAutomatedPaymentActive(), true);
  } finally {
    if (prevProd === undefined) delete process.env.MIDTRANS_IS_PRODUCTION;
    else process.env.MIDTRANS_IS_PRODUCTION = prevProd;
    if (prevKey === undefined) delete process.env.MIDTRANS_SERVER_KEY;
    else process.env.MIDTRANS_SERVER_KEY = prevKey;
    if (prevSig === undefined) delete process.env.MIDTRANS_SIGNATURE_SECRET_KEY;
    else process.env.MIDTRANS_SIGNATURE_SECRET_KEY = prevSig;
  }
});

test("pesan aktivasi pembayaran dan katalog bawaan lengkap", () => {
  assert.match(PAYMENT_ACTIVATION_MESSAGE, /tahap aktivasi/i);
  assert.equal(DEFAULT_CATALOG_PRODUCTS.length, 8);
  const kinds = new Set(DEFAULT_CATALOG_PRODUCTS.map((p) => p.kind));
  assert.deepEqual(
    [...kinds].sort(),
    ["category_pin", "featured", "listing_extension", "posting_access"]
  );
  for (const product of DEFAULT_CATALOG_PRODUCTS) {
    assert.ok(product.priceIdr > 0);
    assert.ok(product.durationDays > 0);
  }
});

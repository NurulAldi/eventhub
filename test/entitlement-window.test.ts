import assert from "node:assert/strict";
import test from "node:test";
import {
  computeGrantWindow,
  computeRecoveryWindow,
  rebaseFutureWindows,
  resolveActiveExpiry,
} from "../lib/monetization/entitlement-window";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-12T00:00:00Z");

test("grant tanpa akses aktif dimulai dari sekarang, tepat N×24 jam", () => {
  const w = computeGrantWindow(now, 30);
  assert.equal(w.startsAt.getTime(), now.getTime());
  assert.equal(w.expiresAt.getTime(), now.getTime() + 30 * DAY);
});

test("grant saat akses aktif diperpanjang dari kedaluwarsa berlaku", () => {
  const current = new Date(now.getTime() + 5 * DAY);
  const w = computeGrantWindow(now, 30, current);
  assert.equal(w.startsAt.getTime(), current.getTime());
  assert.equal(w.expiresAt.getTime(), current.getTime() + 30 * DAY);
});

test("akses yang sudah lewat tidak dipakai sebagai titik awal", () => {
  const past = new Date(now.getTime() - DAY);
  const w = computeGrantWindow(now, 7, past);
  assert.equal(w.startsAt.getTime(), now.getTime());
});

test("kedaluwarsa tepat sekarang dianggap tidak aktif", () => {
  const w = computeGrantWindow(now, 7, new Date(now.getTime()));
  assert.equal(w.startsAt.getTime(), now.getTime());
});

test("durasi tidak valid ditolak", () => {
  assert.throws(() => computeGrantWindow(now, 0));
  assert.throws(() => computeGrantWindow(now, -1));
  assert.throws(() => computeGrantWindow(now, 1.5));
});

test("pemulihan akses paid mempertahankan waktu bayar dan tidak mengaktifkan ulang order kedaluwarsa", () => {
  const paidAt = new Date(now.getTime() - 10 * DAY);
  const current = new Date(now.getTime() + 5 * DAY);

  assert.deepEqual(computeRecoveryWindow(paidAt, 30, null, now), {
    startsAt: paidAt,
    expiresAt: new Date(paidAt.getTime() + 30 * DAY),
  });
  assert.deepEqual(computeRecoveryWindow(paidAt, 30, current, now), {
    startsAt: current,
    expiresAt: new Date(current.getTime() + 30 * DAY),
  });
  assert.equal(computeRecoveryWindow(new Date(now.getTime() - 31 * DAY), 30, null, now), null);
});

test("resolveActiveExpiry mengabaikan grant masa depan yang terputus dan menyambung rantai aktif", () => {
  const futureOnly = [{ startsAt: new Date(now.getTime() + 10 * DAY), expiresAt: new Date(now.getTime() + 40 * DAY) }];
  assert.equal(resolveActiveExpiry(futureOnly, now), null);

  const chained = [
    { startsAt: new Date(now.getTime() - DAY), expiresAt: new Date(now.getTime() + 30 * DAY) },
    { startsAt: new Date(now.getTime() + 30 * DAY), expiresAt: new Date(now.getTime() + 60 * DAY) },
  ];
  assert.equal(resolveActiveExpiry(chained, now)?.getTime(), now.getTime() + 60 * DAY);
});

test("rebaseFutureWindows menggeser paket lanjutan ke now atau akhir akses aktif", () => {
  // Kasus 1: tidak ada akses lain yang sedang berjalan -> paket B bergeser ke now
  const rebasedFromNow = rebaseFutureWindows(
    [
      {
        id: "b",
        startsAt: new Date(now.getTime() + 26 * DAY),
        expiresAt: new Date(now.getTime() + 56 * DAY),
      },
      {
        id: "c",
        startsAt: new Date(now.getTime() + 56 * DAY),
        expiresAt: new Date(now.getTime() + 86 * DAY),
      },
    ],
    now
  );
  assert.equal(rebasedFromNow.length, 2);
  assert.equal(rebasedFromNow[0].startsAt.getTime(), now.getTime());
  assert.equal(rebasedFromNow[0].expiresAt.getTime(), now.getTime() + 30 * DAY);
  assert.equal(rebasedFromNow[1].startsAt.getTime(), now.getTime() + 30 * DAY);
  assert.equal(rebasedFromNow[1].expiresAt.getTime(), now.getTime() + 60 * DAY);

  // Kasus 2: masih ada akses X yang sedang berjalan sampai now + 5 hari -> bergeser ke now + 5 hari
  const rebasedAfterActive = rebaseFutureWindows(
    [
      {
        id: "x",
        startsAt: new Date(now.getTime() - 5 * DAY),
        expiresAt: new Date(now.getTime() + 5 * DAY),
      },
      {
        id: "b",
        startsAt: new Date(now.getTime() + 35 * DAY),
        expiresAt: new Date(now.getTime() + 65 * DAY),
      },
    ],
    now
  );
  assert.equal(rebasedAfterActive.length, 1);
  assert.equal(rebasedAfterActive[0].startsAt.getTime(), now.getTime() + 5 * DAY);
  assert.equal(rebasedAfterActive[0].expiresAt.getTime(), now.getTime() + 35 * DAY);
});

import assert from "node:assert/strict";
import test from "node:test";
import { computeGrantWindow } from "../lib/monetization/entitlement-window";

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

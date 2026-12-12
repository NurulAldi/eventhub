import assert from "node:assert/strict";
import test from "node:test";
import {
  computeExtensionWindow,
  getExtensionEligibility,
  isListingVisible,
  type ListingState,
} from "../lib/monetization/listing";

const DAY = 24 * 60 * 60 * 1000;
const ends = new Date("2026-12-01T00:00:00Z");
const base: ListingState = { eventType: "event", status: "completed", eventEndsAt: ends };
const at = (days: number) => new Date(ends.getTime() + days * DAY);

test("bawaan: tampil 7 hari, arsip hari ke-8", () => {
  assert.equal(isListingVisible(base, at(6.9)), true);
  assert.equal(isListingVisible(base, at(7)), false);
});

test("layak diperpanjang hanya setelah selesai dan sebelum arsip", () => {
  assert.equal(getExtensionEligibility(base, at(-1)).reason, "not_ended");
  assert.equal(getExtensionEligibility(base, at(3)).eligible, true);
  assert.equal(getExtensionEligibility(base, at(7.5)).eligible, true); // masa tersembunyi
  assert.equal(getExtensionEligibility(base, at(8)).reason, "grace_over");
});

test("arsip, batal, dan non-event tidak layak", () => {
  assert.equal(getExtensionEligibility({ ...base, archivedAt: at(8) }, at(9)).reason, "archived");
  assert.equal(getExtensionEligibility({ ...base, status: "cancelled" }, at(2)).reason, "status");
  assert.equal(getExtensionEligibility({ ...base, eventType: "information" }, at(2)).reason, "not_event");
});

test("perpanjangan saat listing aktif menambah dari listing_expires_at", () => {
  const w = computeExtensionWindow(base, at(3), 7);
  assert.equal(w.listingExpiresAt.getTime(), at(14).getTime());
  assert.equal(w.archiveExpiresAt.getTime(), at(15).getTime());
});

test("perpanjangan saat tersembunyi mulai dari waktu bayar", () => {
  const paid = at(7.5);
  const w = computeExtensionWindow(base, paid, 7);
  assert.equal(w.listingExpiresAt.getTime(), paid.getTime() + 7 * DAY);
  assert.equal(w.archiveExpiresAt.getTime(), paid.getTime() + 8 * DAY);
});

test("perpanjangan berulang bertumpuk dari expiry tersimpan", () => {
  const first = computeExtensionWindow(base, at(2), 7);
  const state = { ...base, listingExpiresAt: first.listingExpiresAt, archiveExpiresAt: first.archiveExpiresAt };
  const second = computeExtensionWindow(state, at(3), 30);
  assert.equal(second.listingExpiresAt.getTime(), first.listingExpiresAt.getTime() + 30 * DAY);
  assert.equal(isListingVisible(state, at(10)), true);
  assert.equal(getExtensionEligibility(state, at(10)).eligible, true);
});

test("durasi tidak valid ditolak", () => {
  assert.throws(() => computeExtensionWindow(base, at(1), 0));
});

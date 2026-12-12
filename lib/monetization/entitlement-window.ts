import { DAY_MS } from "@/lib/monetization/config";

export interface GrantWindow {
  startsAt: Date;
  expiresAt: Date;
}

/**
 * Hitung jendela akses baru. Jika masih ada akses aktif, jendela baru dimulai
 * dari tanggal kedaluwarsa yang berlaku agar sisa akses tidak hilang.
 * Fungsi murni agar mudah diuji.
 */
export function computeGrantWindow(
  now: Date,
  days: number,
  currentExpiresAt?: Date | null
): GrantWindow {
  if (!Number.isInteger(days) || days <= 0) {
    throw new Error("Durasi akses harus berupa bilangan bulat positif.");
  }
  const startsAt =
    currentExpiresAt && currentExpiresAt.getTime() > now.getTime()
      ? currentExpiresAt
      : now;
  return { startsAt, expiresAt: new Date(startsAt.getTime() + days * DAY_MS) };
}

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

/**
 * Hitung jendela akses untuk manfaat order paid yang fulfillment-nya perlu
 * dipulihkan. Jendela yang sudah habis tidak boleh mengaktifkan ulang akses.
 */
export function computeRecoveryWindow(
  paidAt: Date,
  days: number,
  currentExpiresAt: Date | null,
  now: Date
): GrantWindow | null {
  if (!Number.isInteger(days) || days <= 0) {
    throw new Error("Durasi akses harus berupa bilangan bulat positif.");
  }
  if (!Number.isFinite(paidAt.getTime()) || !Number.isFinite(now.getTime())) {
    throw new Error("Waktu pemulihan akses tidak valid.");
  }

  const startsAt =
    currentExpiresAt && currentExpiresAt.getTime() > paidAt.getTime()
      ? currentExpiresAt
      : paidAt;
  const expiresAt = new Date(startsAt.getTime() + days * DAY_MS);
  return expiresAt.getTime() > now.getTime() ? { startsAt, expiresAt } : null;
}

/**
 * Hitung akhir masa aktif efektif pada `now` dari daftar jendela entitlement
 * yang tidak dicabut. Hanya jendela yang sudah dimulai pada `now` atau
 * bersambung tanpa jeda dari jendela aktif tersebut yang dihitung aktif.
 */
export function resolveActiveExpiry(windows: GrantWindow[], now: Date): Date | null {
  const nowMs = now.getTime();
  const sorted = windows
    .filter((w) => w.expiresAt.getTime() > nowMs)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.expiresAt.getTime() - b.expiresAt.getTime());

  let activeEndMs: number | null = null;
  for (const w of sorted) {
    const startMs = w.startsAt.getTime();
    const endMs = w.expiresAt.getTime();
    if (activeEndMs === null) {
      if (startMs <= nowMs) {
        activeEndMs = endMs;
      }
    } else if (startMs <= activeEndMs) {
      if (endMs > activeEndMs) activeEndMs = endMs;
    } else {
      break;
    }
  }
  return activeEndMs === null ? null : new Date(activeEndMs);
}

export interface RebasableWindow extends GrantWindow {
  id: string;
}

/**
 * Setelah satu atau lebih entitlement dicabut pada `now`, geser mundur jendela
 * entitlement masa depan (`startsAt > now`) agar langsung menyambung dari
 * `GREATEST(now, previousActiveExpiry)` tanpa menghilangkan durasi aslinya.
 */
export function rebaseFutureWindows(
  remainingWindows: RebasableWindow[],
  now: Date
): RebasableWindow[] {
  const nowMs = now.getTime();
  const active = remainingWindows.filter((w) => w.expiresAt.getTime() > nowMs);
  const started = active.filter((w) => w.startsAt.getTime() <= nowMs);
  const future = active
    .filter((w) => w.startsAt.getTime() > nowMs)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.expiresAt.getTime() - b.expiresAt.getTime());

  let cursorMs = resolveActiveExpiry(started, now)?.getTime() ?? nowMs;
  const updates: RebasableWindow[] = [];

  for (const w of future) {
    const startMs = w.startsAt.getTime();
    const endMs = w.expiresAt.getTime();
    const durationMs = endMs - startMs;
    if (durationMs <= 0) continue;

    if (startMs > cursorMs) {
      const newStartsAt = new Date(cursorMs);
      const newExpiresAt = new Date(cursorMs + durationMs);
      updates.push({ id: w.id, startsAt: newStartsAt, expiresAt: newExpiresAt });
      cursorMs = newExpiresAt.getTime();
    } else if (endMs > cursorMs) {
      cursorMs = endMs;
    }
  }

  return updates;
}

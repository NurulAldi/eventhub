/** Konstanta kebijakan monetisasi (lihat rancangan-implementasi-monet.md). */

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Masa akses posting transisi untuk akun lama: tepat 30 × 24 jam. */
export const LEGACY_ROLLOUT_DAYS = 30;

/** Batas durasi grant admin agar salah ketik tidak memberi akses puluhan tahun. */
export const MAX_ADMIN_GRANT_DAYS = 366;

/**
 * Feature flag. Selama belum "true", server tidak memaksa akses posting
 * sehingga perilaku lama tetap berjalan (aman untuk deploy bertahap).
 */
export function isPostingAccessEnforced(): boolean {
  return process.env.MONETIZATION_ENABLED === "true";
}

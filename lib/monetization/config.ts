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

export const PAYMENT_ACTIVATION_MESSAGE =
  "Sistem pembayaran otomatis sedang dalam tahap aktivasi.";

export const PAYMENT_ACTIVATION_DETAIL =
  "Integrasi payment gateway mode produksi sedang dalam proses verifikasi. Pemanggilan pembayaran otomatis dinonaktifkan sementara demi keamanan transaksi.";

/**
 * Pembayaran otomatis (Snap / Status API di jalur publik) hanya diaktifkan
 * setelah akun payment gateway disetujui untuk mode Production.
 */
export function isAutomatedPaymentActive(): boolean {
  return (
    process.env.MIDTRANS_IS_PRODUCTION === "true" &&
    Boolean(process.env.MIDTRANS_SERVER_KEY?.startsWith("Mid-server-")) &&
    Boolean(process.env.MIDTRANS_SIGNATURE_SECRET_KEY)
  );
}

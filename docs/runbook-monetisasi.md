# Runbook Operasional Monetisasi EventHub

Dokumen ini untuk admin/operator. Semua tindakan dilakukan dari **Dashboard → Pembayaran** dan tercatat di audit (`payment_admin_audit`, `entitlement_audit`, `order_status_history`).

## Kontak & SLA dukungan

- Alamat dukungan: `SUPPORT_EMAIL` (wajib terisi sebelum produksi; dicantumkan di email transaksional).
- Konfirmasi tiket pengguna: maksimal **2 hari kerja**. Keputusan: target **5 hari kerja**.
- Bukti yang sah: ID order / ID transaksi Midtrans. Screenshot pengguna hanya pendukung komplain dan **tidak** mengaktifkan manfaat.
- Kapasitas petugas: minimal satu orang yang memantau antrean "Perlu ditinjau" setiap hari kerja.

## Pemantauan harian (± 5 menit)

1. Buka tab **Order & Pemantauan**. Periksa kartu:
   - *Perlu ditinjau* > 0 → tangani (lihat bawah).
   - *Webhook tertunda > 10 mnt* > 0 → lihat "Webhook tertunda".
   - *Email perlu review / gagal* > 0 → lihat "Email".
   - *Cron terakhir*: `event_lifecycle` dan `payment_reconcile` harus `succeeded` dalam 24 jam.
2. Perhatikan lonjakan order `failed`/`expired` (tanda masalah checkout atau gateway).

## Antrean "Perlu ditinjau" (`needs_review`)

| Alasan di kolom Status | Arti | Tindakan |
|---|---|---|
| Dibayar setelah batas waktu / `paid_late` | Uang masuk tetapi manfaat tidak diberikan (order sudah kedaluwarsa) | Refund penuh (lihat Refund). Email pemberitahuan sudah dijadwalkan otomatis. |
| Nominal/mata uang tidak cocok | Provider melaporkan jumlah berbeda dari order | Klik *Sinkronkan*, bandingkan dengan dashboard Midtrans. Jangan memberi manfaat manual. Refund bila uang diterima. |
| Challenge fraud | Transaksi kartu menunggu keputusan | Putuskan accept/deny di dashboard Midtrans, lalu *Sinkronkan*. |
| Refund/chargeback terdeteksi | Perubahan datang dari Midtrans | Tinjau sisa manfaat; cabut akses bila perlu (tab Akses Posting). |
| Promosi/perpanjangan tidak dapat diaktifkan | Slot penuh / event tidak layak saat dibayar | Order sudah `refund_pending`; lakukan refund penuh. |
| Status provider tidak dikenal / waktu bayar kosong | Data tidak lengkap | *Sinkronkan*; bila tetap, eskalasi ke developer. |

Setelah selesai: **Tandai selesai ditinjau** dengan catatan (wajib).

## Refund

Kebijakan awal (sesuai rancangan):
- **Refund penuh** untuk: pembayaran ganda/kelebihan bayar, manfaat gagal diberikan dalam satu hari kerja, kewajiban hukum, atau permintaan dalam 7 hari kalender sebelum manfaat digunakan.
- **Setelah manfaat digunakan** tidak ada refund otomatis; tinjau kasus manual (boleh partial).
- Refund baru **final** setelah Midtrans mengonfirmasi.

Langkah:
1. Buka detail order → **Refund…**, isi alasan, nominal (kosong = sisa penuh), pilih apakah manfaat dicabut (hanya berlaku untuk refund penuh; akses posting dan promosi dicabut; **perpanjangan masa tampil tidak dibalik otomatis** — tinjau manual).
2. Hasil:
   - **confirmed**: selesai; order menjadi `refunded`/`partially_refunded`; email konfirmasi dijadwalkan.
   - **failed**: Midtrans menolak (metode pembayaran tidak mendukung refund API). Refund ditandai gagal. Buat refund di dashboard Midtrans, lalu buat permintaan refund baru dan gunakan **Konfirmasi refund manual** dengan referensi Midtrans.
   - **unknown** (koneksi terputus): refund tetap `pending`. **Jangan membuat permintaan baru.** Cek dashboard Midtrans; bila refund tidak ada, gunakan *Coba kirim ulang* (aman: memakai kunci idempoten yang sama); bila sudah ada, gunakan *Konfirmasi refund manual*.
3. Order dengan refund `pending` tidak dapat menerima permintaan refund lain.

## Webhook tertunda / tidak diproses

- Penyebab umum: Notification URL Midtrans salah, aplikasi error, signature key salah.
- Periksa **Payment Notification URL** di dashboard Midtrans = `https://<domain>/api/webhooks/midtrans`, lalu gunakan *Resend* notifikasi dari Midtrans atau *Sinkronkan* pada order.
- Rekonsiliasi harian (cron) menyinkronkan order `pending`/`expired` 48 jam terakhir, sehingga pembayaran tidak hilang walau webhook gagal.
- Pembayaran yang tiba sebelum expiry tetap sah walau callback terlambat (diputuskan dari waktu bayar provider).

## Email transaksional

Status outbox `payment_email_outbox`: `retry` (akan dicoba ulang oleh cron), `dead` (gagal permanen — periksa konfigurasi `RESEND_API_KEY`/`EMAIL_FROM`/`APP_URL`), `needs_review` (hasil kirim tidak diketahui; **jangan kirim ulang otomatis** — periksa dashboard Resend untuk `payment-email-<id>`; bila belum terkirim, ubah status ke `retry` lewat SQL).

## Akses posting

- Tab **Akses Posting**: beri (1–366 hari, tercatat sumber `admin_grant`) atau cabut akses.
- Akses kedaluwarsa langsung menghentikan hak mengajukan event; tidak ada masa tenggang.
- Saat akses diperiksa, sistem memulihkan entitlement yang hilang dari order `paid` terverifikasi selama jendela akses pembeliannya masih berlaku. Order yang sudah kedaluwarsa, `paid_late`, atau direfund tidak mengaktifkan akses ulang.
- Akun lama memperoleh grant `legacy_rollout` 30 hari sekali saja pada cutover.

## Sebelum go-live (ringkas)

Backup + restore teruji · migrasi 006–010 di staging · uji sandbox end-to-end · `SUPPORT_EMAIL` terisi · key produksi Midtrans & Notification URL · `CRON_SECRET` Production · grant legacy `--apply` · terakhir `MONETIZATION_ENABLED=true`.

### Checkout sandbox mengembalikan 401

- Pastikan `MIDTRANS_IS_PRODUCTION=false` dan `MIDTRANS_SERVER_KEY` adalah **Server Key Sandbox** dari dashboard sandbox (berawalan `SB-Mid-server-`), bukan Client Key atau Production Server Key.
- Untuk transaksi produksi, gunakan Production Server Key (berawalan `Mid-server-`) dan set `MIDTRANS_IS_PRODUCTION=true`.
- Setelah mengubah `.env.local`, restart server Next.js agar nilai environment terbaru dimuat.
- `MIDTRANS_SIGNATURE_SECRET_KEY` terpisah dari Server Key dan hanya dipakai untuk memverifikasi notifikasi webhook. Ambil nilainya dari bagian **Signature Secret Key** di dashboard Midtrans; jangan gunakan key ini untuk otorisasi Snap API.

### Status API sandbox mengembalikan 403

- Periksa permission untuk Server Key Sandbox yang dipakai aplikasi melalui **Settings → Access Keys** di dashboard sandbox.
- Beri permission **Read** pada produk **Core API** agar key dapat membaca status transaksi. Pertahankan permission minimum yang dibutuhkan; jangan gunakan key Production untuk mengatasi 403 sandbox.
- Setelah mengganti Server Key atau mengubah environment variable, restart server Next.js.

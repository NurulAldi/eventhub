# Security Audit — EventHub

Audit statis, read-only terhadap API routes, autentikasi/otorisasi, akses database, rate limiting, layanan event/registrasi/notifikasi/wishlist/storage, upload, cron, email, proxy, konfigurasi, dan alur UI terkait.

Audit ini tidak melakukan pengujian eksploitasi atau pemeriksaan deployment aktif. Severity di bawah adalah klasifikasi kualitatif berbasis dampak dan kemungkinan; konfigurasi produksi yang tidak dapat diperiksa dapat mengubah tingkat risiko.

## Temuan

### 1. Validasi sertifikat TLS database dinonaktifkan

- **Nama Kerentanan:** Improper Certificate Validation — OWASP A02:2021 Cryptographic Failures; CWE-295
- **Tingkat Keparahan:** HIGH
- **Lokasi:** `lib/db.ts:77-95`
- **Status:** Diperbaiki. Sertifikat sekarang diverifikasi; `DB_SSL_CA` opsional mendukung CA provider khusus. `npm run db:init` menerapkan schema dan migrasi.
- **Analisis Masalah:** Konfigurasi pool PostgreSQL menetapkan `rejectUnauthorized: false` untuk koneksi cloud atau koneksi dengan SSL aktif. Koneksi masih terenkripsi, tetapi sertifikat server tidak diverifikasi. Jika penyerang dapat memposisikan diri pada jalur jaringan, ia dapat menyamar sebagai server database, berpotensi mencuri kredensial database serta membaca atau mengubah data aplikasi. Dampak aktual bergantung pada konfigurasi jaringan dan provider database di deployment.
- **Rekomendasi Perbaikan:** Aktifkan verifikasi sertifikat dan tambahkan CA provider bila diperlukan. Contoh berikut menggambarkan konfigurasi yang disarankan; sesuaikan dengan penentuan SSL yang sudah digunakan aplikasi:

  ```ts
  ssl: isCloudOrSsl
    ? {
        rejectUnauthorized: true,
        ...(process.env.DB_SSL_CA ? { ca: process.env.DB_SSL_CA } : {}),
      }
    : undefined,
  ```

  Pastikan rantai sertifikat database produksi dipercaya oleh runtime. Uji koneksi terhadap konfigurasi TLS provider sebelum deploy; jangan menurunkan verifikasi sertifikat untuk mengatasi kegagalan koneksi.

### 2. Perubahan email profil tidak memverifikasi kepemilikan alamat baru

- **Nama Kerentanan:** Insufficient Verification of Data Authenticity / Account Identifier Change Without Reverification — OWASP A07:2021 Identification and Authentication Failures; CWE-345
- **Tingkat Keparahan:** MEDIUM
- **Lokasi:** `app/api/user/profile/route.ts:41-104`; promosi alamat setelah verifikasi: `app/api/auth/verify-email/route.ts:10-66`; pemeriksaan status verifikasi: `lib/auth.ts:86-90`
- **Status:** Diperbaiki. Perubahan alamat disimpan sebagai `pending_email`, token verifikasi disimpan dalam bentuk hash, dan alamat baru hanya dipromosikan setelah token valid digunakan. Migrasi `004_pending_email_change` menambahkan kolom dan indeks unik untuk alamat pending.
- **Analisis Masalah:** Pengguna yang sudah masuk dapat mengganti email ke alamat yang belum digunakan tanpa membuktikan bahwa ia menguasai alamat tersebut. Perubahan tidak menghapus status `email_verified`, sehingga alamat baru tetap diperlakukan sebagai terverifikasi. Akibatnya alamat email orang lain yang belum terdaftar dapat diklaim sebagai identitas akun, pemilik alamat tersebut dapat terhalang saat mendaftar, dan email sistem dapat dikirim ke alamat yang tidak dikuasai pemilik akun. Constraint unik mencegah penggantian ke alamat yang sudah terasosiasi dengan akun lain.
- **Rekomendasi Perbaikan:** Jangan mengganti email terverifikasi saat permintaan perubahan dibuat. Simpan alamat baru sebagai alamat pending, kirim token verifikasi yang acak dan berumur pendek, lalu promosikan alamat tersebut hanya setelah token valid digunakan. Simpan hash token, bukan token mentah. Tambahkan kolom dan indeks yang sesuai melalui migrasi database. Contoh tahap permintaan:

  ```sql
  UPDATE users
  SET pending_email = $1,
      email_verification_token_hash = $2,
      email_verification_expires_at = $3
  WHERE id = $4;
  ```

  Saat verifikasi, cocokkan hash token dan masa berlaku, pastikan alamat pending masih tersedia, lalu promosikan alamat tersebut, set status terverifikasi, dan hapus token/pending state secara atomik. Alur ini membatasi permintaan perubahan email dan percobaan penebusan token dengan rate limit.

## Area terkait yang ditinjau

- Handler admin dan pengguna menerapkan pemeriksaan role atau kepemilikan; akses daftar pendaftar event diperiksa berdasarkan ID pembuat event.
- Nilai SQL yang dikendalikan melalui API menggunakan parameterized query pada jalur data yang ditinjau.
- Endpoint upload mensyaratkan autentikasi dan service-role key Supabase disimpan di sisi server.
- Endpoint cron memeriksa bearer secret sebelum menjalankan proses lifecycle.
- Konten event dan notifikasi yang ditinjau dirender sebagai teks React, bukan melalui penyisipan HTML mentah.

## Batasan audit

Audit bersifat statis dan tidak memeriksa environment deployment, konfigurasi sertifikat provider, atau perilaku runtime. Karena itu paparan TLS aktual bergantung pada konfigurasi database di produksi. Kredensial pada Docker Compose tampak sebagai nilai default untuk pengembangan lokal; apakah nilai tersebut diganti saat deployment tidak diverifikasi.

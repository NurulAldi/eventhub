# Laporan Audit Keamanan — Langkah 1–4

**Cakupan:** Pemetaan struktur proyek serta audit konfigurasi environment/security, konfigurasi Next.js, proxy/middleware, autentikasi dan manajemen sesi (login, registrasi, JWT/cookie), verifikasi email, serta alur reset password/OAuth yang terkait.

**Metode dan batasan:** Pemeriksaan statis terhadap file sumber asli yang tercantum di bawah; bukan pemeriksaan `git diff` atau pengujian eksploitasi/deployment aktif. Kesimpulan berlaku untuk kode yang dibaca dan tidak memverifikasi konfigurasi environment produksi. Tidak ditemukan alur OAuth atau reset password khusus pada file yang dibaca.

Dokumentasi proyek menjelaskan bahwa proxy hanya melakukan pemeriksaan navigasi awal; otorisasi server-side tetap harus dilakukan terpisah. Tidak ada temuan tambahan dari dokumentasi struktur proyek.

## Ringkasan temuan

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|

Tidak ada kerentanan yang terkonfirmasi pada cakupan Langkah 1. Area yang diperiksa mencakup Broken Authentication, Session Hijacking, flag JWT/cookie, hardcoded secrets, CORS/security headers, dan bypass middleware.

## Rincian temuan

Tidak ada temuan untuk dilaporkan. Karena itu tidak ada cuplikan kode rentan atau remediasi spesifik.

## Daftar File yang Sudah Dibaca Penuh

- `.env.example`
- `.gitignore`
- `AGENTS.md`
- `copilot_instructions.md`
- `README.md`
- `project-structure.md`
- `docker-compose.yml`
- `package.json`
- `next.config.ts`
- `proxy.ts`
- `app/layout.tsx`
- `app/login/page.tsx`
- `app/register/page.tsx`
- `app/verifikasi-email/page.tsx`
- `app/dashboard/layout.tsx`
- `app/dashboard/pengguna/page.tsx`
- `app/api/auth/login/route.ts`
- `app/api/auth/logout/route.ts`
- `app/api/auth/me/route.ts`
- `app/api/auth/register/route.ts`
- `app/api/auth/resend-verification/route.ts`
- `app/api/auth/verify-email/route.ts`
- `context/AuthContext.tsx`
- `lib/auth.ts`
- `lib/db.ts`
- `lib/email-verification.ts`
- `lib/rate-limit.ts`
- `lib/validations/index.ts`

## Langkah 2 — Audit API Routes & Access Control/IDOR

**Cakupan:** Pembacaan penuh seluruh API route/controller dan helper yang langsung terkait untuk memeriksa Broken Access Control (IDOR, privilege escalation), validasi input, dan rate limiting.

### Ringkasan temuan terkonfirmasi

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|

Tidak ada kerentanan yang terkonfirmasi pada API routes dan helper terkait yang ditinjau.

### Catatan bersyarat — rate limit berbasis IP (belum terkonfirmasi)

- **Severity jika kondisi terpenuhi:** Medium (bersyarat; bukan temuan terkonfirmasi).
- **File & Baris:** `lib/rate-limit.ts:12-20`; pemakaian: `app/api/auth/login/route.ts:16-17`, `app/api/auth/register/route.ts:11-12`, `app/api/auth/resend-verification/route.ts:9-10`, `app/api/auth/verify-email/route.ts:9`.
- **Kerentanan:** Keputusan rate limit bergantung pada header forwarding yang tidak dipercaya — CWE-807 (Reliance on Untrusted Inputs in a Security Decision); potensi pengelakan rate limit, bukan bypass autentikasi yang terkonfirmasi.
- **Bukti & Analisis:** Fungsi mengambil alamat pertama dari `X-Forwarded-For`, lalu `X-Real-IP`, tanpa validasi kepercayaan proxy:

  ```ts
  export function getClientIp(request: Request): string {
    const xForwardedFor = request.headers.get("x-forwarded-for");
    if (xForwardedFor) {
      const firstIp = xForwardedFor.split(",")[0].trim();
      if (firstIp) return firstIp;
    }
    const xRealIp = request.headers.get("x-real-ip");
    if (xRealIp) return xRealIp.trim();
    return "127.0.0.1";
  }
  ```

  Jika ingress mempertahankan header yang dapat dikirim penyerang, atau origin aplikasi dapat diakses langsung, penyerang berpotensi mengganti nilai IP untuk menghindari limit berbasis IP pada endpoint yang tercantum. Perilaku ingress/deployment tidak dapat dipastikan dari repository, sehingga ini **bukan temuan terkonfirmasi**.
- **Perbaikan (Remediation):** Ambil IP klien hanya dari mekanisme platform/proxy yang dipercaya. Konfigurasikan ingress untuk menimpa header forwarding, dan batasi akses langsung ke origin aplikasi. Verifikasi konfigurasi deployment sebelum mengklasifikasikan ini sebagai kerentanan.

### Daftar File yang Sudah Dibaca Penuh — Langkah 2

**API routes/controllers**

- `app/api/admin/notifications/route.ts`
- `app/api/admin/stats/route.ts`
- `app/api/admin/users/route.ts`
- `app/api/admin/users/[id]/route.ts`
- `app/api/auth/login/route.ts`
- `app/api/auth/logout/route.ts`
- `app/api/auth/me/route.ts`
- `app/api/auth/register/route.ts`
- `app/api/auth/resend-verification/route.ts`
- `app/api/auth/verify-email/route.ts`
- `app/api/cron/event-lifecycle/route.ts`
- `app/api/events/route.ts`
- `app/api/events/[id]/route.ts`
- `app/api/events/[id]/registrations/route.ts`
- `app/api/notifications/route.ts`
- `app/api/uploads/route.ts`
- `app/api/user/preferences/route.ts`
- `app/api/user/profile/route.ts`
- `app/api/user/registrations/route.ts`
- `app/api/user/submissions/route.ts`
- `app/api/user/wishlist/route.ts`

**Helper, service, dan konfigurasi yang langsung terkait**

- `lib/auth.ts`
- `lib/db.ts`
- `lib/email-verification.ts`
- `lib/event-lifecycle-jobs.ts`
- `lib/event-time.ts`
- `lib/rate-limit.ts`
- `lib/services/event-service.ts`
- `lib/services/notification-service.ts`
- `lib/services/registration-service.ts`
- `lib/services/storage-service.ts`
- `lib/services/wishlist-service.ts`
- `lib/validations/index.ts`
- `proxy.ts`
- `next.config.ts`
- `vercel.json`
- `docker-compose.yml`

## Langkah 3 — Audit Database, File Upload & External Request

**Cakupan:** Pembacaan penuh sumber terkait akses database/query, upload dan penyimpanan file, serta request eksternal. Fokus pada SQL/NoSQL injection, path traversal, unrestricted file upload, dan SSRF.

### Ringkasan temuan

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | `lib/services/storage-service.ts` | 30-36, 48-65 | Penghapusan objek storage di luar kepemilikan event (Broken Access Control; CWE-862, CWE-73) | 8/10 |

### Temuan 1 — Penghapusan objek storage tanpa pemeriksaan kepemilikan

- **Severity:** Medium
- **File & Baris:** `lib/services/storage-service.ts:30-36, 48-65`; alur input dan penghapusan: `lib/validations/index.ts:134-137, 155`, `app/api/events/route.ts:47-48, 63-85`, `lib/services/event-service.ts:592, 604, 923-925, 960-963`, `app/api/events/[id]/route.ts:220-235`.
- **Kerentanan:** Broken Access Control — CWE-862 (Missing Authorization); CWE-73 (External Control of File Name or Path).
- **Bukti & Analisis:** Validasi URL storage hanya memastikan prefix bucket benar dan path tidak mengandung `..`; tidak memeriksa apakah objek terkait dengan event tersebut:

  ```ts
  const publicPrefix = getPublicPrefix(config.baseUrl, config.bucket);
  if (!imageUrl.startsWith(publicPrefix)) return null;

  const objectPath = decodeURIComponent(imageUrl.slice(publicPrefix.length).split("?")[0]);
  // Jangan pernah mengirim path kosong atau path yang mencoba keluar dari bucket.
  if (!objectPath || objectPath.includes("..")) return null;
  return objectPath;
  ```

  Pengguna biasa dapat mengirim URL image yang menunjuk objek lain di bucket melalui pembuatan event. URL tersebut disimpan pada event. Saat admin menghapus event, service mengumpulkan URL image event dan meneruskan object path ke request Supabase dengan service-role key:

  ```ts
  const prefixes = [...objectPaths];
  try {
    const response = await fetch(`${config.baseUrl}/storage/v1/object/${config.bucket}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${config.serviceRoleKey}`,
        apikey: config.serviceRoleKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prefixes }),
    });
  ```

  Akibatnya, jika objek korban diketahui dan berada pada bucket yang sama, penghapusan event penyerang oleh admin dapat menghapus objek korban. Alur ini juga berlaku bagi `descriptionBlocks`: schema menerima item dengan `z.any()` dan proses hapus mengekstrak `content` dari blok gambar. Eksploitasi memerlukan konfigurasi Supabase Storage dengan service-role key dan penghapusan event oleh admin.
- **Perbaikan (Remediation):** Jangan menentukan target penghapusan berdasarkan URL yang dikirim pengguna atau disimpan dari input event. Catat object key yang dibuat server, kaitkan dengan uploader dan event, verifikasi kepemilikan saat key dilekatkan ke event, lalu hapus hanya key yang diambil dari relasi tepercaya tersebut. Contoh jika tabel relasi server-owned tersedia:

  ```ts
  const assets = await client.query<{ object_path: string }>(
    `DELETE FROM event_storage_assets
     WHERE event_id = $1
     RETURNING object_path`,
    [id]
  );

  await deleteStorageObjectKeys(assets.rows.map((asset) => asset.object_path));
  ```

  Validasi URL atau prefix bucket saja tidak cukup untuk mengatasi masalah otorisasi ini.
- **Status:** Diperbaiki. Migration `005_event_storage_assets` mencatat object key dan pemilik upload event. Pembuatan/pembaruan event hanya mengaitkan key milik aktor yang terautentikasi; penghapusan event dan script pembersihan hanya menghapus object key dari relasi aset yang terasosiasi. Asset lama yang tidak memiliki relasi tidak dihapus otomatis agar URL historis yang tidak terverifikasi tidak menjadi target privileged delete.

**Verifikasi perbaikan:** lint, `npx tsc --noEmit`, `npm run test:unit` (7 lulus), dan `npm run build` lulus. `npm run test:integration` belum dapat memverifikasi jalur DB karena koneksi PostgreSQL gagal dengan `self-signed certificate in certificate chain`; tidak ada pengaturan TLS yang dilonggarkan.

### Hasil pemeriksaan kategori lain

Tidak ditemukan SQL/NoSQL injection, eksploit unrestricted file upload, atau SSRF yang terkonfirmasi. Request email server menggunakan endpoint provider tetap; request Supabase menggunakan URL konfigurasi deployment, bukan destination dari request pengguna. Host gambar Next.js juga dibatasi di konfigurasi. Pada `app/event/[id]/page.tsx`, gambar pada blok deskripsi diminta oleh browser pengunjung, bukan diambil oleh server; ini tidak membentuk jalur SSRF.

### Daftar File yang Sudah Dibaca Penuh — Langkah 3

**Konfigurasi**

- `package.json`
- `next.config.ts`

**API routes**

- `app/api/admin/notifications/route.ts`
- `app/api/admin/stats/route.ts`
- `app/api/admin/users/route.ts`
- `app/api/admin/users/[id]/route.ts`
- `app/api/auth/login/route.ts`
- `app/api/auth/logout/route.ts`
- `app/api/auth/me/route.ts`
- `app/api/auth/register/route.ts`
- `app/api/auth/resend-verification/route.ts`
- `app/api/auth/verify-email/route.ts`
- `app/api/cron/event-lifecycle/route.ts`
- `app/api/events/route.ts`
- `app/api/events/[id]/route.ts`
- `app/api/events/[id]/registrations/route.ts`
- `app/api/notifications/route.ts`
- `app/api/uploads/route.ts`
- `app/api/user/preferences/route.ts`
- `app/api/user/profile/route.ts`
- `app/api/user/registrations/route.ts`
- `app/api/user/submissions/route.ts`
- `app/api/user/wishlist/route.ts`

**Database, services, dan helpers**

- `lib/api.ts`
- `lib/auth.ts`
- `lib/db.ts`
- `lib/email-monetization.ts`
- `lib/email-verification.ts`
- `lib/event-lifecycle-jobs.ts`
- `lib/migrations.ts`
- `lib/migrations/001_event_schedule_and_archive.ts`
- `lib/migrations/002_durable_jobs_and_rate_limits.ts`
- `lib/migrations/003_email_attempt_audit.ts`
- `lib/migrations/004_pending_email_change.ts`
- `lib/notifications.ts`
- `lib/rate-limit.ts`
- `lib/services/event-service.ts`
- `lib/services/notification-service.ts`
- `lib/services/registration-service.ts`
- `lib/services/storage-service.ts`
- `lib/services/wishlist-service.ts`
- `lib/submissions.ts`
- `lib/tickets.ts`
- `lib/validations/index.ts`
- `lib/wishlist.ts`

**Scripts dan integration tests**

- `scripts/clear-events.ts`
- `scripts/dedupe-notifications.ts`
- `scripts/init-db.ts`
- `scripts/migrate-db.ts`
- `scripts/test-integration.ts`

**Upload, request, dan UI terkait image**

- `app/pengajuan-event/page.tsx`
- `app/profil/page.tsx`
- `app/register/page.tsx`
- `app/verifikasi-email/page.tsx`
- `app/event/[id]/page.tsx`
- `components/EventCard.tsx`
- `components/EventLocationPicker.tsx`
- `components/EventLocationPreview.tsx`

## Langkah 4 — Audit Frontend / Client-side

**Cakupan:** Pembacaan penuh kode browser/client untuk memeriksa XSS, CSRF, dan kebocoran data sensitif.

### Ringkasan temuan

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟠 HIGH | `app/event/[id]/page.tsx` | 689, 1027 | XSS melalui URL registrasi dengan skema `javascript:` (CWE-79) | 9/10 |

### Temuan 1 — URL registrasi event tidak membatasi skema

- **Severity:** High
- **File & Baris:** `app/event/[id]/page.tsx:689, 1027`; tautan serupa pada tampilan admin: `app/dashboard/page.tsx:548`; input disimpan tanpa pembatasan skema pada `lib/validations/index.ts:154`.
- **Kerentanan:** Cross-Site Scripting (XSS) melalui URL berbahaya — CWE-79.
- **Bukti & Analisis:** Tautan menggunakan URL dari data event secara langsung:

  ```tsx
  <a
    href={event.registrationUrl}
    target="_blank"
    rel="noopener noreferrer"
  >
  ```

  Schema hanya memastikan nilainya string:

  ```ts
  registrationUrl: z.string().trim().optional(),
  ```

  Pengguna yang mengajukan event dapat memasukkan URL `javascript:`. Setelah event disetujui dan dipublikasikan, klik pada tautan menjalankan script dalam origin EventHub. `noopener noreferrer` tidak mencegah eksekusi skema tersebut. Script yang berjalan dapat bertindak sebagai pengguna yang mengeklik, termasuk mengirim request API yang terautentikasi dan membaca data yang tersedia bagi pengguna itu.
- **Perbaikan (Remediation):** Validasi di server saat create dan update agar hanya skema `http:` dan `https:` yang diterima; di sisi client, render tautan hanya jika URL lolos validasi yang sama. Contoh helper:

  ```ts
  function isHttpUrl(value: string): boolean {
    try {
      const protocol = new URL(value).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }
  ```

  Terapkan helper pada validasi `registrationUrl` untuk create/update dan periksa kembali sebelum menyetel `href`. Jangan mengandalkan `rel="noopener noreferrer"` sebagai mitigasi XSS.
- **Status:** Diperbaiki. `registrationUrl` sekarang dibatasi ke HTTP/HTTPS pada schema create/update, dan halaman detail serta dashboard admin memeriksa ulang URL sebelum merender tautan untuk melindungi data lama yang sudah tersimpan.
- **Verifikasi:** Regression test URL, lint, TypeScript check, dan `npm run build` lulus. Unit test: 9 lulus.

### Catatan CSRF dan kebocoran data

- **CSRF:** Tidak ada CSRF terkonfirmasi. Cookie sesi menggunakan `HttpOnly` dan `SameSite=Lax`; endpoint mutasi yang ditinjau umumnya memerlukan JSON, yang membatasi pengiriman form lintas situs biasa. Risiko dari sibling subdomain yang dianggap same-site bergantung pada konfigurasi domain/deployment dan bukan temuan terkonfirmasi.
- **XSS sink lain:** Tidak ditemukan penggunaan `dangerouslySetInnerHTML` atau `innerHTML`, maupun temuan XSS terkonfirmasi lain di luar URL registrasi.
- **Data sensitif:** Tidak ditemukan kebocoran tambahan yang terkonfirmasi melalui client bundle, respons API, browser storage, atau log.

### Daftar File yang Sudah Dibaca Penuh — Langkah 4

**Frontend pages, layouts, dan styles**

- `app/dashboard/layout.tsx`
- `app/dashboard/page.tsx`
- `app/dashboard/pengguna/page.tsx`
- `app/event/page.tsx`
- `app/event/[id]/page.tsx`
- `app/kalender/page.tsx`
- `app/layout.tsx`
- `app/login/page.tsx`
- `app/notifikasi/page.tsx`
- `app/page.tsx`
- `app/pengajuan-event/page.tsx`
- `app/profil/page.tsx`
- `app/register/page.tsx`
- `app/verifikasi-email/page.tsx`
- `app/globals.css`

**Components dan context**

- `components/AdminSidebar.tsx`
- `components/EventCard.tsx`
- `components/EventLocationPicker.tsx`
- `components/EventLocationPreview.tsx`
- `components/Footer.tsx`
- `components/Navbar.tsx`
- `components/NotificationBootstrap.tsx`
- `context/AuthContext.tsx`

**Client libraries dan types**

- `lib/api.ts`
- `lib/auth.ts`
- `lib/event-lifecycle.ts`
- `lib/event-popularity.ts`
- `lib/event-time.ts`
- `lib/notifications.ts`
- `lib/submissions.ts`
- `lib/tickets.ts`
- `lib/wishlist.ts`
- `types/index.ts`

**Server routes/config yang dibaca sebagai konteks**

- `app/api/admin/notifications/route.ts`
- `app/api/admin/stats/route.ts`
- `app/api/admin/users/route.ts`
- `app/api/admin/users/[id]/route.ts`
- `app/api/auth/login/route.ts`
- `app/api/auth/logout/route.ts`
- `app/api/auth/me/route.ts`
- `app/api/auth/register/route.ts`
- `app/api/auth/resend-verification/route.ts`
- `app/api/auth/verify-email/route.ts`
- `app/api/events/route.ts`
- `app/api/events/[id]/route.ts`
- `app/api/events/[id]/registrations/route.ts`
- `app/api/notifications/route.ts`
- `app/api/uploads/route.ts`
- `app/api/user/preferences/route.ts`
- `app/api/user/profile/route.ts`
- `app/api/user/registrations/route.ts`
- `app/api/user/submissions/route.ts`
- `app/api/user/wishlist/route.ts`
- `next.config.ts`
- `proxy.ts`

**Dibaca sebagian untuk menelusuri sumber data URL (bukan file client):**

- `lib/services/event-service.ts` — bagian pemetaan, visibilitas/listing, dan update event.
- `lib/validations/index.ts` — bagian schema create dan update event.

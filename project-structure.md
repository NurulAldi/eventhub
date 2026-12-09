# EventHub Kampus — Arsitektur & Struktur Proyek

## 1. Project Overview & Tech Stack

EventHub Kampus adalah platform Universitas Negeri Padang untuk menemukan, mengelola, dan mengikuti kegiatan kampus seperti seminar, lomba, workshop, beasiswa, dan acara organisasi.

| Area | Teknologi |
|---|---|
| Framework / routing | Next.js `^16.4.3`, App Router, Route Handlers, Turbopack |
| UI | React `^19.3.1`, React DOM `^19.3.1` |
| Bahasa | TypeScript `^5`, strict mode |
| Styling | Tailwind CSS `^4.3.3` dengan `@tailwindcss/turbopack` |
| Database | PostgreSQL (Docker Compose memakai PostgreSQL 16; juga mendukung PostgreSQL cloud) |
| Database driver | `pg` / node-postgres `^8.23.1`, connection pool |
| Validasi | Zod `^3.24.2` atau `^4` |
| Peta | Leaflet `^1.9.4`, React Leaflet `^5.0.0` |
| Lint / script | ESLint `^10.13.0`, `tsx` `^4.23.15` |
| Penyimpanan gambar | Supabase Storage melalui REST API server-side |

Perintah utama: `npm run dev`, `npm run build`, `npm run start`, `npm run lint`, `npm run db:init`, `npm run test:integration`.

## 2. Directory Structure

```text
web-eventhub-final/
├── app/
│   ├── api/
│   │   ├── admin/
│   │   │   ├── notifications/route.ts
│   │   │   ├── stats/route.ts
│   │   │   └── users/
│   │   │       ├── route.ts
│   │   │       └── [id]/route.ts
│   │   ├── cron/
│   │   │   └── event-lifecycle/route.ts
│   │   ├── auth/
│   │   │   ├── login/route.ts
│   │   │   ├── logout/route.ts
│   │   │   ├── me/route.ts
│   │   │       ├── register/route.ts
│   │   │       ├── resend-verification/route.ts
│   │   │       └── verify-email/route.ts
│   │   ├── events/
│   │   │   ├── route.ts
│   │   │   └── [id]/
│   │   │       ├── route.ts
│   │   │       └── registrations/route.ts
│   │   ├── notifications/route.ts
│   │   ├── uploads/route.ts
│   │   └── user/
│   │       ├── preferences/route.ts
│   │       ├── profile/route.ts
│   │       ├── registrations/route.ts
│   │       ├── submissions/route.ts
│   │       └── wishlist/route.ts
│   ├── dashboard/
│   │   ├── layout.tsx
│   │   ├── page.tsx
│   │   └── pengguna/page.tsx
│   ├── event/
│   │   ├── page.tsx
│   │   └── [id]/page.tsx
│   ├── kalender/page.tsx
│   ├── login/page.tsx
│   ├── notifikasi/page.tsx
│   ├── pengajuan-event/page.tsx
│   ├── profil/page.tsx
│   ├── verifikasi-email/page.tsx
│   ├── register/page.tsx
│   ├── favicon.ico
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx
├── components/
│   ├── AdminSidebar.tsx
│   ├── EventCard.tsx
│   ├── EventLocationPicker.tsx
│   ├── EventLocationPreview.tsx
│   ├── Footer.tsx
│   ├── Navbar.tsx
│   └── NotificationBootstrap.tsx
├── context/
│   └── AuthContext.tsx
├── lib/
│   ├── services/
│   │   ├── event-service.ts
│   │   ├── notification-service.ts
│   │   ├── registration-service.ts
│   │   ├── storage-service.ts
│   │   └── wishlist-service.ts
│   ├── validations/
│   │   └── index.ts
│   ├── migrations/
│   │   ├── 001_event_schedule_and_archive.ts
│   │   ├── 002_durable_jobs_and_rate_limits.ts
│   │   └── 003_email_attempt_audit.ts
│   ├── api.ts
│   ├── auth.ts
│   ├── db.ts
│   ├── event-time.ts
│   ├── event-lifecycle-jobs.ts
│   ├── email-monetization.ts
│   ├── email-verification.ts
│   ├── event-lifecycle.ts
│   ├── event-popularity.ts
│   ├── notifications.ts
│   ├── rate-limit.ts
│   ├── submissions.ts
│   ├── tickets.ts
│   ├── wishlist.ts
│   └── migrations.ts
├── public/
│   ├── file.svg
│   ├── globe.svg
│   ├── next.svg
│   ├── vercel.svg
│   └── window.svg
├── scripts/
│   ├── clear-events.ts
│   ├── dedupe-notifications.ts
│   ├── hash-password.ts
│   ├── init-db.ts
│   ├── migrate-db.ts
│   └── test-integration.ts
├── types/
│   └── index.ts
├── AGENTS.md
├── MONETIZATION_PLAN.md
├── README.md
├── copilot_instructions.md
├── docker-compose.yml
├── eslint.config.mjs
├── next.config.ts
├── package.json
├── proxy.ts
├── project-structure.md
├── vercel.json
└── tsconfig.json
```

## 3. Folder & File Responsibilities

### Aplikasi dan UI

- `app/`: routing, halaman, layout, dan API. Nama folder halaman menjadi URL; `[id]` adalah segmen dinamis.
- `app/api/**/route.ts`: Next.js Route Handlers. Tangani HTTP, autentikasi/otorisasi, validasi input, pemetaan status dan respons; jangan menaruh query bisnis kompleks di sini.
- `app/layout.tsx`: root layout, metadata, stylesheet global, provider autentikasi, navigasi, footer, dan bootstrap notifikasi.
- `app/globals.css`: CSS global dan integrasi Tailwind; hindari styling global yang tidak diperlukan.
- `components/`: komponen UI bersama. Letakkan komponen yang digunakan lintas halaman di sini; komponen khusus satu halaman tetap dekat halaman terkait di `app/`.
- `context/AuthContext.tsx`: state autentikasi sisi klien dan operasi login, register, update profil, serta logout.
- `public/`: aset statis yang diakses melalui URL publik. Jangan simpan secret atau file hasil unggah privat di sini.

### Logika aplikasi dan data

- `lib/api.ts`: wrapper fetch dari UI ke `/api/*`; jaga kontrak request/response di sini, bukan query database.
- `lib/auth.ts`: sesi, cookie HTTP-only, verifikasi identitas/role, serta helper otorisasi server.
- `lib/email-verification.ts`: pembuatan token verifikasi sekali pakai, penyimpanan hash, dan pengiriman email melalui Resend.
- `lib/email-monetization.ts`, `lib/event-lifecycle-jobs.ts`: email lifecycle Resend, outbox tahan retry, audit eksekusi cron dan setiap attempt, serta pengarsipan event tanpa hard delete.
- `lib/db.ts`: konfigurasi PostgreSQL, pool singleton, helper query dan inisialisasi skema dasar idempoten. Jangan menambah query bisnis halaman di sini.
- `lib/migrations.ts`, `lib/migrations/`: runner migration berversi yang mencatat versi di `schema_migrations`; jalankan setelah inisialisasi skema dasar.
- `lib/event-time.ts`: konversi waktu event Indonesia (WIB/WITA/WIT) ke timestamp serta validasi batas pengajuan 30 hari.
- `lib/services/`: logika bisnis dan akses repository/query untuk event, registrasi, notifikasi, storage, dan wishlist. Pertahankan pemisahan dari HTTP.
- `lib/services/registration-service.ts`: membuat dan membaca tiket/pendaftaran dari PostgreSQL; localStorage pada UI hanya cache/fallback. `event-service.ts` menolak hard delete event yang sudah memiliki registrasi agar foreign key cascade tidak menghapus tiket.
- `lib/validations/`: schema Zod dan kontrak validasi request. Gunakan ulang schema pada Route Handler terkait.
- `lib/event-lifecycle.ts`, `lib/event-popularity.ts`: fungsi domain murni terkait status dan popularitas event.
- `lib/notifications.ts`, `lib/submissions.ts`, `lib/tickets.ts`, `lib/wishlist.ts`: helper state klien; sebagian menyimpan cache/state di `localStorage` dan menyinkronkannya dengan API. Jangan menganggap localStorage sebagai sumber data otoritatif atau menyimpan secret di sana.
- `lib/rate-limit.ts`: fixed-window limiter PostgreSQL yang state-nya dibagi antar-instance; jangan menggantinya dengan penyimpanan `Map` per proses untuk tindakan sensitif.
- `types/index.ts`: tipe domain lintas modul seperti event, user, dan registrasi. Hindari definisi tipe duplikat bila tipe bersama sudah ada.
- `scripts/`: utilitas operasional dan integrasi DB; jangan dipanggil dari UI sebagai pengganti API.

### Konfigurasi

- `package.json`: dependency dan script proyek. Jangan menambah dependency jika API/platform yang ada mencukupi.
- `tsconfig.json`: TypeScript strict dan alias `@/*` ke root proyek.
- `eslint.config.mjs`: konfigurasi ESLint Next.js Core Web Vitals dan TypeScript.
- `next.config.ts`: konfigurasi Next.js, domain gambar yang diizinkan, dan Turbopack.
- `proxy.ts`: pemeriksaan awal cookie untuk navigasi `/dashboard`; bukan batas keamanan. Route Handler tetap harus memeriksa user/role di server.
- `vercel.json`: Vercel Cron harian untuk lifecycle event. `CRON_SECRET` harus disetel di environment Production.
- `docker-compose.yml`: layanan PostgreSQL 16 lokal; credential default hanya untuk development dan harus dioverride untuk deployment.
- `AGENTS.md`, `copilot_instructions.md`: instruksi kontribusi/AI. Ikuti bersama dokumen ini.
- Environment rahasia seperti `DATABASE_URL`, `AUTH_SECRET`, `SUPABASE_SERVICE_ROLE_KEY` harus disediakan lewat environment lokal/deployment dan tidak boleh dikomit. Awalan `NEXT_PUBLIC_` hanya untuk nilai yang memang aman diekspos ke browser.

## 4. Coding Conventions & Patterns

- **Arsitektur:** App Router berbasis route, dengan komponen bersama dan service layer. Ini bukan implementasi MVC/Clean Architecture yang ketat; jangan menambah lapisan abstraksi tanpa kebutuhan.
- **Naming:** halaman dan endpoint mengikuti konvensi Next.js (`page.tsx`, `layout.tsx`, `route.ts`); komponen React memakai `PascalCase.tsx`; service/helper memakai `kebab-case.ts`; route URL memakai huruf kecil dan kebab-case bila terdiri dari beberapa kata; variabel/fungsi memakai `camelCase`, tipe/interface memakai `PascalCase`.
- **TypeScript:** gunakan tipe konkret, strict mode, dan tipe domain yang sudah tersedia. Hindari `any` dan type assertion tanpa alasan kuat.
- **Import:** gunakan alias `@/` untuk impor dari root proyek; gunakan `import type` untuk tipe saja bila sesuai. Hindari circular dependency dan akses langsung ke service dari komponen klien.
- **React / Next.js:** page/layout adalah Server Component secara default. Tambahkan `"use client"` hanya saat memerlukan state, event handler, context, atau API browser; letakkan batas klien sedekat mungkin ke UI interaktif.
- **API:** Route Handler menangani HTTP dan validasi Zod; delegasikan aturan bisnis dan operasi DB ke `lib/services/`. Periksa sesi dan role server-side pada setiap operasi terlindungi.
- **Database:** gunakan `query`/`queryOne` atau pool dari `lib/db.ts`; selalu gunakan parameter SQL (`$1`, `$2`, ...) untuk data dinamis, bukan interpolasi string. Perubahan skema harus idempoten dan mengikuti mekanisme inisialisasi yang ada.
- **Styling:** gunakan Tailwind CSS sesuai pola UI yang ada; jangan menambah sistem styling atau komponen/library UI baru tanpa kebutuhan dan persetujuan yang jelas.
- **Error:** validasi input di batas API, kembalikan status HTTP yang sesuai, dan jangan menyembunyikan error operasional. Jangan memindahkan secret atau otorisasi ke kode klien.

## 5. Key Data Flows / State Management

1. Halaman/komponen meminta data melalui fungsi `lib/api.ts` yang memanggil `/api/*`.
2. `app/api/**/route.ts` membaca request, memvalidasi payload dengan Zod, dan memeriksa autentikasi/otorisasi bila diperlukan.
3. Route Handler memanggil fungsi di `lib/services/`; service menerapkan aturan bisnis dan mengakses PostgreSQL melalui `lib/db.ts` serta `pg` connection pool.
4. Hasil DB dipetakan ke tipe/domain aplikasi, dikembalikan sebagai JSON, lalu digunakan UI untuk memperbarui tampilan.
5. Pendaftaran membuat akun belum terverifikasi dan mengirim tautan email berumur 24 jam. Verifikasi dilakukan melalui `POST /api/auth/verify-email`; login tidak membuat sesi sampai email terverifikasi. Kolom verifikasi baru default `TRUE` agar akun lama tetap aktif. `proxy.ts` hanya mengarahkan navigasi dashboard tanpa cookie, sedangkan API harus melakukan otorisasi penuh.
6. State autentikasi global berada di React Context. Beberapa helper notifikasi, tiket, submission, dan wishlist juga memakai localStorage untuk state/cache klien; data yang telah memiliki API/DB harus disinkronkan dan server tetap menjadi sumber kebenaran.
7. Gambar event dikirim ke endpoint upload server, lalu disimpan ke Supabase Storage; kunci service role tidak boleh dikirim ke browser.

## 6. Rules for AI Assistant

- Baca `AGENTS.md`, `copilot_instructions.md`, dan bagian relevan dokumen ini sebelum mengubah arsitektur.
- Ikuti dokumentasi Next.js yang terpasang di `node_modules/next/dist/docs/`; jangan mengasumsikan API Next.js dari versi lain.
- Pertahankan TypeScript strict dan gunakan `@/*`, tipe domain, API wrapper, schema Zod, dan service yang sudah ada.
- Jangan membuat folder `components/ui`, ORM, migrasi framework, global state library, atau dependency baru seolah-olah sudah tersedia. Reuse struktur sekarang atau usulkan perubahan eksplisit terlebih dahulu.
- Jangan menaruh query SQL atau aturan bisnis di halaman/komponen; jangan panggil PostgreSQL langsung dari browser.
- Semua SQL untuk input dinamis wajib terparameterisasi. Jangan mengirim `AUTH_SECRET`, `DATABASE_URL`, atau `SUPABASE_SERVICE_ROLE_KEY` ke client, log, maupun source control.
- Jangan mengandalkan `proxy.ts` sebagai satu-satunya proteksi. Validasi sesi dan role di setiap Route Handler terlindungi.
- Pertahankan perilaku UI, respons API, dan status HTTP yang sudah ada; tangani error secara eksplisit, tanpa fallback sukses palsu.
- Jangan menganggap semua state lokal persisten adalah sumber kebenaran server. Pertahankan sinkronisasi API untuk fitur yang disimpan di PostgreSQL.
- Buat perubahan sekecil mungkin, perbarui dokumentasi terkait, lalu jalankan validasi terfokus (`npm run lint` dan/atau `npm run build`) sesuai dampak perubahan.

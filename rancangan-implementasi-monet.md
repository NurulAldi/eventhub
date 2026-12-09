# Rancangan Implementasi Monetisasi EventHub

Dokumen ini menyusun implementasi fitur monetisasi secara berurutan berdasarkan kondisi aplikasi saat ini. Fokusnya adalah akses posting berbayar, perpanjangan masa tampil event, Pin Kategori, dan Featured Global. Kebijakan pada dokumen ini disinkronkan dengan [MONETIZATION_PLAN.md](./MONETIZATION_PLAN.md); harga tetap hipotesis sampai diuji melalui pilot. Payment gateway, entitlement berbayar, perpanjangan listing, Pin, dan Featured belum diimplementasikan; jangan menerima pembayaran produksi sebelum integrasi dan uji staging selesai.

## Prinsip implementasi

- Server dan database adalah sumber kebenaran untuk akses, pembayaran, masa tampil, dan promosi. UI hanya menampilkan status dan memulai alur.
- Akses posting berbayar tidak melewati moderasi. Event yang diajukan pengguna tetap berstatus `pending_review`.
- Pembayaran akses posting bukan verifikasi identitas. Harga admission `events.price` yang ditentukan penyelenggara hanya informasi event dan saat ini tidak dibayar melalui EventHub; biaya produk platform dibayar penyelenggara kepada EventHub. Checkout harus memisahkan harga, penerima, dan manfaatnya.
- Verifikasi email dan akses posting adalah dua hal berbeda. Jangan menggunakan atau mengganti `email_verified` untuk merepresentasikan hak posting berbayar.
- Pemrosesan pembayaran dan pekerjaan terjadwal harus idempoten, dapat diaudit, dan aman dijalankan ulang.
- Tanggal/waktu event disimpan sebagai jadwal lokal dengan zona waktu IANA Indonesia, lalu dikonversi ke timestamp untuk perhitungan.
- Kebijakan lifecycle final: event tampil tujuh hari setelah selesai, tersembunyi satu hari, lalu diarsipkan melalui `archived_at`. Lifecycle tidak pernah menghapus event, akun, pendaftaran, tiket, atau riwayat pembayaran.

## Aturan produk final untuk pilot

1. **Akses posting**
   - Pengguna tanpa akses posting aktif tidak dapat mengajukan event baru.
   - Pembayaran membeli hak mengajukan event, bukan verifikasi identitas. Setiap pengajuan tetap menunggu review admin; jangan memakai label “verified”.
   - Pisahkan biaya produk platform (dibayar penyelenggara kepada EventHub) dari harga tiket/admission event (ditentukan penyelenggara untuk peserta dan saat ini tidak diproses EventHub). Jangan gabungkan dalam satu total tanpa rincian, penerima, dan manfaat yang jelas.
   - Pada tanggal cutover monetisasi, akun `user` aktif yang sudah ada memperoleh satu grant transisi tepat 30 × 24 jam. Grant dicatat sebagai entitlement dengan sumber `legacy_rollout`; sesudahnya akses memerlukan pembelian atau grant admin. Akun setelah cutover tidak memperoleh grant ini.
   - Tentukan grant transisi dari snapshot akun aktif, bukan `email_verified`; jangan mengubah status verifikasi email.
   - Event hanya boleh dimulai dalam rentang 30 × 24 jam sejak waktu pengajuan. Batas maksimum bersifat inklusif (`now + 30 hari`), dihitung dari waktu mulai event dalam zona waktu yang dipilih.
   - Zona waktu yang didukung adalah `Asia/Jakarta` (WIB), `Asia/Makassar` (WITA), dan `Asia/Jayapura` (WIT).
   - Akses yang kedaluwarsa langsung menghentikan hak untuk mengajukan event; tidak ada masa tenggang akses.
   - Grant admin harus melewati mekanisme dan pencatatan audit yang sama seperti aktivasi akses lain.

2. **Pembayaran**
   - Order pembayaran memiliki batas waktu satu jam. Setelah itu order kedaluwarsa dan tidak memberikan manfaat.
   - Nominal dan jenis produk ditentukan server, bukan nilai yang dikirim browser.
   - Pembayaran sebelum akses berakhir memperpanjang dari tanggal kedaluwarsa yang berlaku agar sisa akses tidak hilang.

3. **Masa tampil event**
   - Event selesai pada timestamp akhir jadwal lokal: tanggal akhir adalah `date + duration_days - 1`; jika waktu event tersedia, gunakan jam selesai pada tanggal akhir tersebut.
   - Event tetap dapat tampil tujuh hari setelah selesai, lalu tersembunyi selama tepat satu hari. Pemosting/admin tetap dapat melihatnya selama masa tenggang.
   - Setelah tenggang berakhir, event diarsipkan melalui `archived_at` secara permanen; tidak ada penghapusan otomatis dan event arsip tidak dapat diaktifkan kembali lewat pembelian.
   - Perpanjangan hanya dapat dibeli selama masa tenggang. Jika dibayar sebelum tenggang berakhir, listing tampil kembali untuk durasi yang dibeli sejak pembayaran sukses. Event tetap `completed`; jadwal dan status tidak berubah, pendaftaran tetap tertutup. Query publik boleh menampilkan event `completed` selama masa listing berbayar masih aktif; service pendaftaran tetap menolak pendaftaran. Saat listing masih aktif, perpanjangan menambah durasi dari `listing_expires_at` saat ini.
   - Event `cancelled` atau `archived` tidak memenuhi syarat perpanjangan.
   - Pembayaran perpanjangan memperbarui `listing_expires_at` dan `archive_expires_at` secara atomik. Scheduler harus mengarsipkan berdasarkan `archive_expires_at`, bukan cutoff tetap `event_ends_at + 8 hari`.

4. **Pin dan Featured**
   - Pin Kategori dan Featured Global adalah SKU, harga, entitlement, dan kapasitas berbeda. Satu event hanya boleh memiliki satu penempatan promosi aktif; Pin dan Featured tidak ditumpuk.
   - Hanya event disetujui yang sedang publik (`published`/`active`), belum selesai/dibatalkan/diarsipkan, dan mempunyai waktu cukup untuk seluruh durasi yang dibeli yang memenuhi syarat.
   - Durasi yang dijual adalah 7 atau 30 hari, dimulai saat pembayaran sukses. Jangan tawarkan durasi jika tidak seluruhnya muat sebelum `event_ends_at`.
   - Kapasitas adalah tiga Pin aktif per kategori dan tiga Featured aktif global. Reservasi slot pending berlaku maksimal satu jam, dihitung atomik bersama slot aktif; jika penuh, jangan buat order/tagih.
   - Featured tampil lebih dahulu di beranda dan hasil “Semua kategori”; Pin tampil lebih dahulu hanya untuk daftar kategori terkait. Semua halaman/API memakai ranking yang sama; dalam setiap kelompok promosi urutkan `starts_at`, `event_ends_at`, lalu ID.
   - Label wajib membedakan **Featured · Promosi** dan **Pin · [Kategori] · Promosi**.

## Status implementasi saat ini

- Sudah tersedia: ownership event berbasis ID, pembatasan detail publik, timestamp WIB/WITA/WIT dan validasi 30 hari, migration arsip legacy non-destruktif, PostgreSQL rate limiter, Vercel Cron harian, serta outbox email Resend dengan retry/recovery dan audit.
- Belum tersedia: entitlement akses berbayar, payment gateway/order/webhook/refund, perpanjangan listing, produk dan ranking Pin/Featured, serta UI checkout.
- Migration dan job harus melalui backup/restore serta validasi staging. Cron Production hanya diaktifkan setelah prosedur pemulihan, monitoring, dan penanganan `needs_review`/`dead` diuji.
- Jadwal Vercel Cron adalah `00:17 UTC` setiap hari dan kompatibel dengan satu job harian Vercel Hobby. Retry sub-harian memerlukan paket atau scheduler lain. Set `CRON_SECRET` pada environment Production hanya setelah staging lulus.

## Tahapan implementasi

### 1. Kunci aturan produk dan batas waktu

- Tegaskan bahwa order kedaluwarsa setelah satu jam, sedangkan batas pengajuan event adalah tepat 30 × 24 jam. Masa akses bulanan dan perpanjangan bulanan juga 30 × 24 jam.
- Hitung waktu mulai dan selesai dari tanggal, jam, serta zona waktu event. Migrasi legacy menginferensikan zona dari akhiran WIB/WITA/WIT; tanggal yang tidak dapat diparse tetap dipertahankan dan dilaporkan untuk peninjauan manual.
- Pertahankan `email_verified` dan akun lama apa adanya. Hak posting baru harus memiliki entitlement terpisah; grant transisi legacy satu kali selama 30 hari ditentukan dari snapshot akun aktif saat cutover, bukan dari verifikasi email.
- Pertahankan seluruh baris legacy. Migrasi hanya mengisi `archived_at` untuk event yang `event_ends_at + 8 hari <= waktu migrasi`; data yang diarsipkan tidak muncul ke publik tetapi tetap ada untuk audit dan relasi tiket.
- Baris event lama dengan `created_by IS NULL` tidak boleh dipasangkan ke akun berdasarkan nama penyelenggara. Perbaiki kepemilikan secara manual dan terverifikasi bila diperlukan.
- Payment gateway belum dipilih. Scheduler sudah memakai Vercel Cron harian, kompatibel dengan Hobby; retry di bawah 24 jam memerlukan upgrade atau layanan scheduler terpisah.

**Hasil yang diharapkan:** aturan produk dan batas operasional final yang sama dengan `MONETIZATION_PLAN.md`.

### 2. Bangun fondasi data dan audit

- Gunakan migration berversi melalui `schema_migrations`; `npm run db:init` membuat skema dasar lalu menerapkan migration, sedangkan `npm run db:migrate` menerapkan migration tertunda.
- Migration jadwal menambahkan `time_zone`, `event_starts_at`, `event_ends_at`, dan `archived_at`, lalu mengarsipkan event lama yang melewati masa tampil. Migration tidak menghapus user, event, pendaftaran, atau tiket dan tidak mengubah `email_verified`.
- Tambahkan migration berversi berikutnya untuk entitlement posting/grant legacy dan admin, order pembayaran, promosi pin, dan masa hidup event.
- Simpan snapshot produk dan nominal pada order agar riwayat tidak berubah ketika katalog harga diperbarui.
- Catat pemilik, status order, identitas transaksi provider, waktu pembayaran, referensi event bila ada, dan kunci idempotensi.
- Catat pemberi dan sumber grant admin serta perubahan masa akses.
- Rancang referensi tabel agar arsip event tidak menghapus riwayat pembayaran atau pendaftaran.

**Hasil yang diharapkan:** data monetisasi memiliki jejak audit dan tetap konsisten walaupun harga katalog berubah.

### 3. Tegakkan akses posting di server

- Tambahkan pemeriksaan akses aktif pada `POST /api/events`.
- Validasi batas pengajuan dengan timestamp mulai event `<= now + 30 × 24 jam`; tolak jadwal lampau dan jangan gunakan jam/zona waktu server sebagai asumsi.
- Pertahankan status pengajuan sebagai `pending_review`; status dan flag promosi tidak boleh dikendalikan payload pengguna.
- Sertakan status akses efektif dan tanggal kedaluwarsa pada `/api/auth/me` serta konteks autentikasi frontend untuk kebutuhan tampilan.
- Tambahkan alur grant/revoke admin dengan pencatatan audit.

**Hasil yang diharapkan:** pengguna tanpa hak aktif ditolak di server, dan perubahan payload browser tidak dapat melewati pemeriksaan.

### 4. Integrasikan pembayaran akses posting

- Buat order server-side dengan produk, nominal dari konfigurasi server/database, status menunggu pembayaran, dan waktu kedaluwarsa satu jam.
- Arahkan pengguna ke gateway dan verifikasi callback melalui webhook provider.
- Gunakan status order `pending`, `paid`, `failed`, `cancelled`, `expired`, `paid_late`, `refund_pending`, `partially_refunded`, `refunded`, dan `disputed`; batasi transisi melalui state machine, bukan update status bebas.
- Callback terlambat tetap dapat mengubah `expired` ke `paid` hanya jika waktu pembayaran otoritatif provider `paid_at <= expires_at`. Jika dibayar setelah tenggat atau callback tiba setelah status `cancelled`/`failed`, tandai `paid_late`, jangan berikan manfaat, dan antrekan refund/rekonsiliasi.
- Simpan setiap attempt transaksi dengan unique `(provider, provider_transaction_id)`, inbox webhook append-only dengan unique `(provider, provider_event_id)`, serta fulfillment unik `(order_id, benefit_type)`.
- Verifikasi tanda tangan/status, nominal, mata uang, dan waktu provider sebelum perubahan. Dalam satu transaksi PostgreSQL, kunci order, catat bukti transaksi, ubah status, buat entitlement/promosi, dan catat fulfillment/audit. Email dijadwalkan melalui outbox setelah commit.
- Callback duplikat dijawab sukses tanpa efek kedua. Rekonsiliasi harian membandingkan API/settlement provider dan database; mismatch masuk pemeriksaan manusia dan tidak ditimpa otomatis.
- Kebijakan awal: refund penuh untuk pembayaran ganda/kelebihan bayar, manfaat gagal diberikan dalam satu hari kerja, kewajiban hukum, atau permintaan dalam tujuh hari kalender sebelum manfaat mulai digunakan. Setelah penggunaan, tidak ada refund otomatis; kasus dan manfaat tersisa ditinjau manusia. Refund baru final setelah provider mengonfirmasinya.
- Receipt/provider transaction ID adalah bukti pembayaran; screenshot pengguna hanya bukti komplain dan tidak mengaktifkan manfaat. Simpan order, receipt reference, status transaksi, webhook terverifikasi, refund, kasus dukungan, serta keputusan audit; jangan simpan data kartu/CVV atau rahasia webhook.
- Beri konfirmasi tiket dukungan dalam dua hari kerja dan target keputusan dalam lima hari kerja; `SUPPORT_EMAIL` dan kapasitas petugas wajib siap sebelum produksi.
- Pilih gateway dan tinjau syarat refund terhadap kewajiban hukum sebelum menerima uang; mulai dari sandbox.

**Hasil yang diharapkan:** akses hanya aktif setelah pembayaran terkonfirmasi dan order kedaluwarsa tidak memberi manfaat.

### 5. Verifikasi lifecycle dan terapkan perpanjangan

- Pertahankan timestamp akhir event dan masa listing tujuh hari yang sudah diterapkan.
- Pastikan masa tenggang tepat satu hari hanya menampilkan event kepada pemosting/admin; setelahnya set `archived_at` berdasarkan `archive_expires_at`, jangan menghapus.
- Implementasikan perpanjangan hanya selama masa tenggang dan sebelum order/masa tenggang kedaluwarsa. Pembayaran sukses menampilkan ulang listing selama durasi yang dibeli, memperbarui listing/archive timestamps, dan memungkinkan query publik menampilkan `completed` selagi hak tersebut aktif—tanpa mengubah status event atau membuka pendaftaran.
- Event yang telah `archived` tidak dapat diperpanjang atau dipulihkan melalui pembelian.
- Jangan menghapus event lewat job masa tampil: tabel pendaftaran event menggunakan foreign key `ON DELETE CASCADE`, sehingga hard delete menghapus data tiket. Gunakan `archived_at` dan pertahankan semua relasi.

**Hasil yang diharapkan:** event mengikuti kebijakan masa tampil secara konsisten tanpa kehilangan data transaksi maupun tiket.

### 6. Validasi email dan scheduler sebelum produksi

- Vercel Cron telah dikonfigurasi untuk memanggil `/api/cron/event-lifecycle` satu kali per hari (`17 0 * * *`, UTC); endpoint memverifikasi `Authorization: Bearer CRON_SECRET` dan tidak menerima trigger publik.
- Job mengantrekan pengingat tujuh hari setelah event selesai, mengarsipkan event setelah masa tampil tujuh hari ditambah tenggang satu hari, dan membersihkan bucket rate limit usang. Query publik menyembunyikan event setelah hari ketujuh meski cron belum berjalan.
- Outbox PostgreSQL memakai unique `(event_id, email_type)`, lease dan `FOR UPDATE SKIP LOCKED`; kegagalan 429 dapat dicoba ulang dengan backoff, 4xx permanen menjadi `dead`, dan hasil network/5xx/409 yang ambigu menjadi `needs_review` agar tidak mengirim ganda tanpa pemeriksaan.
- Setiap eksekusi dicatat di `cron_job_runs`; setiap attempt menyimpan `provider_message_id`, waktu, hasil, dan error. Email Resend memakai idempotency key yang berlaku 24 jam; operator harus mengikuti runbook saat hasil delivery ambigu.
- Paket Vercel Hobby hanya mengizinkan satu jadwal cron per hari dan mengeksekusi pada suatu saat di jam yang ditetapkan. Jika bisnis membutuhkan retry lebih cepat dari sehari, upgrade paket atau pilih scheduler terkelola; jangan mengasumsikan cron berfrekuensi tinggi dapat dideploy di Hobby.
- Uji duplikasi pemanggilan, retry 429, respons 409, `needs_review`, pemulihan setelah job gagal, dan pengarsipan tanpa trafik di staging. Jangan menguji recovery pada database produksi. Isi `CRON_SECRET` Production/aktifkan operasional cron hanya setelah pengujian dan pemulihan disetujui.

**Hasil yang diharapkan:** pengingat dan lifecycle event tetap berjalan meskipun tidak ada pengunjung, serta kegagalan bisa ditelusuri dan dicoba ulang.

### 7. Implementasikan pin dan Featured

- Buat SKU, harga, entitlement, dan kuota yang terpisah untuk Pin Kategori dan Featured Global; satu event tidak boleh memiliki keduanya aktif bersamaan.
- Izinkan hanya event disetujui, publik, belum selesai/dibatalkan/diarsipkan, dengan waktu cukup untuk seluruh durasi 7/30 hari sebelum `event_ends_at`.
- Reservasi slot order pending maksimal satu jam dan hitung reservasi plus promosi aktif dalam transaksi yang mencegah overselling. Jika kapasitas penuh, tolak sebelum membuat order atau menerima uang.
- Terapkan tiga slot aktif per kategori dan tiga Featured global. Featured tampil lebih dahulu di beranda dan “Semua kategori”; Pin hanya di atas hasil kategori terkait.
- Terapkan ranking yang sama untuk seluruh halaman/API; gunakan `starts_at`, `event_ends_at`, lalu ID sebagai urutan stabil di dalam placement type.
- Tampilkan label **Featured · Promosi** atau **Pin · [Kategori] · Promosi** dan pisahkan biayanya dari harga tiket event.
- Jangan menggunakan ulang `is_popular`, karena field tersebut merepresentasikan popularitas, bukan promosi berbayar.

**Hasil yang diharapkan:** slot promosi tidak melampaui kuota dan urutannya konsisten di semua daftar publik.

### 8. Lengkapi UI, rollout, dan pengukuran

- Tambahkan tampilan status dan pembelian akses posting.
- Tambahkan alur perpanjangan listing dan pembelian pin/Featured pada pengelolaan event.
- Tambahkan tampilan admin untuk grant akses, status pembayaran, masa berlaku, serta riwayat audit.
- Rollout bertahap: grant admin, akses posting, pembayaran akses, lifecycle dan scheduler, lalu pin/Featured.
- Pantau konversi, pembayaran gagal, webhook tertunda atau duplikat, kegagalan email, dan jumlah event yang diarsipkan.
- Siapkan prosedur pemulihan sebelum mengaktifkan pengarsipan otomatis di produksi.

## Kriteria sebelum produksi

- Pengguna tanpa akses posting aktif ditolak di server, termasuk saat mencoba mengubah payload browser.
- Pengguna dengan akses aktif dapat mengajukan event, tetapi pengajuan tetap menunggu review admin.
- UI/checkout menyatakan bahwa akses posting bukan verifikasi identitas dan membedakan biaya platform dari admission yang ditetapkan penyelenggara.
- Event yang diajukan dimulai tidak lebih dari tepat 30 × 24 jam ke depan; batas tepat 30 hari diterima.
- Batas waktu pembayaran satu jam ditegakkan dan order kedaluwarsa tidak memberi hak.
- Webhook yang gagal, tidak valid, atau dikirim ulang tidak mengaktifkan manfaat atau menggandakan masa akses.
- Pembayaran sesudah expiry menjadi `paid_late` dan tidak mengaktifkan manfaat; pembayaran sebelum expiry tetap sah walau callback datang terlambat.
- Refund, bukti pembayaran, komplain, rekonsiliasi, dan SLA dukungan ditentukan sebelum menerima transaksi produksi.
- Event tampil tujuh hari setelah selesai, tersembunyi satu hari, lalu diarsipkan tanpa dihapus.
- Perpanjangan saat masa tenggang menampilkan listing kembali tanpa mengubah status selesai atau membuka pendaftaran; event arsip tidak dapat dipulihkan dengan membeli.
- Event yang diarsipkan tetap menyimpan baris event, riwayat pembayaran, pendaftaran, dan tiket.
- Pin Kategori dan Featured Global memiliki harga/kapasitas berbeda, eligible hanya pada event yang memenuhi syarat, tidak dapat oversold, diurutkan konsisten, dan memiliki label promosi.
- Penghapusan lifecycle tidak pernah hard-delete. Hard delete manual harus ditolak bila ada pendaftaran/tiket, order/pembayaran, atau audit yang harus dipertahankan.
- Job scheduler aman dijalankan berkali-kali dan hasilnya dapat diaudit.
- Cron dapat berjalan tanpa trafik halaman; retry dan kegagalan ambigu punya status serta prosedur pemulihan.
- Rate limit order/tindakan sensitif memakai storage PostgreSQL bersama semua instance, bukan `Map` lokal proses.


# Rencana Fitur Monetisasi EventHub

Dokumen ini merinci rencana monetisasi untuk akses posting event, perpanjangan masa tampil, Pin Kategori, dan Featured Global. Aturan produk di bawah adalah keputusan untuk pilot; harga tetap hipotesis yang harus diuji, bukan hasil riset pasar tervalidasi. Payment gateway, entitlement berbayar, perpanjangan listing, Pin, dan Featured belum diimplementasikan; jangan menerima pembayaran produksi sebelum integrasi dan uji staging selesai.

## 1. Kondisi sistem saat ini

- Database aplikasi adalah PostgreSQL. Skema `users` dan `events` dibuat secara idempoten melalui `initSchema()` di `lib/db.ts`.
- Pengajuan event user masuk dengan status `pending_review` dan perlu ditinjau admin. Status event dihitung dari `event_ends_at`, yang diturunkan dari tanggal, jam, durasi, dan zona waktu event.
- Endpoint publikasi/pengajuan berada di `app/api/events/route.ts`; pengambilan dan pengurutan event berada di `lib/services/event-service.ts`. Beranda mengambil tiga event pertama untuk bagian “Event Terbaru” di `app/page.tsx`.
- Autentikasi membaca akun dari database melalui `lib/auth.ts` dan `app/api/auth/me/route.ts`.
- Notifikasi yang ada tersimpan di browser melalui `localStorage` (`lib/notifications.ts`). Infrastruktur email Resend sudah digunakan untuk verifikasi; template dan delivery log khusus monetisasi kini tersedia melalui outbox. Payment gateway belum dipilih. Pengarsipan dan pengingat berjalan melalui Vercel Cron harian, bukan trafik halaman.

Implikasi: status verifikasi, aktivasi pembayaran, masa tampil, dan pin harus diputuskan serta diperiksa di server. UI hanya menampilkan status dan memulai alur; UI tidak boleh menjadi sumber kebenaran.

## 2. Aturan produk final untuk pilot

### A. Akses posting

Pembayaran memberikan hak untuk mengajukan event baru selama masa akses aktif:

- Pembayaran membeli hak pengajuan, **bukan verifikasi identitas penyelenggara**. Jangan memberi label “verified”; identitas hanya boleh dinyatakan terverifikasi melalui proses terpisah.
- Akses posting tidak mengubah alur moderasi. Setiap event yang diajukan pengguna tetap `pending_review` dan harus disetujui admin.
- Harga event (`events.price`) adalah nominal admission yang ditetapkan penyelenggara untuk peserta; saat ini nilainya hanya informasi event dan pembayaran admission tidak diproses EventHub. Harga akses posting, perpanjangan, Pin, dan Featured adalah biaya produk platform yang dibayar penyelenggara kepada EventHub. Keduanya tidak saling menggantikan; tampilkan sebagai baris, penerima, dan manfaat terpisah sebelum konfirmasi pembayaran.
- Paket bulanan: tepat 30 × 24 jam.
- Paket tahunan: satu tahun kalender.
- Pembayaran sebelum masa aktif berakhir memperpanjang dari tanggal kedaluwarsa yang sedang berlaku agar sisa masa aktif tidak hilang.
- Akun yang belum memiliki akses aktif tidak dapat membuat pengajuan baru.
- Saat monetisasi diluncurkan, akun `user` aktif yang sudah ada pada tanggal cutover mendapat satu grant transisi selama 30 × 24 jam sejak cutover. Grant dicatat sebagai entitlement tersendiri dengan sumber `legacy_rollout`; setelah habis, pengajuan baru memerlukan pembelian atau grant admin. Akun yang dibuat setelah cutover tidak mendapat grant ini.
- Grant transisi ditentukan dari snapshot akun aktif saat cutover, bukan `email_verified`. Status verifikasi email tetap tidak berubah dan tetap hanya mengatur autentikasi email.
- Akses posting tidak melewati moderasi. Event tetap `pending_review` sampai disetujui admin.
- Event yang sudah terbit tetap mengikuti masa tampilnya sendiri ketika akses posting pemilik habis.

Jangan gunakan label “verified” untuk hak posting karena dapat disalahartikan sebagai verifikasi identitas. Gunakan label UI seperti **Akses posting aktif** dan jangan menyatakan penyelenggara telah diverifikasi identitasnya kecuali memang ada proses terpisah.

Untuk grant manual, admin dapat memberi masa akses sementara atau tanpa kedaluwarsa. Gunakan mekanisme yang sama dengan aktivasi pembayaran, jangan membuat daftar pengecualian di kode aplikasi.

### B. Masa tampil dan perpanjangan event

Hitung masa tampil tujuh hari sejak event **selesai**, bukan sejak diajukan atau dipublikasikan. `event_ends_at` dihitung dari tanggal lokal, jam selesai, `duration_days`, dan zona waktu IANA `Asia/Jakarta`, `Asia/Makassar`, atau `Asia/Jayapura`. Hari akhir adalah `date + duration_days - 1`; jika waktu event tidak tersedia, event berakhir pada tengah malam setelah hari terakhir.

Aturan operasional final:

1. Simpan `listing_expires_at = waktu_event_selesai + 7 hari`. `published_at` tetap dapat dicatat untuk audit, tetapi tidak menjadi awal hitungan masa tampil.
2. Kirim pengingat pembayaran/perpanjangan sebelum masa tampil berakhir. Sertakan harga, pilihan perpanjangan, dan tautan pembayaran.
3. Setelah tujuh hari masa tampil berakhir, sembunyikan event dari publik selama tepat satu hari masa tenggang. Pemosting dan admin tetap dapat melihatnya.
4. Pemosting boleh membeli perpanjangan hanya selama masa tenggang. Jika pembayaran terkonfirmasi sebelum tenggang berakhir, tampilkan kembali listing selama durasi yang dibeli sejak waktu pembayaran sukses. Event tetap `completed`; tanggal/jam acara, status selesai, dan pendaftaran tidak berubah atau dibuka kembali. Jika listing masih aktif saat perpanjangan sukses, tambahkan durasi ke `listing_expires_at` yang berlaku. Query publik boleh menampilkan event `completed` selama masa listing berbayar masih aktif, tetapi service pendaftaran tetap menolak pendaftaran.
5. Setelah masa tenggang berakhir, set `archived_at`. Perpanjangan memperbarui `listing_expires_at` dan `archive_expires_at` secara atomik; scheduler mengarsipkan berdasarkan `archive_expires_at`, bukan cutoff tetap `event_ends_at + 8 hari`. Event yang sudah diarsipkan tidak dapat diaktifkan kembali lewat pembelian perpanjangan.
6. Pertahankan riwayat order, pembayaran, pendaftaran, dan tiket. Event yang dibatalkan tidak memenuhi syarat untuk perpanjangan.

Semua produk “bulanan” berarti tepat 30 × 24 jam. Batas pengajuan event juga `now + 30 × 24 jam` berdasarkan timestamp mulai event. Event yang telah selesai **tidak pernah membuka kembali pendaftaran** akibat perpanjangan listing. Siklus lifecycle hanya mengarsipkan, tidak menghapus event, akun, pendaftaran, tiket, atau riwayat pembayaran.

`listing_expires_at` adalah batas akhir masa tampil awal di website, bukan tanggal pelaksanaan event. `archive_expires_at` adalah batas akhir masa tenggang satu hari. `time_zone` menyimpan zona waktu event dan `event_starts_at`/`event_ends_at` menyimpan hasil konversi ke timestamp. Jangan mengubah `date` atau `duration_days` untuk memperpanjang listing.

### C. Pin event

- Jual **Pin Kategori** dan **Featured Global** sebagai SKU, entitlement, harga, dan kapasitas yang berbeda. Satu event hanya boleh memiliki satu penempatan promosi aktif pada satu waktu; tidak boleh menumpuk Pin dan Featured.
- Keduanya hanya tersedia untuk event yang telah disetujui, sedang publik (`published`/`active`), belum selesai/dibatalkan/diarsipkan, dan mempunyai sisa waktu acara yang cukup untuk seluruh durasi promosi yang dibeli.
- Durasi yang ditawarkan adalah 7 atau 30 hari dan dihitung dari konfirmasi pembayaran. Jika durasi penuh tidak muat sebelum `event_ends_at`, jangan tawarkan produk tersebut.
- Batasi Pin menjadi tiga slot aktif per kategori dan Featured menjadi tiga slot aktif global. Order yang belum dibayar boleh menahan slot maksimal satu jam; reservasi dan penghitungan kapasitas harus atomik. Jika tidak ada slot, jangan buat order/tagih.
- Featured muncul lebih dahulu di beranda dan daftar “Semua kategori”; Pin muncul lebih dahulu hanya pada daftar kategori yang cocok. Gunakan pengurutan yang sama pada semua halaman/API terkait; di dalam kelompok promosi urutkan `starts_at`, lalu `event_ends_at`, lalu ID agar deterministik.
- Beri label yang membedakan **Featured · Promosi** dan **Pin · [Kategori] · Promosi**. Jangan menyamarkan promosi sebagai popularitas.
- Jangan memakai ulang `is_popular`; field tersebut sudah merepresentasikan popularitas, bukan promosi berbayar.

## 3. Kisaran harga awal untuk pilot

Harga berikut merupakan titik awal untuk menguji minat penyelenggara kampus. Uji melalui pilot dan tinjau tingkat pembelian, penggunaan, serta keluhan sebelum menetapkan harga permanen.

| Produk | Kisaran uji | Titik harga awal |
|---|---:|---:|
| Akses posting 1 bulan | Rp19.000–39.000 | Rp19.900 |
| Akses posting 1 tahun | Rp149.000–299.000 | Rp159.000 |
| Perpanjangan tampil 7 hari | Rp7.000–15.000 | Rp9.900 |
| Perpanjangan tampil 1 bulan | Rp19.000–40.000 | Rp24.900 |
| Pin Kategori 7 hari | Rp15.000–30.000 | Rp19.900 |
| Pin Kategori 30 hari | Rp40.000–80.000 | Rp49.900 |
| Featured Global 7 hari | Rp30.000–60.000 | Rp39.900 |
| Featured Global 30 hari | Rp80.000–150.000 | Rp99.900 |

Semua angka adalah harga uji awal yang belum tervalidasi. Di checkout, tampilkan dengan jelas bahwa harga akses posting/perpanjangan/penempatan adalah biaya platform untuk penyelenggara, sedangkan `events.price` adalah biaya peserta yang ditetapkan penyelenggara. Tampilkan manfaat, penerima pembayaran, dan tanggal/durasi aktif untuk setiap baris sebelum user menyetujui order.

## 4. Rancangan data

Nama kolom berikut adalah rancangan, bukan migration yang sudah dibuat.

### Tabel `users`

- Tambahkan tabel/kolom entitlement posting terpisah dari `email_verified`; jangan mengganti status verifikasi email akun lama.
- Hak posting efektif diperiksa terhadap masa berlaku entitlement di server.
- Simpan sumber grant (`payment` atau `manual`) dan identitas admin pemberi grant untuk audit.

Akses efektif harus memeriksa masa berlaku entitlement langsung di database, bukan menunggu scheduler memperbarui boolean. Jangan mengubah `email_verified`; status tersebut tetap khusus untuk autentikasi email.

### Tabel `events`

- `published_at TIMESTAMPTZ`
- `time_zone VARCHAR(64)` dengan nilai zona IANA Indonesia yang didukung
- `event_starts_at TIMESTAMPTZ`, `event_ends_at TIMESTAMPTZ`
- `listing_expires_at TIMESTAMPTZ`
- `archive_expires_at TIMESTAMPTZ`
- `archived_at TIMESTAMPTZ`

Hitung `listing_expires_at` awal dari `event_ends_at + 7 hari`, lalu `archive_expires_at` dari `listing_expires_at + 1 hari`. Perpanjangan yang sukses menggeser kedua timestamp sesuai aturan listing di atas. Selama masa tenggang, sembunyikan event dari pengguna lain tetapi izinkan pemosting melihatnya. Scheduler mengarsipkan berdasarkan `archive_expires_at`; jangan hard-delete event.

### Tabel pembayaran dan promosi

Siklus order yang sah:

| Status saat ini | Status berikutnya | Syarat |
|---|---|---|
| `pending` | `paid` | Provider mengonfirmasi status, nominal, mata uang, dan `paid_at <= expires_at`. |
| `pending` | `failed`, `cancelled`, `expired` | Status final terverifikasi dari provider atau order kedaluwarsa setelah rekonsiliasi. |
| `expired` | `paid` | Callback terlambat, tetapi API provider membuktikan pembayaran terjadi sebelum `expires_at`; manfaat boleh diberikan sekali. |
| `expired`, `cancelled`, `failed` | `paid_late` | Provider membuktikan pembayaran terjadi setelah batas atau setelah status final; **jangan** berikan manfaat otomatis. Buat tugas refund/rekonsiliasi. |
| `paid` | `refund_pending`, `disputed` | Refund/komplain diajukan dan dicatat; manfaat dibekukan atau dicabut sesuai kebijakan di bawah. |
| `refund_pending` | `refunded`, `partially_refunded`, `paid` | Hanya setelah provider mengonfirmasi hasil refund atau menolak refund. |
| `disputed` | `paid`, `refund_pending` | Setelah keputusan final provider; jangan mengubah status hanya dari klaim pengguna. |

`paid_late`, `refunded`, dan `disputed` tidak boleh dianggap sebagai akses aktif. Pada `disputed`, bekukan penggunaan manfaat yang belum terpakai sambil menunggu keputusan provider; jangan menghapus riwayat manfaat yang sudah digunakan. Jika refund ditolak, kembalikan order ke `paid` hanya setelah provider mengonfirmasi settlement dan audit mencatat keputusan. Simpan perubahan status sebagai ledger/event append-only; koreksi dibuat sebagai event baru, bukan mengedit atau menghapus bukti sebelumnya.

Tabel order/pembayaran perlu menyimpan:

- pemilik, tipe produk, nominal IDR, status, ID transaksi provider, waktu dibuat, dan waktu pembayaran;
- referensi ke event bila order untuk pin/perpanjangan;
- snapshot detail produk/nominal agar riwayat tetap benar walau harga katalog berubah;
- `expires_at`, `paid_at` dari provider, mata uang, status fulfillment/refund, serta kunci idempotensi order;
- setiap transaksi pada tabel terpisah dengan unique constraint `(provider, provider_transaction_id)`;
- setiap refund dengan unique `(provider, provider_refund_id)`, nominal, alasan, waktu permintaan, dan waktu konfirmasi;
- webhook inbox append-only dengan unique constraint `(provider, provider_event_id)`, waktu diterima, hasil verifikasi tanda tangan, dan payload yang sudah disaring dari rahasia;
- kunci fulfillment unik `(order_id, benefit_type)` agar callback, polling, dan rekonsiliasi tidak menggandakan manfaat.

Webhook hanya membangunkan pemrosesan: verifikasi tanda tangan dan, bila perlu, status melalui API provider terlebih dahulu. Dalam satu transaksi PostgreSQL, kunci order dengan `SELECT ... FOR UPDATE`, validasi nominal/mata uang/waktu provider, catat transaksi, ubah order, buat entitlement/promosi, dan catat audit/fulfillment. Jika manfaat perlu memicu email, masukkan ke outbox dalam transaksi yang sama; jangan memanggil layanan eksternal di tengah transaksi.

Callback duplikat harus dijawab sukses tanpa efek kedua. Callback dengan ID event berbeda tetapi transaksi yang sama juga tertahan oleh unique constraint transaksi. Pembayaran sebelum `expires_at` tetap sah walau callback datang terlambat; pembayaran setelahnya menjadi `paid_late`, tidak membuka akses/pin, dan masuk antrian refund/rekonsiliasi. Jangan percaya screenshot atau browser redirect sebagai bukti pembayaran.

Jalankan rekonsiliasi harian terhadap API/settlement provider untuk order `pending` yang lewat tenggat, `paid_late`, refund tertunda, dan status yang berbeda. Perbedaan tidak boleh ditimpa otomatis: simpan temuan, buka kasus dukungan, dan minta keputusan admin. Replay event provider harus melalui idempotency constraint yang sama.

#### Refund, bukti pembayaran, komplain, dan dukungan

- Ajukan refund penuh untuk pembayaran ganda/kelebihan bayar, pembayaran valid yang manfaatnya gagal diberikan dalam satu hari kerja, atau kewajiban hukum. Pengguna dapat meminta refund dalam tujuh hari kalender jika manfaat belum mulai digunakan. Setelah manfaat berjalan/digunakan, tidak ada refund otomatis; kasus ditinjau manusia dan manfaat masa depan yang belum terpakai dapat dicabut. Hukum perlindungan konsumen yang berlaku tetap mengesampingkan kebijakan ini.
- Refund hanya dianggap selesai setelah provider mengonfirmasi status dan ID refund. Jangan menandai refund sukses hanya karena permintaan refund diterima.
- Bukti utama adalah status dan receipt dari provider, transaction ID, nominal/mata uang, serta waktu settlement. Screenshot yang dikirim pengguna hanya bahan pemeriksaan komplain; tidak pernah mengaktifkan manfaat.
- Simpan bukti/receipt provider dan hasil rekonsiliasi yang diperlukan. Jangan menyimpan PAN kartu, CVV, kredensial bank, atau payload webhook mentah yang berisi rahasia. Bukti tambahan yang diunggah untuk komplain harus disimpan privat dengan akses admin terbatas dan masa retensi terdokumentasi.
- Catat tiket dukungan dengan `order_id`, pengguna, kategori, waktu, bukti terpilih, admin penanggung jawab, keputusan, dan riwayat komunikasi. Target layanan: konfirmasi penerimaan dalam dua hari kerja dan keputusan dalam lima hari kerja; sebelum launch, konfigurasikan alamat `SUPPORT_EMAIL` dan pastikan kapasitas operasional untuk target ini.
- Simpan bukti komplain sebagai referensi object privat (bukan URL publik); tetapkan masa retensi dan proses penghapusan sesuai kewajiban hukum sebelum menerima unggahan.

Buat tabel penempatan promosi dengan `event_id`, `placement_type` (`category_pin` atau `featured_global`), kategori untuk Pin, `starts_at`, `ends_at`, dan referensi order. Aktivasi serta reservasi kuota dihitung server dan diproses atomik setelah pembayaran terkonfirmasi.

## 5. Alur pembayaran, email, dan pekerjaan terjadwal

1. User memilih produk dan server membuat order dengan status menunggu pembayaran.
2. Server mengarahkan user ke payment gateway.
3. Endpoint webhook memverifikasi tanda tangan/provider, memastikan order yang sesuai, lalu mengubah status secara transaksional.
4. Hanya pembayaran valid berstatus sukses yang mengaktifkan akses posting, memperpanjang masa tampil, mengaktifkan Pin Kategori, atau mengaktifkan Featured Global.
5. Webhook diproses idempoten: pengiriman ulang tidak boleh menggandakan manfaat.
6. Scheduler server memeriksa masa tampil, mengirim email pengingat, menyembunyikan event selama masa tenggang, lalu mengarsipkannya tanpa menghapus baris atau riwayat terkait.
7. Catat pengiriman email dan hasil pemrosesan job agar kegagalan bisa di-retry tanpa mengirim email atau menghapus data berulang kali.

Jangan menjadikan request `GET /api/events` sebagai mekanisme utama untuk mengirim email, menagih, atau mengarsipkan event. Job lifecycle saat ini dijalankan Vercel Cron harian pukul `00:17 UTC` (`vercel.json`), sehingga tetap berjalan tanpa trafik. Cron Vercel pada paket Hobby hanya mendukung satu eksekusi per hari dan dapat berjalan kapan saja dalam jam yang dijadwalkan; retry job tertunda sampai eksekusi berikutnya. Jika SLA retry lebih cepat diperlukan, naikkan paket atau pindah ke scheduler terkelola yang lebih sering, bukan mengandalkan request halaman.

Set `CRON_SECRET` pada environment Production Vercel. Endpoint `/api/cron/event-lifecycle` hanya menerima `Authorization: Bearer <CRON_SECRET>`. Outbox email dan log `cron_job_runs` berada di PostgreSQL; unique key mencegah reminder terduplikasi, retry Resend menggunakan idempotency key (retensi provider 24 jam), pengarsipan memakai update idempoten, dan baris `sending` yang hasilnya tidak diketahui dipindahkan ke `needs_review` agar operator memeriksa log Resend sebelum retry manual. Kegagalan transient 429 dijadwalkan ulang dengan backoff, 4xx permanen menjadi `dead`, sedangkan konflik idempotency HTTP 409 perlu direkonsiliasi di `needs_review`.

Rujukan operasional: [Vercel Cron Jobs](https://vercel.com/docs/cron-jobs) dan [Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys).

## 6. Status implementasi dan pekerjaan tersisa

Sudah tersedia: otorisasi event berbasis ID pemilik dan batas baca publik; timestamp event WIB/WITA/WIT serta validasi pengajuan 30 hari; migration legacy yang mempertahankan data dan mengarsipkan event lama; PostgreSQL rate limiter; Vercel Cron harian, outbox Resend, retry/recovery, dan audit eksekusi/attempt.

Belum tersedia dan wajib selesai sebelum pembayaran atau promosi dijual:

1. Entitlement berbayar/grant akses posting, order, webhook provider, rekonsiliasi, refund, dan audit fulfillment. Provider belum dipilih; payment production harus nonaktif.
2. Perpanjangan listing yang memperbarui batas tampil/arsip dan membuat query publik memasukkan event `completed` hanya selama entitlement perpanjangan aktif, tanpa mengubah status selesai atau membuka pendaftaran.
3. SKU serta reservasi kuota Pin Kategori/Featured Global, ranking konsisten pada semua daftar publik, label promosi, checkout dengan biaya platform dan harga tiket event yang terpisah.
4. UI untuk checkout dan pengelolaan manfaat; jangan menerima status, harga, atau flag promosi dari payload browser sebagai sumber kebenaran.
5. Backup/restore, migrasi tertunda, retry job, dan seluruh skenario webhook diuji di staging. Cron Production baru diaktifkan setelah prosedur pemulihan dan monitoring `needs_review`/`dead` disetujui.

## 7. Tahapan rollout

1. Aturan produk dan fondasi kepemilikan/waktu/arsip sudah ditetapkan. Lengkapi backup/restore serta validasi migration di staging.
2. Rancang entitlement akses, katalog terpisah, order dan webhook; pilih provider dan uji semua status di sandbox.
3. Implementasikan akses posting di server, tetapi pertahankan review admin wajib untuk setiap event.
4. Implementasikan perpanjangan sesuai kebijakan dan scheduler; uji pengulangan, pemulihan, serta lifecycle di staging sebelum mengaktifkan cron Production.
5. Implementasikan Pin Kategori dan Featured Global sebagai produk/kuota terpisah, lalu validasi pengurutan dan label di semua daftar.
6. Jalankan pilot terbatas hanya setelah dukungan, refund, monitoring, dan pemulihan siap. Ukur pembayaran sukses/gagal, komplain, job terlambat, pengajuan, dan pendaftaran sebelum menetapkan harga permanen.

## 8. Kriteria penerimaan dan pengujian

- User tanpa akses aktif mendapat penolakan saat mengajukan event; mengganti payload browser tidak dapat melewati pemeriksaan.
- User dengan akses aktif dapat mengajukan event, tetapi event tetap menunggu review admin.
- Pembayaran akses tidak ditampilkan sebagai verifikasi identitas. Checkout membedakan biaya platform dari harga tiket yang ditetapkan penyelenggara.
- Pembayaran bulanan/tahunan memberi tanggal kedaluwarsa yang benar; pembelian sebelum kedaluwarsa menambahkan masa dari tanggal kedaluwarsa sebelumnya.
- Pembayaran gagal, webhook tidak valid, dan webhook duplikat tidak memberikan manfaat atau menggandakan masa akses.
- Callback terlambat membedakan `paid_at` sebelum/sesudah `expires_at`; pembayaran lewat tenggat tidak memberikan manfaat otomatis.
- ID transaksi provider, event webhook, dan fulfillment memiliki unique constraint; status gateway direkonsiliasi tanpa menimpa bukti.
- Refund, bukti pembayaran, komplain, dan dukungan memiliki kebijakan serta jejak audit sebelum order produksi dibuka.
- Hitung tujuh hari sejak timestamp akhir event hasil konversi zona waktu, bukan sejak publikasi.
- Email pengingat dikirim pada waktu yang ditetapkan, dan kegagalan email dapat di-retry.
- Setelah tujuh hari tampil dan satu hari tersembunyi, event hanya diarsipkan (`archived_at`); job lifecycle tidak pernah menghapus event atau relasinya.
- Perpanjangan yang dibayar selama masa tenggang menampilkan kembali event selama durasi yang dibeli, tanpa mengubah `completed` atau membuka pendaftaran; query publik menghormati masa perpanjangan dan scheduler memakai `archive_expires_at`; event yang sudah diarsipkan tidak dapat diperpanjang.
- Migration legacy tidak menghapus akun, event, pendaftaran, atau mengubah status verifikasi email.
- Akun aktif yang ada saat cutover menerima satu grant transisi 30 hari yang tercatat terpisah dari status verifikasi email; akun baru tidak menerima grant legacy.
- Pin Kategori dan Featured Global mempunyai SKU, harga, dan kuota terpisah; kapasitas tiga per kategori dan tiga global tidak dapat oversold, ranking konsisten, dan label promosi terlihat.
- Penghapusan otomatis tidak digunakan. Penghapusan manual admin harus menolak event yang masih memiliki pendaftaran/tiket, order, pembayaran, atau bukti audit; jangan mengandalkan `ON DELETE CASCADE` untuk retensi.
- Job scheduler aman dijalankan berulang kali tanpa efek ganda.
- Cron berjalan tanpa trafik halaman; run, delivery, retry, kegagalan ambigu, dan pemulihan dapat ditelusuri di database.
- Rate limit order dan tindakan sensitif memakai storage bersama antar-instance, bukan `Map` proses.

## Rekomendasi MVP

Mulai dari akses posting dan grant manual setelah gateway, backup/restore, webhook, serta dukungan lulus uji staging. Pilot promosi dapat dimulai dengan satu SKU Pin Kategori; aktifkan Featured Global hanya setelah ranking dan kapasitas global tervalidasi. Perpanjangan listing mengikuti aturan masa tenggang di atas. Email/outbox dan cron telah tersedia di kode, tetapi pemulihan dan monitoring tetap wajib lulus staging. Lifecycle hanya mengarsipkan; tidak ada penghapusan otomatis.

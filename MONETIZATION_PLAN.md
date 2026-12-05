# Rencana Fitur Monetisasi EventHub

Dokumen ini merinci rencana monetisasi untuk fitur akses posting event, perpanjangan masa tampil, dan pin event. Ini adalah rancangan produk dan teknis; harga yang dicantumkan merupakan hipotesis untuk diuji, bukan hasil riset pasar yang tervalidasi.

## 1. Kondisi sistem saat ini

- Database aplikasi adalah PostgreSQL. Skema `users` dan `events` dibuat secara idempoten melalui `initSchema()` di `lib/db.ts`.
- Pengajuan event user masuk dengan status `pending_review` dan perlu ditinjau admin. Status event juga disinkronkan dengan tanggal pelaksanaan di `lib/services/event-service.ts`.
- Endpoint publikasi/pengajuan berada di `app/api/events/route.ts`; pengambilan dan pengurutan event berada di `lib/services/event-service.ts`. Beranda mengambil tiga event pertama untuk bagian “Event Terbaru” di `app/page.tsx`.
- Autentikasi membaca akun dari database melalui `lib/auth.ts` dan `app/api/auth/me/route.ts`.
- Notifikasi yang ada tersimpan di browser melalui `localStorage` (`lib/notifications.ts`). Belum ada integrasi email, payment gateway, maupun scheduler/cron pada proyek.

Implikasi: status verifikasi, aktivasi pembayaran, masa tampil, dan pin harus diputuskan serta diperiksa di server. UI hanya menampilkan status dan memulai alur; UI tidak boleh menjadi sumber kebenaran.

## 2. Aturan produk yang direkomendasikan

### A. Akses posting untuk akun terverifikasi

Pembayaran memberikan hak untuk mengajukan event baru selama masa akses aktif:

- Paket bulanan: satu bulan kalender.
- Paket tahunan: satu tahun kalender.
- Pembayaran sebelum masa aktif berakhir memperpanjang dari tanggal kedaluwarsa yang sedang berlaku agar sisa masa aktif tidak hilang.
- Akun yang belum memiliki akses aktif tidak dapat membuat pengajuan baru.
- Akses posting tidak melewati moderasi. Event tetap `pending_review` sampai disetujui admin.
- Event yang sudah terbit tetap mengikuti masa tampilnya sendiri ketika akses posting pemilik habis.

Istilah “verified” dapat disalahartikan sebagai verifikasi identitas. Jika fitur ini hanya mengaktifkan hak posting, gunakan label UI seperti **Akses posting aktif**. Simpan status database yang diminta, tetapi jangan menyatakan penyelenggara telah diverifikasi identitasnya kecuali memang ada proses verifikasi identitas terpisah.

Untuk grant manual, admin dapat memberi masa akses sementara atau tanpa kedaluwarsa. Gunakan mekanisme yang sama dengan aktivasi pembayaran, jangan membuat daftar pengecualian di kode aplikasi.

### B. Masa tampil dan perpanjangan event

Hitung masa tampil tujuh hari sejak event **selesai**, bukan sejak diajukan atau dipublikasikan. Waktu selesai ditentukan dari tanggal pelaksanaan dan `duration_days`.

Aturan operasional:

1. Simpan `listing_expires_at = waktu_event_selesai + 7 hari`. `published_at` tetap dapat dicatat untuk audit, tetapi tidak menjadi awal hitungan masa tampil.
2. Kirim pengingat pembayaran/perpanjangan sebelum masa tampil berakhir. Sertakan harga, pilihan perpanjangan, dan tautan pembayaran.
3. Setelah tujuh hari masa tampil berakhir, masukkan event ke masa arsip selama satu hari. Selama masa ini, event tidak ditampilkan kepada pengguna lain, tetapi pemosting tetap dapat melihatnya.
4. Pemosting dapat membayar perpanjangan selama masa arsip. Jika pembayaran terkonfirmasi sebelum masa arsip berakhir, batalkan penghapusan dan tampilkan kembali event selama masa perpanjangan yang dibayar. Status event tetap selesai dan pendaftaran tidak dibuka kembali.
5. Simpan `archive_expires_at = listing_expires_at + 1 hari`. Jika belum ada pembayaran terkonfirmasi ketika waktu itu tercapai, hapus event dari tabel `events`.
6. Pertahankan riwayat order dan pembayaran setelah event dihapus. Event yang dibatalkan tidak memenuhi syarat untuk perpanjangan.

Tentukan secara eksplisit apakah “1 bulan” berarti bulan kalender atau 30 hari. Rekomendasi: bulan kalender. Perpanjangan yang dibayar selama masa tampil masih aktif dihitung dari waktu kedaluwarsa saat ini; pembayaran saat masa arsip menghindari penghapusan dan memulai masa perpanjangan dari waktu pembayaran sukses.

`listing_expires_at` adalah batas akhir masa tampil awal di website, bukan tanggal pelaksanaan event. `archive_expires_at` adalah batas akhir masa arsip satu hari. Jangan mengubah `date` atau `duration_days` untuk memperpanjang listing, karena sistem saat ini memakai tanggal tersebut untuk menentukan status `completed`.

### C. Pin event

- Pin hanya tersedia untuk event yang telah disetujui dan sedang aktif.
- Pin aktif selama durasi yang dibayar, misalnya 7 atau 30 hari, dihitung mulai dari pembayaran sukses.
- Event yang pin-nya aktif didahulukan dalam pengurutan query daftar event. Setelah itu, terapkan pengurutan yang sudah ada.
- Tampilkan label **Promosi** agar penempatan berbayar transparan.
- Tetapkan jumlah slot dan kebijakan jika permintaan pin melebihi slot. Rekomendasi: posisi pin dibatasi pada bagian teratas dan slot bergantian/rotasi secara adil.
- Jangan memakai ulang `is_popular`; field tersebut sudah merepresentasikan popularitas, bukan promosi berbayar.

## 3. Kisaran harga awal untuk pilot

Harga berikut merupakan titik awal untuk menguji minat penyelenggara kampus. Uji melalui pilot dan tinjau tingkat pembelian, penggunaan, serta keluhan sebelum menetapkan harga permanen.

| Produk | Kisaran uji | Titik harga awal |
|---|---:|---:|
| Akses posting 1 bulan | Rp19.000–39.000 | Rp19.900 |
| Akses posting 1 tahun | Rp149.000–299.000 | Rp159.000 |
| Perpanjangan tampil 7 hari | Rp7.000–15.000 | Rp9.900 |
| Perpanjangan tampil 1 bulan | Rp19.000–40.000 | Rp24.900 |
| Pin 7 hari | Rp15.000–30.000 | Rp19.900 |
| Pin 30 hari | Rp40.000–80.000 | Rp49.900 |

Akses posting dan perpanjangan listing adalah dua produk berbeda, sehingga user bisa merasa dikenai biaya berulang. Tampilkan perbedaan manfaat dan tanggal kedaluwarsa dengan jelas. Pada pilot, pertimbangkan grant gratis terbatas untuk organisasi kampus pertama dan catat grant tersebut sebagai akses manual.

## 4. Rancangan data

Nama kolom berikut adalah rancangan, bukan migration yang sudah dibuat.

### Tabel `users`

- `is_verified BOOLEAN NOT NULL DEFAULT FALSE`
- `verified_until TIMESTAMPTZ NULL`
- `verification_source` dengan nilai seperti `payment` atau `manual`
- Opsional: `verified_by UUID` untuk mencatat admin pemberi grant

Akses efektif harus memeriksa `is_verified = TRUE` dan `verified_until IS NULL OR verified_until > CURRENT_TIMESTAMP`. Jangan hanya memeriksa boolean, karena tanggal kedaluwarsa dapat lewat sebelum scheduler memperbarui nilai flag. Jika grant manual perlu diaudit, simpan juga riwayat grant dalam tabel terpisah.

### Tabel `events`

- `published_at TIMESTAMPTZ`
- `listing_expires_at TIMESTAMPTZ`
- `archive_expires_at TIMESTAMPTZ`

Hitung `listing_expires_at` dari waktu event selesai ditambah tujuh hari, lalu `archive_expires_at` dari `listing_expires_at` ditambah satu hari. Buat indeks untuk pencarian event yang masa tampil atau masa arsipnya akan/sudah berakhir. Selama rentang `listing_expires_at` hingga `archive_expires_at`, sembunyikan event dari pengguna lain tetapi izinkan pemosting melihatnya.

### Tabel pembayaran dan promosi

Buat tabel order/pembayaran untuk menyimpan setidaknya:

- pemilik, tipe produk, nominal IDR, status, ID transaksi provider, waktu dibuat, dan waktu pembayaran;
- referensi ke event bila order untuk pin/perpanjangan;
- snapshot detail produk/nominal agar riwayat tetap benar walau harga katalog berubah;
- kunci idempotensi agar webhook yang dikirim ulang tidak menggandakan akses atau masa promosi.

Buat tabel promosi pin dengan `event_id`, `starts_at`, `ends_at`, dan referensi pembayaran. Aktivasi dan masa aktif promosi dihitung dari pembayaran yang sudah dikonfirmasi, bukan dari request browser.

## 5. Alur pembayaran, email, dan pekerjaan terjadwal

1. User memilih produk dan server membuat order dengan status menunggu pembayaran.
2. Server mengarahkan user ke payment gateway.
3. Endpoint webhook memverifikasi tanda tangan/provider, memastikan order yang sesuai, lalu mengubah status secara transaksional.
4. Hanya pembayaran valid berstatus sukses yang mengaktifkan akses posting, memperpanjang masa tampil, atau mengaktifkan pin.
5. Webhook diproses idempoten: pengiriman ulang tidak boleh menggandakan manfaat.
6. Scheduler server memeriksa masa tampil, mengirim email pengingat, mengarsipkan event setelah masa tampil berakhir (tersembunyi dari pengguna lain, tetap terlihat oleh pemosting), lalu menghapusnya setelah satu hari masa arsip jika pembayaran perpanjangan belum terkonfirmasi.
7. Catat pengiriman email dan hasil pemrosesan job agar kegagalan bisa di-retry tanpa mengirim email atau menghapus data berulang kali.

Jangan menjadikan request `GET /api/events` sebagai mekanisme utama untuk mengirim email, menagih, atau menghapus event. Scheduler perlu berjalan meskipun tidak ada pengunjung. Pilih layanan scheduler dan email setelah platform deployment diketahui; repository saat ini belum menunjukkan integrasi untuk keduanya.

## 6. Perubahan aplikasi yang dibutuhkan

1. **Skema:** perluas `initSchema()` atau tambahkan migration yang aman dan dapat diulang. Tentukan nilai awal bagi event lama agar tidak langsung dianggap kedaluwarsa.
2. **Autentikasi:** sertakan status akses efektif pada `/api/auth/me` dan konteks autentikasi frontend.
3. **Proteksi pengajuan:** blokir pengajuan user tanpa akses aktif pada `POST /api/events`. Status pengajuan ditentukan server sebagai `pending_review`; jangan menerima status/pin/flag berbayar dari payload user.
4. **Service event:** catat `published_at` untuk audit dan hitung `listing_expires_at` dari waktu event selesai ditambah tujuh hari; hitung `archive_expires_at` satu hari setelahnya. Terapkan visibilitas arsip khusus pemosting dan pengurutan pin di query `getAllEvents()` agar semua halaman mendapatkan hasil yang konsisten.
5. **UI:** sediakan pilihan paket dan status akses di halaman pengajuan/profil; sediakan pembelian pin/perpanjangan di pengelolaan event; tampilkan status serta masa berlaku grant di dashboard admin.
6. **Pembayaran:** tambahkan order dan webhook provider. Gunakan nominal dari konfigurasi server/database, bukan nominal yang dikirim browser.
7. **Email dan scheduler:** tambahkan provider email, template pengingat, job berkala, retry, serta pencatatan hasil.
8. **Audit:** catat grant manual, perubahan masa akses, pembayaran, pin, perpanjangan, dan penghapusan otomatis.

## 7. Tahapan rollout

1. Tetapkan arti “verified” sebagai akses untuk mengajukan event; tanpa akses aktif, user hanya dapat melihat dan mendaftar event yang tersedia. Event dapat dijadwalkan maksimal satu bulan ke depan. Waktu selesai ditentukan dari tanggal pelaksanaan dan `duration_days`; event tampil selama tujuh hari setelah selesai, lalu masuk masa arsip satu hari (tidak terlihat oleh pengguna lain, hanya pemosting yang dapat melihat). Pembayaran perpanjangan yang terkonfirmasi selama masa arsip membatalkan penghapusan; jika belum dibayar setelah satu hari, event dihapus. Order pembayaran kedaluwarsa setelah satu jam. Tetapkan juga batas tiga pin per kategori dan tiga slot Featured global yang tampil lebih dahulu di beranda dan filter “Semua kategori” di Jelajahi Event.
2. Buat migration/skema serta dukungan grant manual admin.
3. Terapkan pemeriksaan akses server-side dan uji seluruh jalur pengajuan.
4. Integrasikan pembayaran akses posting dan webhook; mulai dengan sandbox.
5. Implementasikan masa tampil, email, dan scheduler. Uji dahulu pada lingkungan staging dengan masa kedaluwarsa pendek.
6. Implementasikan pin dan pengurutan publik.
7. Pilot dengan kelompok penyelenggara terbatas, ukur konversi dan kegagalan pembayaran/email, lalu tinjau harga.

## 8. Kriteria penerimaan dan pengujian

- User tanpa akses aktif mendapat penolakan saat mengajukan event; mengganti payload browser tidak dapat melewati pemeriksaan.
- User dengan akses aktif dapat mengajukan event, tetapi event tetap menunggu review admin.
- Pembayaran bulanan/tahunan memberi tanggal kedaluwarsa yang benar; pembelian sebelum kedaluwarsa menambahkan masa dari tanggal kedaluwarsa sebelumnya.
- Pembayaran gagal, webhook tidak valid, dan webhook duplikat tidak memberikan manfaat atau menggandakan masa akses.
- Hitung tujuh hari sejak event selesai berdasarkan tanggal pelaksanaan dan `duration_days`, bukan sejak publikasi.
- Email pengingat dikirim pada waktu yang ditetapkan, dan kegagalan email dapat di-retry.
- Selama satu hari masa arsip, event tersembunyi dari pengguna lain dan tetap dapat dilihat pemosting; pembayaran perpanjangan yang terkonfirmasi membatalkan penghapusan.
- Hapus event jika pembayaran perpanjangan belum terkonfirmasi pada akhir masa arsip; event yang dibatalkan tidak memenuhi syarat perpanjangan.
- Pin hanya aktif setelah pembayaran sukses, berakhir tepat waktu, dan tampil di atas event non-pin pada seluruh daftar yang relevan.
- Penghapusan event tidak menghapus riwayat order/pembayaran.
- Job scheduler aman dijalankan berulang kali tanpa efek ganda.

## Rekomendasi MVP

Mulai dari akses posting, grant manual, dan satu produk pin. Tambahkan perpanjangan listing setelah payment gateway, email, scheduler, dan pencatatan audit dapat diandalkan. Penghapusan otomatis memiliki risiko kehilangan data; uji di staging, pastikan masa arsip dan pencatatan pembayaran berfungsi, serta tangani relasi pendaftaran sebelum mengaktifkannya di produksi.

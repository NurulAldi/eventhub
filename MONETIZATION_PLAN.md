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

Hitung tujuh hari dari waktu event **disetujui/dipublikasikan**, bukan dari waktu pengajuan. Dengan begitu, waktu tunggu moderasi tidak mengurangi masa tampil yang dibeli.

Aturan operasional:

1. Saat event dipublikasikan, simpan `published_at` dan `listing_expires_at = published_at + 7 hari`.
2. Kirim email pengingat sebelum masa tampil berakhir, misalnya dua hari sebelumnya dan saat tagihan jatuh tempo. Sertakan harga, pilihan perpanjangan 7 hari atau 1 bulan, dan tautan pembayaran.
3. Jika masa tampil berakhir tanpa pembayaran, sembunyikan event dari daftar publik.
4. Berikan masa tenggang yang eksplisit, disarankan 24 jam. Jika belum dibayar setelah masa tenggang, hapus event dari tabel `events`.
5. Pertahankan catatan pesanan/pembayaran setelah event dihapus. Event berstatus `completed` atau `cancelled` tidak perlu ditagih untuk perpanjangan.

Tentukan secara eksplisit apakah “1 bulan” berarti bulan kalender atau 30 hari. Rekomendasi: bulan kalender. Perpanjangan saat masa tampil masih aktif dihitung dari tanggal kedaluwarsa saat ini; perpanjangan setelah kedaluwarsa dihitung dari waktu pembayaran sukses.

`listing_expires_at` adalah masa tampil di website, bukan tanggal pelaksanaan event. Jangan mengubah `date` atau `duration_days` untuk memperpanjang listing, karena sistem saat ini memakai tanggal tersebut untuk menentukan status `completed`.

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

Isi kedua kolom saat event berubah menjadi status terbit/aktif. Buat indeks untuk pencarian event yang masa tampilnya akan atau sudah habis.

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
6. Scheduler server memeriksa masa tampil, mengirim email pengingat, menyembunyikan event kedaluwarsa, dan menghapus event setelah masa tenggang.
7. Catat pengiriman email dan hasil pemrosesan job agar kegagalan bisa di-retry tanpa mengirim email atau menghapus data berulang kali.

Jangan menjadikan request `GET /api/events` sebagai mekanisme utama untuk mengirim email, menagih, atau menghapus event. Scheduler perlu berjalan meskipun tidak ada pengunjung. Pilih layanan scheduler dan email setelah platform deployment diketahui; repository saat ini belum menunjukkan integrasi untuk keduanya.

## 6. Perubahan aplikasi yang dibutuhkan

1. **Skema:** perluas `initSchema()` atau tambahkan migration yang aman dan dapat diulang. Tentukan nilai awal bagi event lama agar tidak langsung dianggap kedaluwarsa.
2. **Autentikasi:** sertakan status akses efektif pada `/api/auth/me` dan konteks autentikasi frontend.
3. **Proteksi pengajuan:** blokir pengajuan user tanpa akses aktif pada `POST /api/events`. Status pengajuan ditentukan server sebagai `pending_review`; jangan menerima status/pin/flag berbayar dari payload user.
4. **Service event:** terapkan `published_at` dan `listing_expires_at` ketika admin menerbitkan event. Terapkan pengurutan pin di query `getAllEvents()` agar semua halaman mendapatkan hasil yang konsisten.
5. **UI:** sediakan pilihan paket dan status akses di halaman pengajuan/profil; sediakan pembelian pin/perpanjangan di pengelolaan event; tampilkan status serta masa berlaku grant di dashboard admin.
6. **Pembayaran:** tambahkan order dan webhook provider. Gunakan nominal dari konfigurasi server/database, bukan nominal yang dikirim browser.
7. **Email dan scheduler:** tambahkan provider email, template pengingat, job berkala, retry, serta pencatatan hasil.
8. **Audit:** catat grant manual, perubahan masa akses, pembayaran, pin, perpanjangan, dan penghapusan otomatis.

## 7. Tahapan rollout

1. Tetapkan arti “verified” (verified artinya user dapat melakukan posting event, jika tidak verified maka user tidak dapat melakukannya, hanya bisa melihat event dan mendaftar event yang ada saja), durasi kalender (secara default event akan dihapus ketika melewati 7 hari setelah selesai jika tidak diperpanjang, dan user hanya bisa memosting event dalam rentang waktu 1 bulan ke depan), masa tenggang (untuk masa tenggang event yang telah selesai yang telah lewat 7 hari adalah 1 hari dan selama itu event tidak muncul atau ditangguhkan. Untuk akun non-verified tidak ada masa tenggang pembayaran, sedangkan untuk masa tenggang pembayaran. Untuk masa tenggang pembayaran adalah 1 jam ketika ingin melakukan pembayaran), kebijakan event selesai (event selesai ketika waktu pelaksaan event sudah lewat), dan batas slot pin (3 pin untuk tiap kategori dan 3 slot untuk "Feature event" yang ditampilkan paling pertama di halaman beranda dan berlaku di "Semua kategori" pada halaman Jelajahi Event).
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
- Hitung tujuh hari dimulai saat publikasi; event yang menunggu review tidak kehilangan masa tampil.
- Email pengingat dikirim pada waktu yang ditetapkan, dan kegagalan email dapat di-retry.
- Event yang kedaluwarsa disembunyikan, lalu dihapus setelah masa tenggang hanya jika tidak diperpanjang.
- Event `completed`/`cancelled` tidak mendapat tagihan perpanjangan.
- Pin hanya aktif setelah pembayaran sukses, berakhir tepat waktu, dan tampil di atas event non-pin pada seluruh daftar yang relevan.
- Penghapusan event tidak menghapus riwayat order/pembayaran.
- Job scheduler aman dijalankan berulang kali tanpa efek ganda.

## Rekomendasi MVP

Mulai dari akses posting, grant manual, dan satu produk pin. Tambahkan perpanjangan listing setelah payment gateway, email, scheduler, dan pencatatan audit dapat diandalkan. Fitur penghapusan otomatis memiliki risiko kehilangan data paling tinggi, jadi uji di staging dan pastikan masa tenggang serta pencatatan pembayaran sudah berfungsi sebelum mengaktifkannya di produksi.

# Rancangan Implementasi Monetisasi EventHub

Dokumen ini menyusun implementasi fitur monetisasi secara berurutan berdasarkan kondisi aplikasi saat ini. Fokusnya adalah akses posting berbayar, perpanjangan masa tampil event, serta pin dan Featured Event. Harga pada dokumen monetisasi utama tetap dianggap sebagai hipotesis sampai diuji melalui pilot.

## Prinsip implementasi

- Server dan database adalah sumber kebenaran untuk akses, pembayaran, masa tampil, dan promosi. UI hanya menampilkan status dan memulai alur.
- Akses posting berbayar tidak melewati moderasi. Event yang diajukan pengguna tetap berstatus `pending_review`.
- Verifikasi email dan akses posting adalah dua hal berbeda. Jangan menggunakan atau mengganti `email_verified` untuk merepresentasikan hak posting berbayar.
- Pemrosesan pembayaran dan pekerjaan terjadwal harus idempoten, dapat diaudit, dan aman dijalankan ulang.
- Hindari hard delete event sebagai langkah pertama. Pertahankan riwayat pendaftaran dan pembayaran.

## Aturan produk yang perlu dikunci

1. **Akses posting**
   - Pengguna tanpa akses posting aktif tidak dapat mengajukan event baru.
   - Event hanya boleh dijadwalkan hingga satu bulan ke depan. Rekomendasi: hitung sebagai satu bulan kalender dan gunakan zona waktu `Asia/Jakarta` secara konsisten.
   - Akses yang kedaluwarsa langsung menghentikan hak untuk mengajukan event; tidak ada masa tenggang akses.
   - Grant admin harus melewati mekanisme dan pencatatan audit yang sama seperti aktivasi akses lain.

2. **Pembayaran**
   - Order pembayaran memiliki batas waktu satu jam. Setelah itu order kedaluwarsa dan tidak memberikan manfaat.
   - Nominal dan jenis produk ditentukan server, bukan nilai yang dikirim browser.
   - Pembayaran sebelum akses berakhir memperpanjang dari tanggal kedaluwarsa yang berlaku agar sisa akses tidak hilang.

3. **Masa tampil event**
   - Event selesai berdasarkan tanggal pelaksanaan dan `duration_days`.
   - Event tetap dapat tampil selama tujuh hari setelah selesai.
   - Setelah periode itu, event memasuki masa tenggang satu hari dalam keadaan tersembunyi atau ditangguhkan.
   - Jika tidak diperpanjang setelah masa tenggang, event diarsipkan.
   - Rekomendasi: perpanjangan listing tetap dapat dibayar selama masa tenggang, tetapi tidak mengubah status event selesai atau membuka kembali pendaftaran.

4. **Pin dan Featured**
   - Maksimal tiga pin per kategori dan tiga Featured Event global.
   - Featured adalah slot global yang ditampilkan lebih dahulu di beranda dan pada hasil Jelajahi Event untuk “Semua kategori”.
   - Pin kategori dan slot Featured sebaiknya menjadi penempatan yang dibedakan secara eksplisit, termasuk dalam katalog produk dan aturan kuotanya.
   - Promosi hanya aktif setelah pembayaran sukses dan harus ditandai secara transparan.

### Perbedaan dari rancangan sebelumnya

Aturan masa tampil di sini mengikuti spesifikasi terbaru: periode tujuh hari dihitung setelah event selesai, bukan sejak event dipublikasikan. Aturan ini perlu menyelaraskan bagian terkait pada `MONETIZATION_PLAN.md`.

README proyek mencantumkan konfigurasi Resend untuk email verifikasi. Dengan demikian, kebutuhan email monetisasi adalah template, pengingat, retry, dan pencatatan hasil pengiriman; scheduler masih perlu dipilih sesuai platform deployment.

## Tahapan implementasi

### 1. Kunci aturan produk dan batas waktu

- Konfirmasi aturan akses (hanya akun dengan akses posting aktif yang boleh mengajukan event. Kalau aksesnya habis, tidak ada masa tenggang untuk mengajukan event baru. Ini berbeda dari batas waktu order pembayaran, yang berlaku 1 jam.), rentang satu bulan (contohnya, kalau hari ini 5 mei maka user yang punya akses posting mulai hari ini hanya boleh mengajukan event sampai sekitar 5 juni), masa tampil (event tetap tampil selama 7 hari setelah event selesai), masa tenggang (setelah melewati batas waktu 7 hari, event akan disembunyikan dari user lain dan hanya bisa dilihat oleh user pemosting selama 1 hari untuk menunggu user pemosting membayar, jika tidak juga diperpanjang dalam waktu 1 hari tersebut, maka hapus eventnya), dan kelayakan perpanjangan selama masa tenggang (boleh, tetapi pembayaran tidak mengubah event yang sudah selesai menjadi aktif lagi atau membuka kembali pendaftaran, dan event muncul lagi di daftar).
- Definisikan batas waktu dengan timestamp yang tegas dan zona waktu yang konsisten, khususnya untuk tanggal event yang saat ini disimpan dalam bentuk string (untuk zona waktu ada 3, yaitu WIB (Waktu indonesia barat), WITA (Waktu indonesia Tengah), WIT (Waktu indonesia Timur)).
- Tentukan perlakuan akun dan event lama saat fitur diluncurkan agar akun yang sudah ada tidak kehilangan akses secara tak terduga (hapus semua event lama secara menyeluruh, untuk akun lama anggap semua akun masih belum diverifikasi emailnya, hapus juga, jika mereka memiliki event maka hapus saja (kecuali admin tentunya, karena itu akun khusus untuk mengelola website) dan akun yang sudah verifikasi email, tetapkan sebagai akun yang belum verified untuk posting event).
- Pilih payment gateway, platform deployment (Website sudah di-deploy di Vercel), dan scheduler sebelum merancang integrasi eksternal.

**Hasil yang diharapkan:** aturan produk yang tidak ambigu dan keputusan operasional untuk migration, pembayaran, email, serta job terjadwal.

### 2. Bangun fondasi data dan audit

- Tambahkan migration berversi untuk akses posting/grant admin, order pembayaran, promosi pin, dan masa hidup event.
- Skema saat ini diinisialisasi secara idempoten melalui `initSchema()` di `lib/db.ts`. Migration eksplisit akan memudahkan rollout dan rollback.
- Simpan snapshot produk dan nominal pada order agar riwayat tidak berubah ketika katalog harga diperbarui.
- Catat pemilik, status order, identitas transaksi provider, waktu pembayaran, referensi event bila ada, dan kunci idempotensi.
- Catat pemberi dan sumber grant admin serta perubahan masa akses.
- Rancang referensi tabel agar pengarsipan event tidak menghapus riwayat pembayaran atau pendaftaran.

**Hasil yang diharapkan:** data monetisasi memiliki jejak audit dan tetap konsisten walaupun harga katalog berubah.

### 3. Tegakkan akses posting di server

- Tambahkan pemeriksaan akses aktif pada `POST /api/events`.
- Tambahkan validasi rentang tanggal event maksimal satu bulan ke depan pada server.
- Pertahankan status pengajuan sebagai `pending_review`; status dan flag promosi tidak boleh dikendalikan payload pengguna.
- Sertakan status akses efektif dan tanggal kedaluwarsa pada `/api/auth/me` serta konteks autentikasi frontend untuk kebutuhan tampilan.
- Tambahkan alur grant/revoke admin dengan pencatatan audit.

**Hasil yang diharapkan:** pengguna tanpa hak aktif ditolak di server, dan perubahan payload browser tidak dapat melewati pemeriksaan.

### 4. Integrasikan pembayaran akses posting

- Buat order server-side dengan produk, nominal dari konfigurasi server/database, status menunggu pembayaran, dan waktu kedaluwarsa satu jam.
- Arahkan pengguna ke gateway dan verifikasi callback melalui webhook provider.
- Proses pembayaran sukses secara transaksional; hanya pembayaran valid yang boleh mengaktifkan atau memperpanjang akses.
- Buat pemrosesan webhook idempoten agar callback berulang tidak menggandakan manfaat.
- Mulai dari sandbox dan uji pembayaran sukses, gagal, callback duplikat, callback tidak valid, serta pembelian sebelum akses berakhir.

**Hasil yang diharapkan:** akses hanya aktif setelah pembayaran terkonfirmasi dan order kedaluwarsa tidak memberi manfaat.

### 5. Terapkan lifecycle event dan perpanjangan

- Selaraskan penentuan event selesai dengan `date` dan `duration_days` yang digunakan layanan event saat ini.
- Terapkan tujuh hari setelah event selesai, masa tenggang tersembunyi satu hari, dan pengarsipan setelah tenggang berakhir.
- Terapkan perpanjangan listing tanpa mengubah tanggal pelaksanaan atau membuka kembali pendaftaran event yang sudah selesai.
- Perbarui query publik agar event yang ditangguhkan atau diarsipkan tidak muncul pada halaman mana pun.
- Jangan melakukan hard delete langsung: tabel pendaftaran event menggunakan foreign key `ON DELETE CASCADE`, sehingga penghapusan baris event dapat menghapus data tiket.
- Gunakan arsip atau soft delete sebagai langkah awal, dan pertahankan catatan order/pembayaran serta riwayat pendaftaran.

**Hasil yang diharapkan:** event mengikuti kebijakan masa tampil secara konsisten tanpa kehilangan data transaksi maupun tiket.

### 6. Tambahkan email dan scheduler

- Jadwalkan pengingat pembayaran/perpanjangan, perubahan visibilitas, dan pengarsipan secara independen dari request pengguna.
- Gunakan integrasi email yang tersedia untuk mengirim template monetisasi; catat status dan hasil pengiriman.
- Buat pencatatan eksekusi job, retry untuk kegagalan yang dapat dipulihkan, dan perlindungan dari efek ganda.
- Uji di staging dengan durasi pendek sebelum mengaktifkan pengarsipan otomatis di produksi.

**Hasil yang diharapkan:** pengingat dan lifecycle event tetap berjalan meskipun tidak ada pengunjung, serta kegagalan bisa ditelusuri dan dicoba ulang.

### 7. Implementasikan pin dan Featured

- Izinkan promosi hanya untuk event yang telah disetujui dan memenuhi syarat produk.
- Aktifkan promosi hanya setelah pembayaran sukses; mulai dan akhir masa promosi dihitung dari konfirmasi pembayaran.
- Terapkan kuota tiga pin per kategori dan tiga slot Featured global secara transaksional untuk mencegah overselling.
- Atur urutan di service/query agar konsisten di beranda dan Jelajahi Event, termasuk saat filter kategori “Semua”.
- Tampilkan label promosi yang transparan.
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
- Event yang diajukan tidak dapat dijadwalkan lebih dari satu bulan ke depan.
- Batas waktu pembayaran satu jam ditegakkan dan order kedaluwarsa tidak memberi hak.
- Webhook yang gagal, tidak valid, atau dikirim ulang tidak mengaktifkan manfaat atau menggandakan masa akses.
- Periode tujuh hari dimulai setelah event selesai, diikuti satu hari masa tenggang tersembunyi.
- Event yang diarsipkan tidak menghapus riwayat pembayaran dan pendaftaran tiket.
- Pin dan Featured hanya aktif setelah pembayaran sukses serta tidak pernah melampaui kuota.
- Job scheduler aman dijalankan berkali-kali dan hasilnya dapat diaudit.


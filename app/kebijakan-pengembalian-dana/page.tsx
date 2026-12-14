import type { Metadata } from "next";
import Link from "next/link";
import InfoPageShell from "@/components/InfoPageShell";

export const metadata: Metadata = {
  title: "Kebijakan Pengembalian Dana",
  description:
    "Kebijakan Pengembalian Dana (Refund Policy) resmi EventHub Kampus untuk layanan hak posting, perpanjangan masa tayang, dan fitur prioritas.",
};

const NON_REFUNDABLE_CASES = [
  "Paket hak posting (bulanan/tahunan), perpanjangan masa tayang, atau fitur prioritas telah berstatus aktif pada akun atau event Anda.",
  "Penyelenggara membatalkan atau menunda acara secara sepihak setelah layanan publikasi atau promosi diaktifkan.",
  "Kesalahan pengisian data event oleh penyelenggara, perubahan keputusan, atau kurangnya jumlah pendaftar pada acara yang dipromosikan.",
  "Postingan event dihapus atau ditolak karena melanggar aturan moderasi konten (unsur SARA, penipuan, judi, atau pelanggaran hukum lainnya) sebagaimana diatur dalam Syarat & Ketentuan.",
];

export default function KebijakanPengembalianDanaPage() {
  return (
    <InfoPageShell
      activeSlug="kebijakan-pengembalian-dana"
      badge="Kebijakan Transaksi"
      title="Kebijakan Pengembalian Dana (Refund Policy)"
      subtitle="Ketentuan resmi terkait sifat final pembayaran layanan digital dan prosedur penanganan kendala transaksi di EventHub Kampus."
      lastUpdated="14 Desember 2026"
    >
      <div className="space-y-8 text-sm sm:text-base text-gray-700 leading-relaxed">
        {/* Highlight Banner */}
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950 space-y-2">
          <p className="text-sm font-bold">
            Ketentuan Utama: Layanan Bersifat Non-Refundable Setelah Diaktifkan
          </p>
          <p className="text-xs sm:text-sm leading-relaxed text-amber-900">
            Seluruh pembayaran untuk layanan digital pada platform EventHub Kampus—meliputi{" "}
            <strong>layanan hak posting (paket akses posting), perpanjangan masa tayang event,
            maupun fitur prioritas/promosi</strong>—bersifat <strong>final dan tidak dapat
            dikembalikan (non-refundable)</strong> setelah paket atau fitur tersebut diaktifkan
            oleh sistem.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-gray-900">1. Sifat Produk &amp; Layanan Digital</h2>
          <p>
            Layanan berbayar di EventHub Kampus merupakan produk digital berbasis hak akses dan
            alokasi visibilitas waktu tayang yang langsung diproses dan diaktifkan secara otomatis
            oleh sistem begitu konfirmasi pembayaran diterima dari payment gateway. Oleh karena itu,
            dana yang telah dibayarkan tidak dapat dibatalkan, ditarik kembali, atau dialihkan ke
            akun lain setelah aktivasi berhasil.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-gray-900">
            2. Kondisi yang Tidak Memenuhi Syarat Pengembalian Dana
          </h2>
          <p>Pengajuan refund tidak dapat diproses dalam kondisi berikut:</p>
          <ul className="list-disc pl-5 space-y-1.5">
            {NON_REFUNDABLE_CASES.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-gray-900">
            3. Pengecualian Teknis &amp; Kendala Sistem Pembayaran
          </h2>
          <p>
            Peninjauan pengembalian dana hanya dapat dipertimbangkan apabila terjadi gangguan teknis
            yang terverifikasi secara objektif pada sistem pembayaran, antara lain:
          </p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              <strong>Pembayaran Terlambat (Paid Late):</strong> Dana terdebet melewati batas waktu
              kedaluwarsa tagihan (<em>order expired</em>) sehingga sistem tidak mengaktifkan paket.
            </li>
            <li>
              <strong>Transaksi Ganda (Double Debit):</strong> Terjadi pendebetan lebih dari satu
              kali untuk nomor pesanan (Order ID) yang sama akibat gangguan jaringan atau payment
              gateway.
            </li>
            <li>
              <strong>Kegagalan Aktivasi Sistem:</strong> Pembayaran berstatus berhasil namun sistem
              gagal mengaktifkan layanan dan masalah tidak dapat diselesaikan oleh tim teknis.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-gray-900">4. Prosedur Pelaporan Kendala Transaksi</h2>
          <p>
            Apabila Anda mengalami salah satu kendala teknis pada poin 3, silakan hubungi pengelola
            maksimal <strong>3 × 24 jam</strong> setelah transaksi melalui{" "}
            <Link href="/kontak" className="text-blue-700 font-semibold underline hover:text-blue-800">
              halaman Kontak Kami
            </Link>{" "}
            dengan menyertakan Order ID, alamat email akun terdaftar, waktu transaksi, dan bukti
            pembayaran yang sah. Proses verifikasi dan penyelesaian mengikuti ketentuan mitra payment
            gateway serta bank penerbit terkait.
          </p>
        </section>
      </div>
    </InfoPageShell>
  );
}

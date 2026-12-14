import type { Metadata } from "next";
import Link from "next/link";
import InfoPageShell from "@/components/InfoPageShell";

export const metadata: Metadata = {
  title: "Kontak Kami",
  description:
    "Hubungi pengelola resmi EventHub Kampus melalui email admin@eventhubkampus.id, WhatsApp +6282285049509, atau informasi domisili pengelola.",
};

const SUPPORT_TOPICS = [
  {
    title: "Bantuan Transaksi & Pembayaran",
    detail:
      "Sertakan Order ID, alamat email akun terdaftar, dan bukti pembayaran apabila paket belum aktif atau terjadi kendala transaksi.",
  },
  {
    title: "Laporan Konten & Moderasi Event",
    detail:
      "Laporkan event yang terindikasi mengandung penipuan, SARA, perjudian, atau pelanggaran hukum agar segera ditinjau tim moderasi.",
  },
  {
    title: "Kerja Sama Kampus & Organisasi",
    detail:
      "Informasi kemitraan media partner, publikasi kegiatan UKM/BEM, maupun pertanyaan seputar paket langganan penyelenggara.",
  },
];

export default function KontakPage() {
  return (
    <InfoPageShell
      activeSlug="kontak"
      badge="Layanan Pengguna"
      title="Kontak Kami"
      subtitle="Saluran komunikasi resmi pengelola EventHub Kampus untuk dukungan pengguna, verifikasi transaksi, dan pelaporan konten."
      lastUpdated="14 Desember 2026"
    >
      <div className="space-y-8 text-sm sm:text-base text-gray-700 leading-relaxed">
        {/* Primary Contact Cards */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Email Card */}
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
                  />
                </svg>
              </div>
              <h2 className="text-base font-bold text-gray-900">Email Resmi Pengelola</h2>
              <p className="text-xs sm:text-sm text-gray-600">
                Untuk korespondensi resmi, kendala pembayaran, dan pengajuan verifikasi.
              </p>
              <p className="text-sm font-semibold text-blue-700 break-all">
                admin@eventhubkampus.id
              </p>
            </div>
            <a
              href="mailto:admin@eventhubkampus.id"
              className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg bg-white border border-gray-300 text-gray-800 text-xs font-semibold hover:border-blue-600 hover:text-blue-700 transition-colors"
            >
              Kirim Email Sekarang
            </a>
          </div>

          {/* WhatsApp Card */}
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M8 10h.01M12 10h.01M16 10h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
                  />
                </svg>
              </div>
              <h2 className="text-base font-bold text-gray-900">WhatsApp Resmi (Aktif)</h2>
              <p className="text-xs sm:text-sm text-gray-600">
                Layanan respons cepat untuk pertanyaan penyelenggara, aktivasi paket, dan laporan darurat.
              </p>
              <p className="text-sm font-semibold text-emerald-700">
                +6282285049509
              </p>
            </div>
            <a
              href="https://wa.me/6282285049509"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors"
            >
              Hubungi via WhatsApp
            </a>
          </div>
        </section>

        {/* Domicile & Operating Hours */}
        <section className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-gray-100 text-gray-700 flex items-center justify-center shrink-0 mt-0.5">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
                />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"
                />
              </svg>
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-gray-900">Alamat Domisili Pengelola</h2>
              <p className="text-sm text-gray-700 font-medium">
                Pengelola EventHub Kampus — Kota Padang, Sumatera Barat, Indonesia
              </p>
              <p className="text-xs sm:text-sm text-gray-500">
                Jam operasional layanan dukungan: Senin – Jumat, pukul 09.00 – 17.00 WIB (di luar
                jam kerja tetap dapat mengirimkan pesan melalui WhatsApp atau email).
              </p>
            </div>
          </div>
        </section>

        {/* Support Topics */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-gray-900">Panduan Menghubungi Kami</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {SUPPORT_TOPICS.map((topic) => (
              <div
                key={topic.title}
                className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-1.5"
              >
                <h3 className="text-sm font-bold text-gray-900">{topic.title}</h3>
                <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">{topic.detail}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="pt-4 border-t border-gray-200 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-gray-600">
          <span>Pastikan Anda juga meninjau dokumen kebijakan layanan sebelum bertransaksi.</span>
          <div className="flex items-center gap-4">
            <Link href="/syarat-ketentuan" className="text-blue-700 font-semibold hover:underline">
              Syarat &amp; Ketentuan
            </Link>
            <Link
              href="/kebijakan-pengembalian-dana"
              className="text-blue-700 font-semibold hover:underline"
            >
              Kebijakan Refund
            </Link>
          </div>
        </section>
      </div>
    </InfoPageShell>
  );
}

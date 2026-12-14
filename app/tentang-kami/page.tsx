import type { Metadata } from "next";
import Link from "next/link";
import InfoPageShell from "@/components/InfoPageShell";

export const metadata: Metadata = {
  title: "Tentang Kami",
  description:
    "EventHub Kampus adalah platform agregator informasi dan promosi kegiatan mahasiswa serta perguruan tinggi di seluruh Indonesia.",
};

const HIGHLIGHTS = [
  {
    title: "Agregator Nasional",
    description:
      "Menghimpun informasi lomba, seminar, webinar, beasiswa, workshop, dan kegiatan organisasi mahasiswa dari berbagai perguruan tinggi di Indonesia.",
  },
  {
    title: "Promosi Terstruktur",
    description:
      "Membantu panitia dan organisasi kampus menjangkau peserta lebih luas melalui layanan hak posting, perpanjangan masa tayang, serta fitur promosi prioritas.",
  },
  {
    title: "Kurasi & Moderasi Aktif",
    description:
      "Setiap pengajuan event melewati peninjauan konten untuk menjaga kualitas informasi serta mencegah konten penipuan, SARA, atau pelanggaran hukum.",
  },
];

const SERVICES = [
  {
    name: "Direktori & Kalender Event",
    detail:
      "Pencarian terpusat berdasarkan kategori, format pelaksanaan, jadwal kalender, dan lokasi kegiatan mahasiswa.",
  },
  {
    name: "Akses Posting Penyelenggara",
    detail:
      "Paket langganan hak posting (bulanan dan tahunan) bagi UKM, BEM, himpunan mahasiswa, dan penyelenggara kegiatan kampus.",
  },
  {
    name: "Perpanjangan & Fitur Prioritas",
    detail:
      "Layanan tambahan untuk memperpanjang durasi penayangan event serta meningkatkan visibilitas pada daftar unggulan.",
  },
];

export default function TentangKamiPage() {
  return (
    <InfoPageShell
      activeSlug="tentang-kami"
      badge="Profil Platform"
      title="Tentang Kami"
      subtitle="Mengenal EventHub Kampus sebagai ruang temu digital bagi mahasiswa dan penyelenggara kegiatan perguruan tinggi di seluruh Indonesia."
      lastUpdated="14 Desember 2026"
    >
      <div className="space-y-8 text-sm sm:text-base text-gray-700 leading-relaxed">
        <section className="space-y-3">
          <h2 className="text-lg sm:text-xl font-bold text-gray-900">
            Platform Agregator Informasi &amp; Promosi Kegiatan Mahasiswa Indonesia
          </h2>
          <p>
            <strong>EventHub Kampus</strong> adalah platform agregator informasi dan promosi kegiatan
            mahasiswa serta perguruan tinggi di seluruh Indonesia. Kami hadir untuk menjembatani
            kesenjangan informasi antara penyelenggara kegiatan kampus—seperti BEM, himpunan mahasiswa,
            unit kegiatan mahasiswa (UKM), komunitas akademik, maupun mitra penyelenggara—dengan
            mahasiswa yang mencari peluang pengembangan diri.
          </p>
          <p>
            Melalui satu portal terpadu, mahasiswa dapat menemukan berbagai kegiatan mulai dari{" "}
            <strong>lomba &amp; kompetisi, seminar &amp; webinar, workshop, beasiswa, kegiatan organisasi, hingga technopreneurship</strong>{" "}
            secara cepat, terstruktur, dan mudah dijadwalkan melalui kalender event.
          </p>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {HIGHLIGHTS.map((item) => (
            <div
              key={item.title}
              className="rounded-xl border border-gray-200 bg-gray-50 p-4 flex flex-col gap-2"
            >
              <h3 className="text-sm font-bold text-gray-900">{item.title}</h3>
              <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
                {item.description}
              </p>
            </div>
          ))}
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-gray-900">Ruang Lingkup Layanan</h2>
          <p>
            EventHub Kampus beroperasi sebagai penyedia infrastruktur publikasi dan promosi digital.
            Seluruh pelaksanaan acara, materi, maupun pendaftaran peserta yang ditautkan ke situs
            eksternal tetap menjadi tanggung jawab masing-masing penyelenggara event yang bersangkutan.
          </p>
          <div className="divide-y divide-gray-200 rounded-xl border border-gray-200 overflow-hidden">
            {SERVICES.map((service) => (
              <div key={service.name} className="p-4 bg-white">
                <h3 className="text-sm font-semibold text-gray-900">{service.name}</h3>
                <p className="text-xs sm:text-sm text-gray-600 mt-1">{service.detail}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl bg-blue-50 border border-blue-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-blue-950">
              Punya pertanyaan atau ingin bekerja sama?
            </h2>
            <p className="text-xs sm:text-sm text-blue-800 mt-1">
              Baca ketentuan layanan kami atau hubungi tim pengelola EventHub Kampus secara langsung.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <Link
              href="/syarat-ketentuan"
              className="px-4 py-2 rounded-lg bg-white border border-blue-200 text-blue-700 text-xs font-semibold hover:bg-blue-100 transition-colors"
            >
              Syarat &amp; Ketentuan
            </Link>
            <Link
              href="/kontak"
              className="px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 transition-colors"
            >
              Kontak Kami
            </Link>
          </div>
        </section>
      </div>
    </InfoPageShell>
  );
}

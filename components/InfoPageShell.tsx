import Link from "next/link";
import type { ReactNode } from "react";

export type InfoPageSlug =
  | "tentang-kami"
  | "syarat-ketentuan"
  | "kebijakan-pengembalian-dana"
  | "kontak";

interface InfoNavItem {
  slug: InfoPageSlug;
  href: string;
  label: string;
  shortDesc: string;
}

const INFO_NAV_ITEMS: InfoNavItem[] = [
  {
    slug: "tentang-kami",
    href: "/tentang-kami",
    label: "Tentang Kami",
    shortDesc: "Profil & misi EventHub Kampus",
  },
  {
    slug: "syarat-ketentuan",
    href: "/syarat-ketentuan",
    label: "Syarat & Ketentuan",
    shortDesc: "Aturan layanan & moderasi konten",
  },
  {
    slug: "kebijakan-pengembalian-dana",
    href: "/kebijakan-pengembalian-dana",
    label: "Kebijakan Pengembalian Dana",
    shortDesc: "Ketentuan refund layanan berbayar",
  },
  {
    slug: "kontak",
    href: "/kontak",
    label: "Kontak Kami",
    shortDesc: "Email, WhatsApp & domisili pengelola",
  },
];

interface InfoPageShellProps {
  activeSlug: InfoPageSlug;
  badge: string;
  title: string;
  subtitle: string;
  lastUpdated?: string;
  children: ReactNode;
}

export default function InfoPageShell({
  activeSlug,
  badge,
  title,
  subtitle,
  lastUpdated,
  children,
}: InfoPageShellProps) {
  return (
    <div className="bg-gray-50 flex-1">
      {/* Header Banner */}
      <section className="bg-white border-b border-gray-200">
        <div className="max-w-6xl mx-auto px-6 lg:px-8 py-10 sm:py-12">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs text-gray-500 mb-4">
            <Link href="/" className="hover:text-blue-700 transition-colors">
              Beranda
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-gray-800 font-medium">{title}</span>
          </nav>

          <div className="flex flex-col gap-3 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                {badge}
              </span>
              {lastUpdated && (
                <span className="text-xs text-gray-500">
                  Terakhir diperbarui: {lastUpdated}
                </span>
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 tracking-tight">
              {title}
            </h1>
            <p className="text-sm sm:text-base text-gray-600 leading-relaxed">
              {subtitle}
            </p>
          </div>
        </div>
      </section>

      {/* Main Content + Sidebar Navigation */}
      <section className="max-w-6xl mx-auto px-6 lg:px-8 py-8 sm:py-10">
        <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-8 items-start">
          {/* Sidebar */}
          <aside className="lg:sticky lg:top-24 flex flex-col gap-4">
            <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
              <p className="text-xs font-bold uppercase tracking-wider text-gray-400 px-3 mb-2">
                Informasi &amp; Legal
              </p>
              <nav aria-label="Navigasi informasi platform" className="flex flex-col gap-1">
                {INFO_NAV_ITEMS.map((item) => {
                  const isActive = item.slug === activeSlug;
                  return (
                    <Link
                      key={item.slug}
                      href={item.href}
                      className={`px-3 py-2.5 rounded-xl transition-all border ${
                        isActive
                          ? "bg-blue-50 border-blue-200 text-blue-800"
                          : "border-transparent text-gray-700 hover:bg-gray-50 hover:text-blue-700"
                      }`}
                    >
                      <span className={`block text-sm ${isActive ? "font-semibold" : "font-medium"}`}>
                        {item.label}
                      </span>
                      <span className="block text-xs text-gray-500 mt-0.5">
                        {item.shortDesc}
                      </span>
                    </Link>
                  );
                })}
              </nav>
            </div>

            <div className="bg-blue-700 text-white rounded-2xl p-5 shadow-sm">
              <p className="text-sm font-bold">Butuh Publikasi Event?</p>
              <p className="text-xs text-blue-100 mt-1.5 leading-relaxed">
                Aktifkan akses posting atau ajukan kegiatan kampus Anda agar menjangkau mahasiswa di seluruh Indonesia.
              </p>
              <div className="mt-4 flex flex-col gap-2">
                <Link
                  href="/langganan"
                  className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg bg-white text-blue-700 text-xs font-semibold hover:bg-blue-50 transition-colors"
                >
                  Lihat Paket Langganan
                </Link>
                <Link
                  href="/pengajuan-event"
                  className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg bg-blue-800 text-white text-xs font-semibold hover:bg-blue-900 transition-colors"
                >
                  Ajukan Event
                </Link>
              </div>
            </div>
          </aside>

          {/* Article Body */}
          <article className="bg-white border border-gray-200 rounded-2xl p-6 sm:p-8 shadow-sm">
            {children}
          </article>
        </div>
      </section>
    </div>
  );
}

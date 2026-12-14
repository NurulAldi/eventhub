"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import type { CatalogProduct, CatalogProductKind } from "@/lib/monetization/catalog";
import { PAYMENT_ACTIVATION_MESSAGE } from "@/lib/monetization/config";
import PaymentActivationModal, {
  type SelectedPaymentPlan,
} from "@/components/PaymentActivationModal";

interface OrderView {
  id: string;
  status: string;
  name: string;
  amountIdr: number;
  expiresAt: string;
  paidAt: string | null;
  createdAt: string;
  redirectUrl: string | null;
}

interface LanggananClientProps {
  products: CatalogProduct[];
  automatedPaymentActive: boolean;
}

const STATUS_LABEL: Record<string, string> = {
  pending: "Menunggu pembayaran",
  paid: "Dibayar",
  failed: "Gagal",
  cancelled: "Dibatalkan",
  expired: "Kedaluwarsa",
  paid_late: "Dibayar terlambat (refund diproses)",
  refund_pending: "Refund diproses",
  partially_refunded: "Refund sebagian",
  refunded: "Direfund",
  disputed: "Sengketa",
};

const KIND_META: Record<
  CatalogProductKind,
  {
    badge: string;
    label: string;
    howToSubscribe: string;
  }
> = {
  posting_access: {
    badge: "Langganan Utama",
    label: "Akses Posting Penyelenggara",
    howToSubscribe: "Aktif pada akun penyelenggara untuk mengajukan event & informasi baru",
  },
  listing_extension: {
    badge: "Add-On Event",
    label: "Perpanjangan Masa Tayang",
    howToSubscribe: "Diaktifkan per event melalui Profil → Status Event → Perpanjang",
  },
  category_pin: {
    badge: "Promosi Kategori",
    label: "Pin Kategori",
    howToSubscribe: "Diaktifkan per event aktif melalui Profil → Status Event → Promosi",
  },
  featured: {
    badge: "Promosi Unggulan",
    label: "Featured Global",
    howToSubscribe: "Diaktifkan per event aktif melalui Profil → Status Event → Promosi",
  },
};

const POSTING_FEATURES: Record<string, string[]> = {
  posting_30d: [
    "Hak mengajukan event & informasi selama 30 × 24 jam",
    "Perpanjangan masa aktif otomatis terakumulasi jika membeli ulang",
    "Setiap pengajuan tetap melalui peninjauan kurasi admin sebelum tayang",
  ],
  posting_365d: [
    "Hak mengajukan event & informasi sepanjang 365 hari penuh",
    "Hemat hingga ~33% dibanding berlangganan bulanan",
    "Ideal untuk BEM, UKM, himpunan mahasiswa, dan penyelenggara rutin",
  ],
};

const ADDON_DESCRIPTIONS: Record<string, string> = {
  extend_7d:
    "Menambah durasi penayangan publik event yang telah selesai selama 7 hari sebelum masuk arsip.",
  extend_30d:
    "Menambah durasi penayangan publik event yang telah selesai selama 30 hari sebelum masuk arsip.",
  pin_7d:
    "Menempatkan event Anda di posisi teratas pada daftar kategori terkait selama 7 hari (maks. 3 slot aktif per kategori).",
  pin_30d:
    "Menempatkan event Anda di posisi teratas pada daftar kategori terkait selama 30 hari (maks. 3 slot aktif per kategori).",
  featured_7d:
    "Sorotan utama di posisi paling atas Beranda dan daftar Semua Kategori selama 7 hari (maks. 3 slot aktif global).",
  featured_30d:
    "Sorotan utama di posisi paling atas Beranda dan daftar Semua Kategori selama 30 hari (maks. 3 slot aktif global).",
};

const rupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;
const formatDate = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short" });

export default function LanggananClient({
  products,
  automatedPaymentActive,
}: LanggananClientProps) {
  const router = useRouter();
  const { user, isLoading, refreshUser } = useAuth();
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [busySku, setBusySku] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [activationNotice, setActivationNotice] = useState<string | null>(null);
  const [modalPlan, setModalPlan] = useState<SelectedPaymentPlan | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const LAST_ORDER_KEY = "eventhub_last_order:langganan";

  const postingPlans = products.filter((p) => p.kind === "posting_access");
  const extensionPlans = products.filter((p) => p.kind === "listing_extension");
  const pinPlans = products.filter((p) => p.kind === "category_pin");
  const featuredPlans = products.filter((p) => p.kind === "featured");

  const refresh = useCallback(
    async (sync = false) => {
      if (automatedPaymentActive && sync) {
        const urlOrderId =
          typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("order_id")
            : null;
        const stored = urlOrderId || sessionStorage.getItem(LAST_ORDER_KEY);
        if (stored) {
          try {
            const res = await fetch(`/api/orders/${encodeURIComponent(stored)}?sync=1`, {
              cache: "no-store",
            });
            if (res.ok) {
              const { order } = await res.json().catch(() => ({}));
              if (!order || order.kind !== "posting_access" || order.status !== "pending") {
                sessionStorage.removeItem(LAST_ORDER_KEY);
              }
            } else if (res.status === 404) {
              sessionStorage.removeItem(LAST_ORDER_KEY);
            }
          } catch {
            // Kegagalan sinkronisasi tidak boleh memblokir pemuatan riwayat order.
          }
        }
      }

      await refreshUser();
      const list = await fetch("/api/orders", { cache: "no-store" });
      if (!list.ok) {
        const data = await list.json().catch(() => ({}));
        throw new Error(data.error || "Gagal memuat riwayat pembelian.");
      }
      const listData = await list.json().catch(() => ({ orders: [] }));
      setOrders(Array.isArray(listData.orders) ? listData.orders : []);
    },
    [automatedPaymentActive, refreshUser]
  );

  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      setBusySku(null);
      if (e.persisted && user?.role === "user") {
        void refresh(automatedPaymentActive).catch((err) =>
          setMessage(err instanceof Error ? err.message : "Gagal memuat riwayat pembelian.")
        );
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [user?.role, automatedPaymentActive, refresh]);

  useEffect(() => {
    if (user?.role === "user") {
      void Promise.resolve()
        .then(() => refresh(automatedPaymentActive))
        .catch((err) =>
          setMessage(err instanceof Error ? err.message : "Gagal memuat riwayat pembelian.")
        );
    }
  }, [user?.id, user?.role, automatedPaymentActive, refresh]);

  const handlePayClick = async (product: CatalogProduct) => {
    setMessage("");

    // Selama integrasi payment gateway masih menunggu persetujuan Production,
    // jangan memanggil API Sandbox maupun membuka pop-up Sandbox.
    if (!automatedPaymentActive) {
      setModalPlan({
        name: product.name,
        priceIdr: product.priceIdr,
        durationDays: product.durationDays,
        categoryLabel: KIND_META[product.kind].label,
      });
      setIsModalOpen(true);
      setActivationNotice(PAYMENT_ACTIVATION_MESSAGE);
      return;
    }

    if (!user) {
      router.push("/login");
      return;
    }

    if (user.role !== "user") {
      setMessage("Pembelian paket hanya tersedia untuk akun pengguna/penyelenggara.");
      return;
    }

    if (product.kind !== "posting_access") {
      router.push("/profil");
      return;
    }

    setBusySku(product.sku);
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sku: product.sku }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Checkout gagal.");
      if (!data.order?.redirectUrl) {
        throw new Error("Tautan pembayaran belum tersedia. Coba lagi sebentar.");
      }
      sessionStorage.setItem(LAST_ORDER_KEY, data.order.id);
      window.location.assign(data.order.redirectUrl);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Checkout gagal.");
      setBusySku(null);
    }
  };

  const effectiveAccessInfo = user?.postingAccess;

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
            <span className="text-gray-800 font-medium">Paket &amp; Langganan</span>
          </nav>

          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="max-w-3xl space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                  Daftar Paket &amp; Harga Resmi
                </span>
                {!automatedPaymentActive && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    Tahap Aktivasi Payment Gateway
                  </span>
                )}
              </div>
              <h1 className="text-2xl sm:text-4xl font-extrabold text-gray-900 tracking-tight">
                Paket Langganan &amp; Layanan EventHub Kampus
              </h1>
              <p className="text-sm sm:text-base text-gray-600 leading-relaxed">
                Transparansi lengkap seluruh cara berlangganan dan layanan berbayar di{" "}
                <strong>EventHub Kampus</strong>—mulai dari paket hak posting penyelenggara hingga
                perpanjangan masa tayang dan promosi event unggulan.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <a
                href="#daftar-harga"
                className="px-4 py-2.5 rounded-lg border border-gray-300 bg-white text-xs sm:text-sm font-semibold text-gray-700 hover:border-blue-600 hover:text-blue-700 transition"
              >
                Lihat Ringkasan Harga
              </a>
              <Link
                href="/kontak"
                className="px-4 py-2.5 rounded-lg bg-blue-700 text-white text-xs sm:text-sm font-semibold hover:bg-blue-800 transition shadow-xs"
              >
                Hubungi Pengelola
              </Link>
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-6xl mx-auto px-6 lg:px-8 py-8 sm:py-10 flex flex-col gap-10">
        {/* Informative Payment Activation Banner */}
        {!automatedPaymentActive && (
          <section
            role="status"
            className="rounded-2xl border border-amber-200 bg-amber-50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <div>
                <p className="text-sm font-bold text-amber-950">
                  {activationNotice ?? PAYMENT_ACTIVATION_MESSAGE}
                </p>
                <p className="mt-1 text-xs sm:text-sm text-amber-900 leading-relaxed">
                  Seluruh daftar paket, fitur, dan tarif resmi di bawah ini tersedia sebagai referensi
                  layanan EventHub Kampus selama proses aktivasi mode produksi berlangsung.
                </p>
              </div>
            </div>
            <Link
              href="/kebijakan-pengembalian-dana"
              className="shrink-0 text-xs font-semibold text-amber-900 underline hover:text-amber-700"
            >
              Kebijakan Transaksi →
            </Link>
          </section>
        )}

        {/* Status Akses User yang Sedang Login */}
        {!isLoading && user?.role === "user" && (
          <section className="rounded-2xl border border-blue-200 bg-blue-50/70 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-sm text-blue-950">
              <p className="font-bold">Status Akses Posting Akun Anda ({user.name})</p>
              {effectiveAccessInfo?.active ? (
                <p className="mt-1 text-xs sm:text-sm text-blue-900">
                  Akses aktif sampai{" "}
                  <strong>{formatDate(effectiveAccessInfo.expiresAt as string)}</strong>. Pembelian
                  baru akan menambah masa aktif secara akumulatif.
                </p>
              ) : (
                <p className="mt-1 text-xs sm:text-sm text-blue-900">
                  Akses posting Anda saat ini belum aktif atau sudah kedaluwarsa.
                </p>
              )}
            </div>
            <Link
              href="/profil"
              className="shrink-0 rounded-lg bg-white border border-blue-200 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition"
            >
              Kelola Event di Profil
            </Link>
          </section>
        )}

        {message && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {message}
          </div>
        )}

        {/* Section 1: Paket Langganan Akses Posting */}
        <section aria-labelledby="section-posting" className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-blue-700">
                1. Paket Langganan Utama
              </span>
              <h2 id="section-posting" className="mt-1 text-xl sm:text-2xl font-bold text-gray-900">
                Paket Hak Posting Penyelenggara
              </h2>
              <p className="mt-1 text-sm text-gray-600 max-w-3xl">
                Dibutuhkan penyelenggara (BEM, UKM, himpunan, komunitas, atau institusi) untuk
                mengajukan event dan informasi baru. Ini <strong>bukan verifikasi identitas</strong>:
                setiap pengajuan tetap ditinjau admin sebelum tampil publik.
              </p>
            </div>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            {postingPlans.map((plan) => {
              const isBestValue = plan.sku === "posting_365d";
              const features = POSTING_FEATURES[plan.sku] ?? [
                `Masa aktif hak posting ${plan.durationDays} hari`,
              ];
              return (
                <div
                  key={plan.sku}
                  className={`relative rounded-2xl bg-white p-6 flex flex-col gap-5 shadow-sm transition ${
                    isBestValue
                      ? "border-2 border-blue-600 ring-1 ring-blue-100"
                      : "border border-gray-200"
                  }`}
                >
                  {isBestValue && (
                    <span className="absolute -top-3 right-5 rounded-full bg-blue-700 px-3 py-0.5 text-[11px] font-bold text-white shadow-xs">
                      Paling Hemat
                    </span>
                  )}

                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="inline-block rounded-md bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700">
                        {plan.durationDays === 30 ? "Bulanan (30 × 24 jam)" : `Tahunan (${plan.durationDays} hari)`}
                      </span>
                      <h3 className="mt-2.5 text-lg font-bold text-gray-900">{plan.name}</h3>
                    </div>
                    <div className="text-right">
                      <p className="text-2xl sm:text-3xl font-extrabold text-gray-900">
                        {rupiah(plan.priceIdr)}
                      </p>
                      <p className="text-xs text-gray-500">
                        /{plan.durationDays} hari
                      </p>
                    </div>
                  </div>

                  <ul className="space-y-2.5 text-sm text-gray-700">
                    {features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5">
                        <svg
                          className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                          aria-hidden="true"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" />
                        </svg>
                        <span className="text-xs sm:text-sm leading-relaxed">{feat}</span>
                      </li>
                    ))}
                  </ul>

                  <p className="text-xs text-gray-500 border-t border-gray-100 pt-3">
                    Biaya platform dibayarkan kepada EventHub Kampus untuk hak posting dan terpisah
                    dari harga tiket event penyelenggara.
                  </p>

                  <button
                    type="button"
                    onClick={() => void handlePayClick(plan)}
                    disabled={busySku !== null}
                    className={`mt-auto w-full rounded-xl px-4 py-3 text-sm font-bold transition cursor-pointer disabled:opacity-60 ${
                      isBestValue
                        ? "bg-blue-700 text-white hover:bg-blue-800 shadow-xs"
                        : "bg-gray-900 text-white hover:bg-gray-800"
                    }`}
                  >
                    {busySku === plan.sku ? "Memproses…" : "Bayar Sekarang"}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Section 2: Layanan Tambahan Per-Event */}
        <section aria-labelledby="section-addons" className="space-y-6">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-blue-700">
              2. Layanan Tambahan Per-Event
            </span>
            <h2 id="section-addons" className="mt-1 text-xl sm:text-2xl font-bold text-gray-900">
              Perpanjangan Masa Tayang &amp; Promosi Prioritas
            </h2>
            <p className="mt-1 text-sm text-gray-600 max-w-3xl">
              Selain paket hak posting, penyelenggara dapat membeli layanan per-event untuk
              memperpanjang masa tampil pasca-acara atau menaikkan visibilitas event di posisi
              teratas.
            </p>
          </div>

          {/* 2A. Perpanjangan Masa Tayang */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <h3 className="text-base font-bold text-gray-900">
                A. Perpanjangan Masa Tayang Event
              </h3>
              <span className="text-xs text-gray-500">
                Akses via: Profil → Status Event → Perpanjang
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {extensionPlans.map((plan) => (
                <div
                  key={plan.sku}
                  className="rounded-2xl border border-gray-200 bg-white p-5 flex flex-col gap-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="inline-block rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-700">
                        Durasi +{plan.durationDays} hari
                      </span>
                      <h4 className="mt-2 font-bold text-gray-900">{plan.name}</h4>
                    </div>
                    <p className="text-xl font-extrabold text-gray-900">
                      {rupiah(plan.priceIdr)}
                    </p>
                  </div>
                  <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
                    {ADDON_DESCRIPTIONS[plan.sku] ??
                      `Menambah masa tampil publik event selama ${plan.durationDays} hari.`}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handlePayClick(plan)}
                    disabled={busySku !== null}
                    className="mt-auto rounded-xl border border-gray-300 bg-gray-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-gray-800 transition cursor-pointer disabled:opacity-60"
                  >
                    {busySku === plan.sku ? "Memproses…" : "Bayar Sekarang"}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* 2B. Pin Kategori */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <h3 className="text-base font-bold text-gray-900">
                B. Promosi Pin Kategori (Maks. 3 Slot per Kategori)
              </h3>
              <span className="text-xs text-gray-500">
                Akses via: Profil → Status Event → Promosi
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {pinPlans.map((plan) => (
                <div
                  key={plan.sku}
                  className="rounded-2xl border border-gray-200 bg-white p-5 flex flex-col gap-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="inline-block rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                        Pin Kategori · {plan.durationDays} hari
                      </span>
                      <h4 className="mt-2 font-bold text-gray-900">{plan.name}</h4>
                    </div>
                    <p className="text-xl font-extrabold text-gray-900">
                      {rupiah(plan.priceIdr)}
                    </p>
                  </div>
                  <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
                    {ADDON_DESCRIPTIONS[plan.sku] ??
                      `Promosi pin kategori selama ${plan.durationDays} hari.`}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handlePayClick(plan)}
                    disabled={busySku !== null}
                    className="mt-auto rounded-xl bg-gray-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-gray-800 transition cursor-pointer disabled:opacity-60"
                  >
                    {busySku === plan.sku ? "Memproses…" : "Bayar Sekarang"}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* 2C. Featured Global */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <h3 className="text-base font-bold text-gray-900">
                C. Promosi Featured Global (Maks. 3 Slot di Beranda)
              </h3>
              <span className="text-xs text-gray-500">
                Akses via: Profil → Status Event → Promosi
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {featuredPlans.map((plan) => (
                <div
                  key={plan.sku}
                  className="rounded-2xl border border-gray-200 bg-white p-5 flex flex-col gap-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="inline-block rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                        Featured Global · {plan.durationDays} hari
                      </span>
                      <h4 className="mt-2 font-bold text-gray-900">{plan.name}</h4>
                    </div>
                    <p className="text-xl font-extrabold text-gray-900">
                      {rupiah(plan.priceIdr)}
                    </p>
                  </div>
                  <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
                    {ADDON_DESCRIPTIONS[plan.sku] ??
                      `Promosi Featured Global selama ${plan.durationDays} hari.`}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handlePayClick(plan)}
                    disabled={busySku !== null}
                    className="mt-auto rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 transition cursor-pointer disabled:opacity-60"
                  >
                    {busySku === plan.sku ? "Memproses…" : "Bayar Sekarang"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Section 3: Ringkasan Seluruh Cara Berlangganan & Daftar Harga */}
        <section id="daftar-harga" className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm space-y-5">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-blue-700">
              Ringkasan Tarif Resmi
            </span>
            <h2 className="mt-1 text-lg sm:text-xl font-bold text-gray-900">
              Tabel Lengkap Cara Berlangganan &amp; Harga
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-gray-600">
              Seluruh layanan digital EventHub Kampus berdenominasi Rupiah (IDR) dengan masa aktif
              yang jelas dan tanpa biaya tersembunyi.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-[11px] uppercase tracking-wider text-gray-600">
                  <th className="py-3 px-4 font-bold">Nama Paket / Layanan</th>
                  <th className="py-3 px-4 font-bold">Kategori</th>
                  <th className="py-3 px-4 font-bold">Durasi</th>
                  <th className="py-3 px-4 font-bold">Cara Berlangganan / Aktivasi</th>
                  <th className="py-3 px-4 font-bold text-right">Harga</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {products.map((p) => {
                  const meta = KIND_META[p.kind];
                  return (
                    <tr key={p.sku} className="hover:bg-gray-50/70">
                      <td className="py-3 px-4 font-semibold text-gray-900">{p.name}</td>
                      <td className="py-3 px-4 text-gray-600">{meta.label}</td>
                      <td className="py-3 px-4 text-gray-600 whitespace-nowrap">{p.durationDays} hari</td>
                      <td className="py-3 px-4 text-gray-600">{meta.howToSubscribe}</td>
                      <td className="py-3 px-4 font-bold text-gray-900 text-right whitespace-nowrap">
                        {rupiah(p.priceIdr)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 4: Alur Cara Berlangganan & Ketentuan */}
        <section className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm space-y-4">
            <h2 className="text-lg font-bold text-gray-900">
              Cara Berlangganan di EventHub Kampus
            </h2>
            <ol className="grid gap-4 sm:grid-cols-3">
              <li className="rounded-xl border border-gray-100 bg-gray-50 p-4 space-y-1.5">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-blue-700 text-xs font-bold text-white">
                  1
                </span>
                <p className="text-sm font-bold text-gray-900">Pilih Paket Layanan</p>
                <p className="text-xs text-gray-600 leading-relaxed">
                  Pilih paket Hak Posting (bulanan/tahunan) atau layanan per-event (Perpanjangan /
                  Pin Kategori / Featured Global).
                </p>
              </li>
              <li className="rounded-xl border border-gray-100 bg-gray-50 p-4 space-y-1.5">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-blue-700 text-xs font-bold text-white">
                  2
                </span>
                <p className="text-sm font-bold text-gray-900">Masuk &amp; Checkout</p>
                <p className="text-xs text-gray-600 leading-relaxed">
                  Login ke akun penyelenggara, pilih paket atau event target, lalu tekan{" "}
                  <strong>Bayar Sekarang</strong> untuk membuat transaksi.
                </p>
              </li>
              <li className="rounded-xl border border-gray-100 bg-gray-50 p-4 space-y-1.5">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-blue-700 text-xs font-bold text-white">
                  3
                </span>
                <p className="text-sm font-bold text-gray-900">Aktivasi Layanan</p>
                <p className="text-xs text-gray-600 leading-relaxed">
                  Setelah pembayaran otomatis aktif dan terkonfirmasi, hak posting atau fitur promosi
                  langsung aktif pada akun/event Anda.
                </p>
              </li>
            </ol>
          </div>

          <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <h2 className="text-lg font-bold text-gray-900">Dokumen &amp; Bantuan</h2>
              <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
                Pelajari aturan moderasi konten, sifat final layanan digital, serta saluran bantuan
                resmi pengelola EventHub Kampus.
              </p>
            </div>
            <div className="flex flex-col gap-2 text-xs sm:text-sm">
              <Link
                href="/syarat-ketentuan"
                className="rounded-lg border border-gray-200 px-3.5 py-2 font-semibold text-gray-700 hover:border-blue-600 hover:text-blue-700 transition"
              >
                Syarat &amp; Ketentuan →
              </Link>
              <Link
                href="/kebijakan-pengembalian-dana"
                className="rounded-lg border border-gray-200 px-3.5 py-2 font-semibold text-gray-700 hover:border-blue-600 hover:text-blue-700 transition"
              >
                Kebijakan Pengembalian Dana →
              </Link>
              <Link
                href="/kontak"
                className="rounded-lg border border-gray-200 px-3.5 py-2 font-semibold text-gray-700 hover:border-blue-600 hover:text-blue-700 transition"
              >
                Kontak Pengelola Resmi →
              </Link>
            </div>
          </div>
        </section>

        {/* Riwayat Pembelian (hanya muncul jika login sebagai user) */}
        {!isLoading && user?.role === "user" && (
          <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
            <h2 className="font-bold text-gray-900 mb-3">Riwayat Pembelian Anda</h2>
            {orders.length === 0 ? (
              <p className="text-sm text-gray-500">Belum ada riwayat pembelian.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {orders.map((order) => (
                  <li
                    key={order.id}
                    className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-sm flex flex-wrap justify-between gap-2"
                  >
                    <span>
                      <strong className="text-gray-900">{order.name}</strong> ·{" "}
                      {rupiah(order.amountIdr)}
                      <span className="block text-xs text-gray-500">
                        {formatDate(order.createdAt)}
                      </span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="font-semibold text-gray-800">
                        {STATUS_LABEL[order.status] ?? order.status}
                      </span>
                      {automatedPaymentActive && order.redirectUrl && (
                        <a
                          href={order.redirectUrl}
                          onClick={() => sessionStorage.setItem(LAST_ORDER_KEY, order.id)}
                          className="text-blue-700 underline font-semibold"
                        >
                          Lanjutkan bayar
                        </a>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      <PaymentActivationModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        selectedPlan={modalPlan}
      />
    </div>
  );
}

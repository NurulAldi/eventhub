"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";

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

interface Plan {
  sku: string;
  name: string;
  priceIdr: number;
  note: string;
}

const PLANS: Plan[] = [
  { sku: "posting_30d", name: "Akses Posting 1 Bulan", priceIdr: 19900, note: "30 × 24 jam" },
  { sku: "posting_365d", name: "Akses Posting 1 Tahun", priceIdr: 159000, note: "365 hari" },
];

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

const rupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;
const formatDate = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short" });

export default function LanggananPage() {
  const { user, isLoading, refreshUser } = useAuth();
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [busySku, setBusySku] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const effectiveAccessInfo = user?.postingAccess;

  const LAST_ORDER_KEY = "eventhub_last_order:langganan";

  const refresh = useCallback(async (sync = false) => {
    const urlOrderId =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("order_id") : null;
    const stored = urlOrderId || sessionStorage.getItem(LAST_ORDER_KEY);
    if (sync && stored) {
      try {
        const res = await fetch(`/api/orders/${encodeURIComponent(stored)}?sync=1`, { cache: "no-store" });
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
    await refreshUser();
    const list = await fetch("/api/orders", { cache: "no-store" });
    if (!list.ok) {
      const data = await list.json().catch(() => ({}));
      throw new Error(data.error || "Gagal memuat riwayat pembelian.");
    }
    const listData = await list.json().catch(() => ({ orders: [] }));
    setOrders(Array.isArray(listData.orders) ? listData.orders : []);
  }, [refreshUser]);

  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      setBusySku(null);
      if (e.persisted && user?.role === "user") {
        void refresh(true).catch((err) =>
          setMessage(err instanceof Error ? err.message : "Gagal memuat riwayat pembelian.")
        );
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [user?.role, refresh]);

  useEffect(() => {
    if (user?.role === "user") {
      void Promise.resolve()
        .then(() => refresh(true))
        .catch((err) => setMessage(err instanceof Error ? err.message : "Gagal memuat riwayat pembelian."));
    }
  }, [user?.id, user?.role, refresh]);

  const buy = async (sku: string) => {
    setBusySku(sku);
    setMessage("");
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sku }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Checkout gagal.");
      if (!data.order?.redirectUrl) throw new Error("Tautan pembayaran belum tersedia. Coba lagi sebentar.");
      sessionStorage.setItem(LAST_ORDER_KEY, data.order.id);
      window.location.assign(data.order.redirectUrl);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Checkout gagal.");
      setBusySku(null);
    }
  };

  if (isLoading) return <main className="mx-auto max-w-3xl px-4 py-16 text-sm text-[#6F7580]">Memuat…</main>;
  if (!user) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-16">
        <p className="text-sm">
          Silakan <Link href="/login" className="underline">masuk</Link> untuk mengelola akses posting.
        </p>
      </main>
    );
  }
  if (user.role !== "user") {
    return <main className="mx-auto max-w-3xl px-4 py-16 text-sm">Halaman ini hanya untuk akun pengguna.</main>;
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-10 flex flex-col gap-8">
      <header>
        <h1 className="text-2xl font-bold text-[#29374A]">Akses Posting Event</h1>
        <p className="mt-2 text-sm text-[#6F7580]">
          Akses posting memberi hak mengajukan event. Ini <strong>bukan verifikasi identitas</strong>: setiap
          pengajuan tetap ditinjau admin sebelum tayang.
        </p>
      </header>

      <section className="rounded-xl border border-[#E4DCCF] bg-[#FFFCF6] p-5 text-sm">
        {effectiveAccessInfo?.active ? (
          <p>
            Akses aktif sampai <strong>{formatDate(effectiveAccessInfo.expiresAt as string)}</strong>. Membeli lagi akan
            menambah masa aktif dari tanggal tersebut.
          </p>
        ) : (
          <p>Akses posting Anda belum aktif atau sudah kedaluwarsa.</p>
        )}
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        {PLANS.map((plan) => (
          <div key={plan.sku} className="rounded-xl border border-[#E4DCCF] bg-white p-5 flex flex-col gap-3">
            <h2 className="font-bold text-[#29374A]">{plan.name}</h2>
            <p className="text-2xl font-bold">{rupiah(plan.priceIdr)}</p>
            <p className="text-xs text-[#6F7580]">
              Masa aktif {plan.note}. Biaya ini dibayarkan kepada EventHub untuk akses posting, terpisah dari harga
              tiket event yang ditetapkan penyelenggara.
            </p>
            <button
              type="button"
              onClick={() => buy(plan.sku)}
              disabled={busySku !== null}
              className="mt-auto rounded-lg bg-[#29374A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {busySku === plan.sku ? "Memproses…" : "Beli"}
            </button>
          </div>
        ))}
      </section>
      <p className="text-xs text-[#6F7580]">Pembayaran diproses oleh Midtrans. Order kedaluwarsa dalam 1 jam jika belum dibayar.</p>
      {message && <p role="alert" className="text-sm text-red-700">{message}</p>}

      <section>
        <h2 className="font-bold text-[#29374A] mb-3">Riwayat Pembelian</h2>
        {orders.length === 0 ? (
          <p className="text-sm text-[#6F7580]">Belum ada pembelian.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {orders.map((order) => (
              <li key={order.id} className="rounded-lg border border-[#E4DCCF] bg-white p-3 text-sm flex flex-wrap justify-between gap-2">
                <span>
                  {order.name} · {rupiah(order.amountIdr)}
                  <span className="block text-xs text-[#6F7580]">{formatDate(order.createdAt)}</span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="font-semibold">{STATUS_LABEL[order.status] ?? order.status}</span>
                  {order.redirectUrl && (
                    <a
                      href={order.redirectUrl}
                      onClick={() => sessionStorage.setItem(LAST_ORDER_KEY, order.id)}
                      className="underline"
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
    </main>
  );
}

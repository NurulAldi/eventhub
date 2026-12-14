"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { PAYMENT_ACTIVATION_MESSAGE } from "@/lib/monetization/config";
import PaymentActivationModal, {
  type SelectedPaymentPlan,
} from "@/components/PaymentActivationModal";

interface Offer {
  event: { id: string; title: string; category: string };
  eligibility: { eligible: boolean; message?: string };
  current: {
    orderId: string | null;
    type: "pin" | "featured";
    category: string | null;
    endsAt: string | null;
    status: string;
    redirectUrl: string | null;
    expiresAt: string | null;
  } | null;
  options: {
    sku: string;
    type: "pin" | "featured";
    name: string;
    priceIdr: number;
    durationDays: number;
    slotsLeft: number;
  }[];
}

const rupiah = (v: number) => `Rp${v.toLocaleString("id-ID")}`;
const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short" }) : "-";

interface StatusNotice {
  tone: "success" | "warning" | "error";
  text: string;
}

function getOrderStatusNotice(status: string): StatusNotice | null {
  switch (status) {
    case "paid":
      return { tone: "success", text: "Pembayaran berhasil! Promosi event Anda sudah aktif." };
    case "refund_pending":
      return {
        tone: "warning",
        text: "Pembayaran diterima, namun slot promosi penuh atau event tidak lagi memenuhi syarat. Pengembalian dana (refund) sedang diproses.",
      };
    case "paid_late":
      return {
        tone: "warning",
        text: "Pembayaran diterima setelah batas waktu order berakhir. Pengembalian dana sedang diproses.",
      };
    case "refunded":
      return { tone: "warning", text: "Pembayaran untuk order ini telah dikembalikan (refund)." };
    case "failed":
      return { tone: "error", text: "Pembayaran gagal diproses. Silakan coba lagi." };
    case "cancelled":
      return { tone: "error", text: "Pembayaran dibatalkan." };
    case "expired":
      return { tone: "error", text: "Batas waktu pembayaran order telah berakhir." };
    default:
      return null;
  }
}

function PromosiContent({
  id,
  automatedPaymentActive,
}: {
  id: string;
  automatedPaymentActive: boolean;
}) {
  const searchParams = useSearchParams();
  const urlOrderId = searchParams.get("order_id");
  const lastOrderKey = `eventhub_last_order:promosi:${id}`;
  const { user, isLoading } = useAuth();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [error, setError] = useState("");
  const [statusNotice, setStatusNotice] = useState<StatusNotice | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [busySku, setBusySku] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [modalPlan, setModalPlan] = useState<SelectedPaymentPlan | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  useEffect(() => {
    if (!user?.id || user.role !== "user") return;
    let active = true;
    let reqSeq = 0;
    Promise.resolve().then(() => {
      if (!active) return;
      setOffer(null);
      setError("");
      setStatusNotice(null);
    });

    const loadOffer = async () => {
      const seq = ++reqSeq;
      const res = await fetch(`/api/events/${encodeURIComponent(id)}/promotion`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!active || seq !== reqSeq) return;
      if (!res.ok) setError(data.error || "Gagal memuat opsi promosi.");
      else {
        setError("");
        setOffer(data);
      }
    };

    loadOffer().catch(() => active && setError("Gagal memuat opsi promosi."));

    const orderId = automatedPaymentActive
      ? urlOrderId || sessionStorage.getItem(lastOrderKey)
      : null;
    if (orderId) {
      Promise.resolve().then(() => active && setSyncing(true));
      (async () => {
        try {
          const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}?sync=1`, { cache: "no-store" });
          if (res.status === 404) {
            sessionStorage.removeItem(lastOrderKey);
            return;
          }
          if (!res.ok) return;
          const { order } = await res.json().catch(() => ({}));
          if (
            !order ||
            order.eventId !== id ||
            order.kind === "posting_access" ||
            order.kind === "listing_extension"
          ) {
            sessionStorage.removeItem(lastOrderKey);
            return;
          }
          if (order.status !== "pending") {
            sessionStorage.removeItem(lastOrderKey);
            const notice = getOrderStatusNotice(order.status);
            if (active && notice) setStatusNotice(notice);
            await loadOffer();
          }
        } catch (err) {
          if (active) {
            setError(err instanceof Error ? err.message : "Gagal menyinkronkan status promosi.");
          }
        } finally {
          if (active) setSyncing(false);
        }
      })();
    }

    return () => {
      active = false;
    };
  }, [id, user?.id, user?.role, urlOrderId, lastOrderKey, reloadSeq, automatedPaymentActive]);

  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      setBusySku(null);
      if (e.persisted && automatedPaymentActive) {
        setReloadSeq((s) => s + 1);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [automatedPaymentActive]);

  const buy = async (option: Offer["options"][number]) => {
    setError("");
    if (!automatedPaymentActive) {
      setModalPlan({
        name: option.name,
        priceIdr: option.priceIdr,
        durationDays: option.durationDays,
        categoryLabel: option.type === "featured" ? "Featured Global" : "Pin Kategori",
      });
      setIsModalOpen(true);
      setStatusNotice({ tone: "warning", text: PAYMENT_ACTIVATION_MESSAGE });
      return;
    }

    setBusySku(option.sku);
    setStatusNotice(null);
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sku: option.sku, eventId: id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Checkout gagal.");
      if (!data.order?.redirectUrl) throw new Error("Tautan pembayaran belum tersedia.");
      sessionStorage.setItem(lastOrderKey, data.order.id);
      window.location.assign(data.order.redirectUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checkout gagal.");
      setBusySku(null);
    }
  };

  if (isLoading) return <main className="mx-auto max-w-2xl px-4 py-16 text-sm">Memuat…</main>;
  if (!user) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-16 text-sm">
        Silakan <Link href="/login" className="underline">masuk</Link> terlebih dahulu.
      </main>
    );
  }
  if (user.role !== "user") {
    return <main className="mx-auto max-w-2xl px-4 py-16 text-sm">Halaman ini hanya untuk akun pengguna.</main>;
  }

  const groups: { title: string; type: "pin" | "featured"; desc: string }[] = [
    {
      title: "Featured Global",
      type: "featured",
      desc: "Tampil paling atas di beranda dan hasil “Semua kategori”. Maksimal 3 event aktif.",
    },
    {
      title: offer ? `Pin Kategori · ${offer.event.category}` : "Pin Kategori",
      type: "pin",
      desc: "Tampil paling atas pada daftar kategori event Anda. Maksimal 3 event aktif per kategori.",
    },
  ];

  return (
    <main className="mx-auto max-w-2xl px-4 py-10 flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-[#29374A]">Promosikan Event</h1>
      {!automatedPaymentActive && (
        <p
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
        >
          {PAYMENT_ACTIVATION_MESSAGE}
        </p>
      )}
      {syncing && (
        <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
          Memeriksa status pembayaran terbaru…
        </p>
      )}
      {statusNotice && (
        <p
          role="status"
          className={`rounded-lg border px-3 py-2 text-xs ${
            statusNotice.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : statusNotice.tone === "warning"
                ? "border-amber-200 bg-amber-50 text-amber-900"
                : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          {statusNotice.text}
        </p>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!offer && !error && <p className="text-sm text-[#6F7580]">Memuat opsi promosi…</p>}
      {offer && (
        <>
          <p className="text-sm font-semibold">{offer.event.title}</p>
          <p className="text-xs text-[#6F7580]">
            Promosi diberi label “Promosi” pada kartu event. Durasi dihitung sejak pembayaran berhasil, dan hanya
            durasi yang muat sebelum event berakhir yang ditawarkan. Satu event hanya dapat memiliki satu promosi aktif.
            Biaya ini untuk EventHub, terpisah dari harga tiket event.
          </p>
          {offer.current && (
            <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm flex flex-col gap-2">
              {offer.current.status === "active" ? (
                <p>
                  Promosi {offer.current.type === "featured" ? "Featured" : `Pin · ${offer.current.category}`} aktif sampai{" "}
                  {fmt(offer.current.endsAt)}.
                </p>
              ) : (
                <>
                  <p>
                    Ada pembayaran promosi yang sedang diproses untuk event ini
                    {offer.current.expiresAt ? ` (batas waktu ${fmt(offer.current.expiresAt)})` : ""}.
                  </p>
                  {automatedPaymentActive && offer.current.redirectUrl && (
                    <div>
                      <a
                        href={offer.current.redirectUrl}
                        onClick={() => {
                          if (offer.current?.orderId) {
                            sessionStorage.setItem(lastOrderKey, offer.current.orderId);
                          }
                        }}
                        className="inline-block rounded-lg bg-[#29374A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1e2938]"
                      >
                        Lanjutkan Pembayaran
                      </a>
                    </div>
                  )}
                </>
              )}
            </section>
          )}
          {!offer.eligibility.eligible && !offer.current && (
            <p className="text-sm text-amber-800">{offer.eligibility.message}</p>
          )}
          {offer.options.length === 0 && offer.eligibility.eligible && !offer.current && (
            <p className="text-sm text-amber-800">Sisa waktu event tidak cukup untuk durasi promosi yang tersedia.</p>
          )}
          {groups.map((g) => {
            const items = offer.options.filter((o) => o.type === g.type);
            if (items.length === 0) return null;
            return (
              <section key={g.type} className="flex flex-col gap-3">
                <div>
                  <h2 className="font-bold text-[#29374A]">{g.title}</h2>
                  <p className="text-xs text-[#6F7580]">{g.desc}</p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  {items.map((o) => (
                    <div key={o.sku} className="rounded-xl border border-[#E4DCCF] bg-white p-5 flex flex-col gap-2">
                      <h3 className="font-semibold">{o.durationDays} hari</h3>
                      <p className="text-2xl font-bold">{rupiah(o.priceIdr)}</p>
                      <p className="text-xs text-[#6F7580]">
                        {o.slotsLeft > 0 ? `Sisa slot: ${o.slotsLeft}` : "Slot penuh"}
                      </p>
                      <button
                        type="button"
                        disabled={busySku !== null || o.slotsLeft === 0}
                        onClick={() => void buy(o)}
                        className="mt-auto rounded-lg bg-[#29374A] px-4 py-2 text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
                      >
                        {busySku === o.sku ? "Memproses…" : o.slotsLeft === 0 ? "Penuh" : "Bayar Sekarang"}
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </>
      )}
      <Link href="/profil" className="text-sm underline">Kembali ke profil</Link>
      <PaymentActivationModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        selectedPlan={modalPlan}
      />
    </main>
  );
}

export default function PromosiClient({
  id,
  automatedPaymentActive,
}: {
  id: string;
  automatedPaymentActive: boolean;
}) {
  return (
    <Suspense fallback={<main className="mx-auto max-w-2xl px-4 py-16 text-sm text-[#6F7580]">Memuat…</main>}>
      <PromosiContent id={id} automatedPaymentActive={automatedPaymentActive} />
    </Suspense>
  );
}

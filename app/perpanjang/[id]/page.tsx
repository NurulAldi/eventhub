"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";

interface Offer {
  event: { id: string; title: string; status: string };
  eligibility: { eligible: boolean; message?: string };
  listingExpiresAt: string | null;
  archiveExpiresAt: string | null;
  options: { sku: string; name: string; priceIdr: number; durationDays: number }[];
}

const rupiah = (v: number) => `Rp${v.toLocaleString("id-ID")}`;
const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short" }) : "-";

export default function PerpanjangPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user, isLoading } = useAuth();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [error, setError] = useState("");
  const [busySku, setBusySku] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    (async () => {
      // Sinkronkan order terakhir (setelah redirect dari pembayaran) sebelum memuat penawaran.
      const last = sessionStorage.getItem("eventhub_last_order");
      if (last) {
        const res = await fetch(`/api/orders/${last}?sync=1`, { cache: "no-store" });
        if (res.ok && (await res.json()).order.status !== "pending") {
          sessionStorage.removeItem("eventhub_last_order");
        }
      }
      const res = await fetch(`/api/events/${encodeURIComponent(id)}/extension`, { cache: "no-store" });
      const data = await res.json();
      if (!active) return;
      if (!res.ok) setError(data.error || "Gagal memuat opsi perpanjangan.");
      else setOffer(data);
    })().catch(() => active && setError("Gagal memuat opsi perpanjangan."));
    return () => {
      active = false;
    };
  }, [id, user]);

  const buy = async (sku: string) => {
    setBusySku(sku);
    setError("");
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sku, eventId: id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Checkout gagal.");
      if (!data.order.redirectUrl) throw new Error("Tautan pembayaran belum tersedia.");
      sessionStorage.setItem("eventhub_last_order", data.order.id);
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

  return (
    <main className="mx-auto max-w-2xl px-4 py-10 flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-[#29374A]">Perpanjang Masa Tampil</h1>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {offer && (
        <>
          <section className="rounded-xl border border-[#E4DCCF] bg-[#FFFCF6] p-5 text-sm flex flex-col gap-1">
            <p className="font-semibold">{offer.event.title}</p>
            <p>Tampil publik sampai: <strong>{fmt(offer.listingExpiresAt)}</strong></p>
            <p>Diarsipkan pada: <strong>{fmt(offer.archiveExpiresAt)}</strong></p>
            <p className="text-xs text-[#6F7580] mt-2">
              Perpanjangan hanya menampilkan kembali event. Status event tetap Selesai dan pendaftaran tidak dibuka.
              Event yang sudah diarsipkan tidak dapat dipulihkan.
            </p>
          </section>
          {!offer.eligibility.eligible ? (
            <p className="text-sm text-amber-800">{offer.eligibility.message}</p>
          ) : (
            <section className="grid gap-4 sm:grid-cols-2">
              {offer.options.map((o) => (
                <div key={o.sku} className="rounded-xl border border-[#E4DCCF] bg-white p-5 flex flex-col gap-3">
                  <h2 className="font-bold text-[#29374A]">{o.name}</h2>
                  <p className="text-2xl font-bold">{rupiah(o.priceIdr)}</p>
                  <p className="text-xs text-[#6F7580]">Biaya platform untuk EventHub, terpisah dari harga tiket event.</p>
                  <button
                    type="button"
                    disabled={busySku !== null}
                    onClick={() => buy(o.sku)}
                    className="mt-auto rounded-lg bg-[#29374A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {busySku === o.sku ? "Memproses…" : "Beli"}
                  </button>
                </div>
              ))}
            </section>
          )}
        </>
      )}
      <Link href="/profil" className="text-sm underline">Kembali ke profil</Link>
    </main>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import ConfirmDialog from "@/components/ConfirmDialog";

interface Summary {
  windowDays: number;
  ordersByStatus: Record<string, number>;
  conversionRate: number | null;
  revenueIdr: number;
  needsReview: number;
  pendingRefunds: number;
  webhooksUnprocessed: number;
  emailNeedsReview: number;
  emailDead: number;
  archivedEvents: number;
  activePromotions: number;
  lastRuns: { jobName: string; status: string; startedAt: string; error: string | null }[];
}
interface OrderRow {
  id: string;
  status: string;
  productName: string;
  amountIdr: number;
  userName: string;
  userEmail: string;
  needsReview: boolean;
  reviewReason: string | null;
  createdAt: string;
  refundedIdr: number;
  pendingRefund: boolean;
}
interface Detail {
  order: OrderRow;
  history: { from_status: string | null; to_status: string; reason: string; created_at: string }[];
  attempts: { provider_transaction_id: string; provider_status: string; payment_type: string | null }[];
  refunds: {
    id: string; amount_idr: number; status: string; reason: string; method: string;
    provider_refund_id: string | null; failure_reason: string | null; revoke_benefit: boolean;
  }[];
  audit: { action: string; detail: Record<string, unknown>; created_at: string }[];
}
interface ActiveAccess { userId: string; name: string; email: string; source: string; expiresAt: string }
interface AdminUserLite { id: string; name: string; email: string }

type PaymentModalState =
  | { kind: "refund"; order: OrderRow; reason: string; amount: string; revokeBenefit: boolean }
  | { kind: "resolve_review"; orderId: string; note: string }
  | { kind: "confirm_manual_refund"; orderId: string; refundId: string; providerRef: string }
  | { kind: "reject_refund"; orderId: string; refundId: string; note: string }
  | { kind: "revoke_access"; access: ActiveAccess; note: string };

const rupiah = (v: number) => `Rp${v.toLocaleString("id-ID")}`;
const fmt = (iso: string) => new Date(iso).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
const STATUSES = ["pending", "paid", "failed", "cancelled", "expired", "paid_late", "refund_pending", "partially_refunded", "refunded", "disputed"];

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Permintaan gagal (HTTP ${res.status})`);
  return data as T;
}
const post = (url: string, body: unknown, method = "POST") =>
  api<Record<string, unknown>>(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export default function PembayaranPage() {
  const router = useRouter();
  const { user, isLoading: isAuthLoading } = useAuth();
  const [tab, setTab] = useState<"order" | "akses">("order");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [status, setStatus] = useState("");
  const [reviewOnly, setReviewOnly] = useState(false);
  const [q, setQ] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [msg, setMsg] = useState("");
  const [fetchError, setFetchError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const detailSeqRef = useRef(0);

  const [active, setActive] = useState<ActiveAccess[]>([]);
  const [users, setUsers] = useState<AdminUserLite[]>([]);
  const [grantUser, setGrantUser] = useState("");
  const [grantDays, setGrantDays] = useState(30);
  const [grantNote, setGrantNote] = useState("");
  const [paymentModal, setPaymentModal] = useState<PaymentModalState | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!isAuthLoading && (!user || user.role !== "admin")) {
      router.replace(user ? "/" : "/login");
    }
  }, [isAuthLoading, user, router]);

  useEffect(() => {
    if (tab !== "order" || isAuthLoading || user?.role !== "admin") return;
    const controller = new AbortController();
    const timerId = window.setTimeout(() => {
      const params = new URLSearchParams({ summary: "1" });
      if (status) params.set("status", status);
      if (reviewOnly) params.set("review", "1");
      if (q.trim()) params.set("q", q.trim());
      api<{ orders: OrderRow[]; summary: Summary }>(`/api/admin/orders?${params}`, {
        signal: controller.signal,
      })
        .then((d) => {
          if (controller.signal.aborted) return;
          setFetchError("");
          setOrders(d.orders);
          setSummary(d.summary);
        })
        .catch((e) => {
          if (e instanceof Error && e.name === "AbortError") return;
          setFetchError(e instanceof Error ? e.message : "Gagal memuat data order.");
        });
    }, q.trim() ? 250 : 0);

    return () => {
      window.clearTimeout(timerId);
      controller.abort();
    };
  }, [tab, status, reviewOnly, q, tick, isAuthLoading, user?.role]);

  useEffect(() => {
    if (tab !== "akses" || isAuthLoading || user?.role !== "admin") return;
    const controller = new AbortController();
    api<{ active: ActiveAccess[] }>("/api/admin/entitlements", { signal: controller.signal })
      .then((d) => {
        if (!controller.signal.aborted) setActive(d.active);
      })
      .catch((e) => {
        if (e instanceof Error && e.name === "AbortError") return;
        setMsg(e instanceof Error ? e.message : "Gagal memuat akses posting.");
      });
    api<AdminUserLite[]>("/api/admin/users", { signal: controller.signal })
      .then((d) => {
        if (!controller.signal.aborted) setUsers(d);
      })
      .catch((e) => {
        if (e instanceof Error && e.name === "AbortError") return;
        setMsg(e instanceof Error ? e.message : "Gagal memuat daftar pengguna.");
      });
    return () => controller.abort();
  }, [tab, tick, isAuthLoading, user?.role]);

  const open = (id: string, options?: { preserveMsg?: boolean }) => {
    const seq = ++detailSeqRef.current;
    return api<Detail>(`/api/admin/orders/${encodeURIComponent(id)}`)
      .then((d) => {
        if (detailSeqRef.current === seq) setDetail(d);
      })
      .catch((e) => {
        if (detailSeqRef.current === seq && !options?.preserveMsg) setMsg(e.message);
      });
  };

  const act = async (orderId: string, body: Record<string, unknown>) => {
    if (busy) return false;
    setBusy(true);
    setMsg("");
    try {
      const res = (await post(`/api/admin/orders/${orderId}`, body)) as Record<string, unknown>;
      if (res.outcome === "failed") {
        const reasonText =
          typeof res.providerMessage === "string" && res.providerMessage ? ` (${res.providerMessage})` : "";
        setMsg(`Refund ditolak Midtrans${reasonText}.`);
      } else if (res.outcome === "unknown") {
        setMsg(
          "Status refund di Midtrans belum pasti (timeout/error). Periksa status di Midtrans sebelum mencoba ulang."
        );
      } else if (res.result === "amount_mismatch") {
        setMsg(
          "Peringatan: Nominal pembayaran di Midtrans tidak sesuai dengan order (amount_mismatch). Order ditandai untuk review."
        );
      } else {
        setMsg(`Berhasil: ${JSON.stringify(res)}`);
      }
      reload();
      await open(orderId, { preserveMsg: true });
      return true;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Gagal.");
      reload();
      await open(orderId, { preserveMsg: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const doRefund = (o: OrderRow) => {
    if (busy) return;
    setModalError(null);
    setPaymentModal({ kind: "refund", order: o, reason: "", amount: "", revokeBenefit: true });
  };

  const handleConfirmPaymentModal = async () => {
    if (!paymentModal || busy) return;
    setModalError(null);

    if (paymentModal.kind === "refund") {
      const trimmedReason = paymentModal.reason.trim();
      if (trimmedReason.length < 5) {
        setModalError("Alasan refund wajib diisi minimal 5 karakter.");
        return;
      }
      const trimmedAmount = paymentModal.amount.trim();
      if (trimmedAmount && (!/^\d+$/.test(trimmedAmount) || Number(trimmedAmount) < 1)) {
        setModalError("Nominal refund harus berupa angka bulat minimal 1 tanpa pemisah.");
        return;
      }
      const ok = await act(paymentModal.order.id, {
        action: "refund",
        reason: trimmedReason,
        revokeBenefit: paymentModal.revokeBenefit,
        ...(trimmedAmount ? { amountIdr: Number(trimmedAmount) } : {}),
      });
      if (ok) setPaymentModal(null);
      return;
    }

    if (paymentModal.kind === "resolve_review") {
      const note = paymentModal.note.trim();
      if (!note) {
        setModalError("Catatan penyelesaian peninjauan wajib diisi.");
        return;
      }
      const ok = await act(paymentModal.orderId, { action: "resolve_review", note });
      if (ok) setPaymentModal(null);
      return;
    }

    if (paymentModal.kind === "confirm_manual_refund") {
      const ref = paymentModal.providerRef.trim();
      if (!ref) {
        setModalError("Referensi refund dari dashboard Midtrans wajib diisi.");
        return;
      }
      const ok = await act(paymentModal.orderId, {
        action: "confirm_manual_refund",
        refundId: paymentModal.refundId,
        providerRef: ref,
      });
      if (ok) setPaymentModal(null);
      return;
    }

    if (paymentModal.kind === "reject_refund") {
      const note = paymentModal.note.trim();
      if (!note) {
        setModalError("Alasan penolakan/pembatalan wajib diisi.");
        return;
      }
      const ok = await act(paymentModal.orderId, {
        action: "reject_refund",
        refundId: paymentModal.refundId,
        note,
      });
      if (ok) setPaymentModal(null);
      return;
    }

    if (paymentModal.kind === "revoke_access") {
      setBusy(true);
      try {
        await post("/api/admin/entitlements", {
          userId: paymentModal.access.userId,
          note: paymentModal.note.trim(),
        }, "DELETE");
        setMsg("Akses dicabut.");
        setPaymentModal(null);
        reload();
      } catch (e) {
        setModalError(e instanceof Error ? e.message : "Gagal mencabut akses.");
      } finally {
        setBusy(false);
      }
    }
  };

  if (isAuthLoading || user?.role !== "admin") {
    return <main className="p-6 text-sm text-[#6F7580]">Memuat…</main>;
  }

  return (
    <main className="p-6 flex flex-col gap-5 text-sm">
      <h1 className="text-xl font-bold text-[#29374A]">Pembayaran & Akses Posting</h1>
      {fetchError && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-red-700 break-all">{fetchError}</p>}
      {msg && <p role="status" className="rounded-md border border-[#E4DCCF] bg-white p-2 break-all">{msg}</p>}

      <div className="flex gap-2">
        {(["order", "akses"] as const).map((t) => (
          <button key={t} onClick={() => { detailSeqRef.current++; setDetail(null); setFetchError(""); setTab(t); }} className={`rounded-md px-3 py-1.5 font-semibold ${tab === t ? "bg-[#244777] text-white" : "bg-white border border-[#E4DCCF]"}`}>
            {t === "order" ? "Order & Pemantauan" : "Akses Posting"}
          </button>
        ))}
      </div>

      {tab === "order" && (
        <>
          {summary && (
            <section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {[
                [`Pendapatan bersih ${summary.windowDays} hr`, rupiah(summary.revenueIdr)],
                ["Konversi order → bayar", summary.conversionRate === null ? "-" : `${Math.round(summary.conversionRate * 100)}%`],
                ["Perlu ditinjau", String(summary.needsReview)],
                ["Refund diproses", String(summary.pendingRefunds)],
                ["Webhook tertunda >10 mnt", String(summary.webhooksUnprocessed)],
                ["Email perlu review / gagal", `${summary.emailNeedsReview} / ${summary.emailDead}`],
                ["Order gagal/kedaluwarsa", String((summary.ordersByStatus.failed ?? 0) + (summary.ordersByStatus.expired ?? 0))],
                ["Event diarsipkan / promosi aktif", `${summary.archivedEvents} / ${summary.activePromotions}`],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-[#E4DCCF] bg-white p-3">
                  <p className="text-xs text-[#6F7580]">{label}</p>
                  <p className="text-lg font-bold">{value}</p>
                </div>
              ))}
            </section>
          )}
          {summary && summary.lastRuns.length > 0 && (
            <p className="text-xs text-[#6F7580]">
              Cron terakhir:{" "}
              {summary.lastRuns.map((r) => `${r.jobName} ${r.status} (${fmt(r.startedAt)})${r.error ? " – " + r.error : ""}`).join(" · ")}
            </p>
          )}

          <section className="flex flex-wrap gap-2 items-center">
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-md border border-[#E4DCCF] bg-white px-2 py-1.5">
              <option value="">Semua status</option>
              {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={reviewOnly} onChange={(e) => setReviewOnly(e.target.checked)} /> Perlu ditinjau
            </label>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari email / nama / ID order" className="rounded-md border border-[#E4DCCF] bg-white px-2 py-1.5 w-64" />
            <button onClick={reload} className="rounded-md border border-[#E4DCCF] bg-white px-3 py-1.5">Muat ulang</button>
          </section>

          <div className="overflow-x-auto rounded-lg border border-[#E4DCCF] bg-white">
            <table className="w-full text-left">
              <thead className="bg-[#F7F4EE] text-xs uppercase text-[#6F7580]">
                <tr><th className="p-2">Waktu</th><th>Pengguna</th><th>Produk</th><th>Nominal</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className={`border-t border-[#E4DCCF] ${o.needsReview ? "bg-amber-50" : ""}`}>
                    <td className="p-2">{fmt(o.createdAt)}</td>
                    <td>{o.userName}<span className="block text-xs text-[#6F7580]">{o.userEmail}</span></td>
                    <td>{o.productName}</td>
                    <td>{rupiah(o.amountIdr)}{o.refundedIdr > 0 && <span className="block text-xs">refund {rupiah(o.refundedIdr)}</span>}</td>
                    <td>{o.status}{o.needsReview && <span className="block text-xs text-amber-800">⚠ {o.reviewReason}</span>}{o.pendingRefund && <span className="block text-xs">refund diproses</span>}</td>
                    <td><button onClick={() => open(o.id)} className="underline">Detail</button></td>
                  </tr>
                ))}
                {orders.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-[#6F7580]">Tidak ada order.</td></tr>}
              </tbody>
            </table>
          </div>

          {detail && (
            <section className="rounded-lg border border-[#E4DCCF] bg-white p-4 flex flex-col gap-3">
              <div className="flex justify-between gap-2">
                <div>
                  <h2 className="font-bold">Order {detail.order.id}</h2>
                  <p>{detail.order.productName} · {rupiah(detail.order.amountIdr)} · {detail.order.status} · {detail.order.userEmail}</p>
                </div>
                <button onClick={() => { detailSeqRef.current++; setDetail(null); }} className="underline">Tutup</button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button disabled={busy} onClick={() => act(detail.order.id, { action: "sync" })} className="rounded-md border px-3 py-1.5 disabled:opacity-50">Sinkronkan dgn Midtrans</button>
                {["paid", "paid_late", "refund_pending", "partially_refunded"].includes(detail.order.status) && !detail.order.pendingRefund && (
                  <button disabled={busy} onClick={() => doRefund(detail.order)} className="rounded-md bg-red-700 text-white px-3 py-1.5 disabled:opacity-50">Refund…</button>
                )}
                {detail.order.needsReview && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      setModalError(null);
                      setPaymentModal({ kind: "resolve_review", orderId: detail.order.id, note: "" });
                    }}
                    className="rounded-md border px-3 py-1.5 disabled:opacity-50"
                  >
                    Tandai selesai ditinjau
                  </button>
                )}
              </div>

              <div>
                <h3 className="font-semibold">Refund</h3>
                {detail.refunds.length === 0 ? <p className="text-[#6F7580]">Belum ada.</p> : (
                  <ul className="flex flex-col gap-1.5">
                    {detail.refunds.map((r) => (
                      <li key={r.id} className="rounded border border-[#E4DCCF] p-2">
                        {rupiah(r.amount_idr)} · <strong>{r.status}</strong> ({r.method}) · {r.reason}
                        {r.failure_reason && <span className="block text-xs text-red-700">{r.failure_reason}</span>}
                        {r.status === "pending" && (
                          <span className="flex flex-wrap gap-2 mt-1">
                            <button disabled={busy} className="underline disabled:opacity-50" onClick={() => act(detail.order.id, { action: "retry_refund", refundId: r.id })}>Coba kirim ulang ke Midtrans</button>
                            <button disabled={busy} className="underline disabled:opacity-50" onClick={() => {
                              setModalError(null);
                              setPaymentModal({ kind: "confirm_manual_refund", orderId: detail.order.id, refundId: r.id, providerRef: "" });
                            }}>Konfirmasi refund manual</button>
                            <button disabled={busy} className="underline disabled:opacity-50" onClick={() => {
                              setModalError(null);
                              setPaymentModal({ kind: "reject_refund", orderId: detail.order.id, refundId: r.id, note: "" });
                            }}>Batalkan permintaan</button>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="grid gap-4 md:grid-cols-3 text-xs">
                <div><h3 className="font-semibold text-sm">Riwayat status</h3>{detail.history.map((h, i) => <p key={i}>{fmt(h.created_at)}: {h.from_status ?? "∅"} → {h.to_status} ({h.reason})</p>)}</div>
                <div><h3 className="font-semibold text-sm">Transaksi provider</h3>{detail.attempts.map((a) => <p key={a.provider_transaction_id}>{a.provider_transaction_id}: {a.provider_status} {a.payment_type ?? ""}</p>)}</div>
                <div><h3 className="font-semibold text-sm">Audit admin</h3>{detail.audit.map((a, i) => <p key={i}>{fmt(a.created_at)}: {a.action}</p>)}</div>
              </div>
            </section>
          )}
        </>
      )}

      {tab === "akses" && (
        <>
          <section className="rounded-lg border border-[#E4DCCF] bg-white p-4 flex flex-wrap gap-2 items-end">
            <label className="flex flex-col gap-1">Pengguna
              <select value={grantUser} onChange={(e) => setGrantUser(e.target.value)} className="rounded-md border px-2 py-1.5 w-72">
                <option value="">Pilih pengguna…</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">Hari (1–366)
              <input type="number" min={1} max={366} value={grantDays} onChange={(e) => setGrantDays(Number(e.target.value))} className="rounded-md border px-2 py-1.5 w-24" />
            </label>
            <label className="flex flex-col gap-1">Catatan
              <input value={grantNote} onChange={(e) => setGrantNote(e.target.value)} className="rounded-md border px-2 py-1.5 w-64" />
            </label>
            <button
              disabled={!grantUser || busy}
              onClick={() => {
                if (busy) return;
                if (!Number.isInteger(grantDays) || grantDays < 1 || grantDays > 366) {
                  setMsg("Durasi akses harus bilangan bulat antara 1 hingga 366 hari.");
                  return;
                }
                setBusy(true);
                void post("/api/admin/entitlements", { userId: grantUser, days: grantDays, note: grantNote.trim() })
                  .then(() => { setMsg("Akses diberikan."); reload(); })
                  .catch((e) => setMsg(e.message))
                  .finally(() => setBusy(false));
              }}
              className="rounded-md bg-[#244777] text-white px-3 py-1.5 disabled:opacity-50"
            >
              Beri akses
            </button>
          </section>
          <div className="overflow-x-auto rounded-lg border border-[#E4DCCF] bg-white">
            <table className="w-full text-left">
              <thead className="bg-[#F7F4EE] text-xs uppercase text-[#6F7580]"><tr><th className="p-2">Pengguna</th><th>Sumber</th><th>Berakhir</th><th /></tr></thead>
              <tbody>
                {active.map((a) => (
                  <tr key={a.userId} className="border-t border-[#E4DCCF]">
                    <td className="p-2">{a.name}<span className="block text-xs text-[#6F7580]">{a.email}</span></td>
                    <td>{a.source}</td>
                    <td>{fmt(a.expiresAt)}</td>
                    <td>
                      <button disabled={busy} className="underline text-red-700 disabled:opacity-50" onClick={() => {
                        if (busy) return;
                        setModalError(null);
                        setPaymentModal({ kind: "revoke_access", access: a, note: "" });
                      }}>Cabut</button>
                    </td>
                  </tr>
                ))}
                {active.length === 0 && <tr><td colSpan={4} className="p-4 text-center text-[#6F7580]">Tidak ada akses aktif.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Pop-up Konfirmasi & Input Aksi Pembayaran / Akses */}
      <ConfirmDialog
        open={Boolean(paymentModal)}
        onClose={() => {
          setPaymentModal(null);
          setModalError(null);
        }}
        onConfirm={handleConfirmPaymentModal}
        variant={
          paymentModal?.kind === "refund" ||
          paymentModal?.kind === "reject_refund" ||
          paymentModal?.kind === "revoke_access"
            ? "danger"
            : paymentModal?.kind === "confirm_manual_refund"
            ? "warning"
            : "primary"
        }
        title={
          paymentModal?.kind === "refund"
            ? "Proses Refund Pembayaran"
            : paymentModal?.kind === "resolve_review"
            ? "Selesaikan Peninjauan Order"
            : paymentModal?.kind === "confirm_manual_refund"
            ? "Konfirmasi Refund Manual"
            : paymentModal?.kind === "reject_refund"
            ? "Batalkan Permintaan Refund"
            : paymentModal?.kind === "revoke_access"
            ? "Cabut Akses Posting?"
            : ""
        }
        description={
          paymentModal?.kind === "refund"
            ? "Masukkan alasan audit dan nominal refund. Kosongkan nominal untuk mengembalikan sisa pembayaran penuh."
            : paymentModal?.kind === "resolve_review"
            ? "Catat hasil peninjauan agar order dapat ditandai selesai ditinjau."
            : paymentModal?.kind === "confirm_manual_refund"
            ? "Masukkan nomor referensi refund dari dashboard Midtrans."
            : paymentModal?.kind === "reject_refund"
            ? "Permintaan refund yang dibatalkan tidak akan diproses ke Midtrans."
            : paymentModal?.kind === "revoke_access"
            ? "Pengguna tidak lagi memiliki akses posting aktif setelah pencabutan ini."
            : undefined
        }
        subject={
          paymentModal?.kind === "refund"
            ? {
                label: `Order #${paymentModal.order.id}`,
                title: `${paymentModal.order.productName} · ${rupiah(paymentModal.order.amountIdr)}`,
                subtitle: `Sudah direfund: ${rupiah(paymentModal.order.refundedIdr)} · ${paymentModal.order.userEmail}`,
              }
            : paymentModal?.kind === "revoke_access"
            ? {
                label: paymentModal.access.source,
                title: paymentModal.access.name,
                subtitle: paymentModal.access.email,
              }
            : undefined
        }
        warningText={
          paymentModal?.kind === "refund"
            ? "Refund akan dikirim ke Midtrans dan tidak dapat dibatalkan setelah dikonfirmasi."
            : paymentModal?.kind === "confirm_manual_refund"
            ? "Pastikan refund benar-benar sudah diproses di dashboard Midtrans sebelum melanjutkan."
            : undefined
        }
        errorMessage={modalError}
        confirmLabel={
          paymentModal?.kind === "refund"
            ? "Kirim Refund"
            : paymentModal?.kind === "resolve_review"
            ? "Simpan & Tandai Selesai"
            : paymentModal?.kind === "confirm_manual_refund"
            ? "Konfirmasi Manual"
            : paymentModal?.kind === "reject_refund"
            ? "Batalkan Refund"
            : "Ya, Cabut Akses"
        }
        cancelLabel="Batal"
        isLoading={busy}
        loadingLabel="Memproses..."
      >
        {paymentModal?.kind === "refund" && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-bold text-[#29374A]">
                Alasan refund * <span className="font-normal text-[#6F7580]">(min. 5 karakter)</span>
              </label>
              <textarea
                rows={2}
                value={paymentModal.reason}
                onChange={(e) => setPaymentModal({ ...paymentModal, reason: e.target.value })}
                placeholder="Contoh: Permintaan pembatalan dari penyelenggara..."
                className="w-full px-3 py-2 text-xs bg-[#F7F4EE] border border-[#E4DCCF] rounded-lg focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E]"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-xs font-bold text-[#29374A]">
                Nominal refund (Rp) <span className="font-normal text-[#6F7580]">(opsional)</span>
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={paymentModal.amount}
                onChange={(e) => setPaymentModal({ ...paymentModal, amount: e.target.value })}
                placeholder={`Kosongkan untuk sisa penuh (${rupiah(Math.max(0, paymentModal.order.amountIdr - paymentModal.order.refundedIdr))})`}
                className="w-full px-3 py-2 text-xs bg-[#F7F4EE] border border-[#E4DCCF] rounded-lg focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E]"
              />
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#29374A] cursor-pointer select-none pt-0.5">
              <input
                type="checkbox"
                checked={paymentModal.revokeBenefit}
                onChange={(e) => setPaymentModal({ ...paymentModal, revokeBenefit: e.target.checked })}
                className="mt-0.5 rounded border-[#E4DCCF] text-[#244777]"
              />
              <span>Cabut manfaat (akses posting/promosi) jika refund penuh</span>
            </label>
          </div>
        )}

        {paymentModal?.kind === "resolve_review" && (
          <div className="flex flex-col gap-1">
            <label className="text-xs font-bold text-[#29374A]">Catatan penyelesaian peninjauan *</label>
            <textarea
              rows={3}
              value={paymentModal.note}
              onChange={(e) => setPaymentModal({ ...paymentModal, note: e.target.value })}
              placeholder="Tuliskan hasil verifikasi atau tindak lanjut..."
              className="w-full px-3 py-2 text-xs bg-[#F7F4EE] border border-[#E4DCCF] rounded-lg focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E]"
            />
          </div>
        )}

        {paymentModal?.kind === "confirm_manual_refund" && (
          <div className="flex flex-col gap-1">
            <label className="text-xs font-bold text-[#29374A]">Referensi refund Midtrans *</label>
            <input
              type="text"
              value={paymentModal.providerRef}
              onChange={(e) => setPaymentModal({ ...paymentModal, providerRef: e.target.value })}
              placeholder="Masukkan ID/referensi refund dari Midtrans..."
              className="w-full px-3 py-2 text-xs bg-[#F7F4EE] border border-[#E4DCCF] rounded-lg focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E]"
            />
          </div>
        )}

        {paymentModal?.kind === "reject_refund" && (
          <div className="flex flex-col gap-1">
            <label className="text-xs font-bold text-[#29374A]">Alasan pembatalan *</label>
            <textarea
              rows={3}
              value={paymentModal.note}
              onChange={(e) => setPaymentModal({ ...paymentModal, note: e.target.value })}
              placeholder="Jelaskan alasan menolak atau membatalkan permintaan refund..."
              className="w-full px-3 py-2 text-xs bg-[#F7F4EE] border border-[#E4DCCF] rounded-lg focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E]"
            />
          </div>
        )}

        {paymentModal?.kind === "revoke_access" && (
          <div className="flex flex-col gap-1">
            <label className="text-xs font-bold text-[#29374A]">
              Alasan mencabut akses <span className="font-normal text-[#6F7580]">(opsional)</span>
            </label>
            <textarea
              rows={2}
              value={paymentModal.note}
              onChange={(e) => setPaymentModal({ ...paymentModal, note: e.target.value })}
              placeholder="Tuliskan alasan pencabutan akses untuk catatan audit..."
              className="w-full px-3 py-2 text-xs bg-[#F7F4EE] border border-[#E4DCCF] rounded-lg focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E]"
            />
          </div>
        )}
      </ConfirmDialog>
    </main>
  );
}

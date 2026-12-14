import { NextRequest, NextResponse } from "next/server";
import { connection } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { getAdminOrderDetail } from "@/lib/monetization/admin-orders";
import { isUuid, syncOrderWithProvider } from "@/lib/monetization/orders";
import {
  RefundError,
  createRefundRequest,
  executeRefund,
  finalizeRefund,
  rejectRefund,
  resolveReview,
} from "@/lib/monetization/refunds";
import { checkRateLimit, createRateLimitErrorResponse } from "@/lib/rate-limit";

type RouteContext = { params: Promise<{ id: string }> };

function fail(error: unknown, label: string) {
  const authError = authErrorResponse(error);
  if (authError) return NextResponse.json({ error: authError.error }, { status: authError.status });
  if (error instanceof RefundError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error(`[${label}]:`, error);
  return NextResponse.json({ error: "Gagal memproses permintaan." }, { status: 500 });
}

export async function GET(_request: NextRequest, { params }: RouteContext) {
  await connection();
  try {
    await requireAdmin();
    const detail = await getAdminOrderDetail((await params).id);
    if (!detail) return NextResponse.json({ error: "Order tidak ditemukan." }, { status: 404 });
    return NextResponse.json(detail, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error, "API_ADMIN_ORDER_DETAIL_ERROR");
  }
}

/**
 * POST /api/admin/orders/[id]
 *  { action: "refund", amountIdr?, reason, revokeBenefit? }  buat + kirim refund ke Midtrans
 *  { action: "retry_refund", refundId }                     ulangi refund yang hasilnya tidak diketahui
 *  { action: "confirm_manual_refund", refundId, providerRef } refund sudah diproses manual di dashboard Midtrans
 *  { action: "reject_refund", refundId, note }
 *  { action: "resolve_review", note }
 *  { action: "sync" }                                       sinkronkan dengan Status API
 */
export async function POST(request: NextRequest, { params }: RouteContext) {
  try {
    const admin = await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: "Order tidak ditemukan." }, { status: 404 });

    const limit = await checkRateLimit(`admin-order-action:${admin.id}`, 30, 60_000);
    if (!limit.success) return createRateLimitErrorResponse(limit);

    const body = await request.json().catch(() => null);
    const action = body?.action;
    const text = (v: unknown, max = 500) => (typeof v === "string" ? v.slice(0, max) : "");

    switch (action) {
      case "refund": {
        const amount = body.amountIdr;
        if (amount !== undefined && (!Number.isInteger(amount) || amount < 1)) {
          return NextResponse.json({ error: "Nominal refund tidak valid." }, { status: 400 });
        }
        const refundId = await createRefundRequest({
          orderId: id,
          actorId: admin.id,
          amountIdr: amount ?? null,
          reason: text(body.reason),
          revokeBenefit: body.revokeBenefit === true,
        });
        try {
          const outcome = await executeRefund(refundId, admin.id, id);
          return NextResponse.json({ refundId, outcome });
        } catch (err) {
          if (err instanceof RefundError) {
            return NextResponse.json({ error: err.message, refundId }, { status: err.status });
          }
          throw err;
        }
      }
      case "retry_refund": {
        if (!isUuid(body.refundId)) return NextResponse.json({ error: "refundId tidak valid." }, { status: 400 });
        return NextResponse.json({ outcome: await executeRefund(body.refundId, admin.id, id) });
      }
      case "confirm_manual_refund": {
        const ref = text(body.providerRef, 128).trim();
        if (!isUuid(body.refundId) || ref.length < 3) {
          return NextResponse.json({ error: "refundId dan referensi provider wajib diisi." }, { status: 400 });
        }
        await finalizeRefund(body.refundId, admin.id, ref, "manual", id);
        return NextResponse.json({ ok: true });
      }
      case "reject_refund": {
        if (!isUuid(body.refundId)) return NextResponse.json({ error: "refundId tidak valid." }, { status: 400 });
        await rejectRefund(body.refundId, admin.id, text(body.note), id);
        return NextResponse.json({ ok: true });
      }
      case "resolve_review": {
        await resolveReview(id, admin.id, text(body.note));
        return NextResponse.json({ ok: true });
      }
      case "sync": {
        return NextResponse.json({ result: await syncOrderWithProvider(id) });
      }
      default:
        return NextResponse.json({ error: "Aksi tidak dikenal." }, { status: 400 });
    }
  } catch (error) {
    return fail(error, "API_ADMIN_ORDER_ACTION_ERROR");
  }
}

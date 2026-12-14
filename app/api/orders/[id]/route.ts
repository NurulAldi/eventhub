import { NextRequest, NextResponse } from "next/server";
import { connection } from "next/server";
import { authErrorResponse, requireUser } from "@/lib/auth";
import { isAutomatedPaymentActive } from "@/lib/monetization/config";
import {
  getOrderRow,
  orderToView,
  syncOrderWithProvider,
} from "@/lib/monetization/orders";
import { isMidtransConfigured } from "@/lib/payments/midtrans";
import { checkRateLimit, createRateLimitErrorResponse } from "@/lib/rate-limit";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * GET /api/orders/[id]?sync=1
 * sync=1 menyinkronkan status dari Status API Midtrans (berguna setelah redirect
 * atau saat webhook belum sampai, mis. development lokal). Manfaat tetap hanya
 * diberikan oleh logika server yang sama dengan webhook.
 */
export async function GET(request: NextRequest, { params }: RouteContext) {
  await connection();
  try {
    const user = await requireUser();
    const { id } = await params;

    let row = await getOrderRow(id);
    if (!row || (row.user_id !== user.id && user.role !== "admin")) {
      return NextResponse.json({ error: "Order tidak ditemukan." }, { status: 404 });
    }

    const wantsSync = request.nextUrl.searchParams.get("sync") === "1";
    if (
      wantsSync &&
      row.user_id === user.id &&
      isAutomatedPaymentActive() &&
      isMidtransConfigured() &&
      ["pending", "expired"].includes(row.status)
    ) {
      const limit = await checkRateLimit(`order-sync:${user.id}`, 20, 60_000);
      if (!limit.success) return createRateLimitErrorResponse(limit);
      try {
        await syncOrderWithProvider(row.id);
        row = (await getOrderRow(id)) ?? row;
      } catch (error) {
        console.error("[API_ORDER_SYNC_ERROR]:", error);
      }
    }

    return NextResponse.json(
      { order: orderToView(row) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const authError = authErrorResponse(error);
    if (authError) return NextResponse.json({ error: authError.error }, { status: authError.status });
    console.error("[API_GET_ORDER_ERROR]:", error);
    return NextResponse.json({ error: "Gagal mengambil order." }, { status: 500 });
  }
}

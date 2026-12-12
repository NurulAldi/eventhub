import { NextRequest, NextResponse } from "next/server";
import { connection } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { getPaymentSummary, listAdminOrders } from "@/lib/monetization/admin-orders";
import { ORDER_STATUSES } from "@/lib/monetization/order-state";

/** GET /api/admin/orders?status=&review=1&q=&summary=1 */
export async function GET(request: NextRequest) {
  await connection();
  try {
    await requireAdmin();
    const sp = request.nextUrl.searchParams;
    const status = sp.get("status") ?? undefined;
    if (status && !(ORDER_STATUSES as readonly string[]).includes(status)) {
      return NextResponse.json({ error: "Status tidak valid." }, { status: 400 });
    }
    const [orders, summary] = await Promise.all([
      listAdminOrders({ status, review: sp.get("review") === "1", q: sp.get("q") ?? undefined }),
      sp.get("summary") === "1" ? getPaymentSummary() : Promise.resolve(null),
    ]);
    return NextResponse.json({ orders, summary }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const authError = authErrorResponse(error);
    if (authError) return NextResponse.json({ error: authError.error }, { status: authError.status });
    console.error("[API_ADMIN_ORDERS_ERROR]:", error);
    return NextResponse.json({ error: "Gagal memuat order." }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { connection } from "next/server";
import { authErrorResponse, requireUser } from "@/lib/auth";
import { listUserOrders } from "@/lib/monetization/orders";

/** GET /api/orders — riwayat order milik user yang login. */
export async function GET() {
  await connection();
  try {
    const user = await requireUser();
    return NextResponse.json(
      { orders: await listUserOrders(user.id) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const authError = authErrorResponse(error);
    if (authError) return NextResponse.json({ error: authError.error }, { status: authError.status });
    console.error("[API_LIST_ORDERS_ERROR]:", error);
    return NextResponse.json({ error: "Gagal mengambil riwayat order." }, { status: 500 });
  }
}

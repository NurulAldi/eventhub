import { NextRequest, NextResponse } from "next/server";
import { connection } from "next/server";
import { authErrorResponse, requireUser } from "@/lib/auth";
import { getPromotionOffer } from "@/lib/monetization/promotions";

type RouteContext = { params: Promise<{ id: string }> };

/** GET /api/events/[id]/promotion — kelayakan, kapasitas, dan pilihan Pin/Featured. */
export async function GET(_request: NextRequest, { params }: RouteContext) {
  await connection();
  try {
    const user = await requireUser();
    const { id } = await params;
    const offer = await getPromotionOffer(user.id, id);
    if (!offer) return NextResponse.json({ error: "Event tidak ditemukan." }, { status: 404 });
    return NextResponse.json(offer, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const authError = authErrorResponse(error);
    if (authError) return NextResponse.json({ error: authError.error }, { status: authError.status });
    console.error("[API_EVENT_PROMOTION_ERROR]:", error);
    return NextResponse.json({ error: "Gagal memuat opsi promosi." }, { status: 500 });
  }
}

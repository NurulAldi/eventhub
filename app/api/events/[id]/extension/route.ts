import { NextRequest, NextResponse } from "next/server";
import { connection } from "next/server";
import { authErrorResponse, requireUser } from "@/lib/auth";
import { getExtensionOffer } from "@/lib/monetization/extension-offer";

type RouteContext = { params: Promise<{ id: string }> };

/** GET /api/events/[id]/extension — kelayakan & pilihan perpanjangan untuk pemilik event. */
export async function GET(_request: NextRequest, { params }: RouteContext) {
  await connection();
  try {
    const user = await requireUser();
    const { id } = await params;
    const offer = await getExtensionOffer(user.id, id);
    if (!offer) return NextResponse.json({ error: "Event tidak ditemukan." }, { status: 404 });
    return NextResponse.json(offer, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const authError = authErrorResponse(error);
    if (authError) return NextResponse.json({ error: authError.error }, { status: authError.status });
    console.error("[API_EVENT_EXTENSION_ERROR]:", error);
    return NextResponse.json({ error: "Gagal memuat opsi perpanjangan." }, { status: 500 });
  }
}

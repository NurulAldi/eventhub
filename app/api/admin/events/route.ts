import { NextResponse } from "next/server";
import { connection } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { getAdminEvents } from "@/lib/services/event-service";

export async function GET() {
  await connection();
  try {
    await requireAdmin();
    const events = await getAdminEvents();
    return NextResponse.json(events, {
      status: 200,
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (error) {
    console.error("[API_ADMIN_EVENTS_ERROR]:", error);
    const authError = authErrorResponse(error);
    if (authError) {
      return NextResponse.json({ error: authError.error }, { status: authError.status });
    }
    return NextResponse.json(
      { error: "Gagal mengambil daftar event admin." },
      { status: 500 }
    );
  }
}

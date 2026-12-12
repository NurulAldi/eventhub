import { NextRequest, NextResponse } from "next/server";
import { processMidtransNotification } from "@/lib/monetization/orders";
import { MidtransConfigError } from "@/lib/payments/midtrans";

/**
 * Webhook Midtrans (publik, tanpa sesi). Keamanan: verifikasi signature, lalu status
 * diverifikasi ulang lewat Status API. Duplikat dijawab 200 tanpa efek ganda.
 * Kegagalan sementara dijawab 5xx agar Midtrans mencoba lagi.
 */
export async function POST(request: NextRequest) {
  const payload = await request.json().catch(() => null);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json({ error: "Payload tidak valid." }, { status: 400 });
  }

  try {
    const result = await processMidtransNotification(payload as Record<string, unknown>);
    if (result.kind === "invalid_signature") {
      console.warn("[MIDTRANS_WEBHOOK] signature tidak valid ditolak.");
      return NextResponse.json({ error: "Signature tidak valid." }, { status: 401 });
    }
    return NextResponse.json({ ok: true, result: result.kind });
  } catch (error) {
    console.error("[MIDTRANS_WEBHOOK_ERROR]:", error);
    const status = error instanceof MidtransConfigError ? 503 : 500;
    return NextResponse.json({ error: "Notifikasi gagal diproses." }, { status });
  }
}

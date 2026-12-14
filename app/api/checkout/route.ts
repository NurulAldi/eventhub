import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireUser } from "@/lib/auth";
import {
  isAutomatedPaymentActive,
  PAYMENT_ACTIVATION_MESSAGE,
} from "@/lib/monetization/config";
import { CheckoutError, createCheckoutOrder } from "@/lib/monetization/orders";
import {
  isMidtransConfigured,
  MidtransConfigError,
  validateMidtransConfiguration,
} from "@/lib/payments/midtrans";
import { checkRateLimit, createRateLimitErrorResponse } from "@/lib/rate-limit";

/** POST /api/checkout { sku, eventId? } — nominal selalu dari database, bukan dari browser. */
export async function POST(request: NextRequest) {
  try {
    const user = await requireUser();
    if (user.role !== "user") {
      return NextResponse.json(
        { error: "Pembelian hanya untuk akun pengguna." },
        { status: 403 }
      );
    }
    if (!isAutomatedPaymentActive()) {
      return NextResponse.json(
        { error: PAYMENT_ACTIVATION_MESSAGE, code: "PAYMENT_ACTIVATION_IN_PROGRESS" },
        { status: 503 }
      );
    }
    if (!isMidtransConfigured()) {
      return NextResponse.json({ error: "Pembayaran belum dikonfigurasi." }, { status: 503 });
    }
    try {
      validateMidtransConfiguration();
    } catch (error) {
      if (error instanceof MidtransConfigError) {
        return NextResponse.json({ error: error.message }, { status: 503 });
      }
      throw error;
    }

    const limit = await checkRateLimit(`checkout:${user.id}`, 10, 60_000);
    if (!limit.success) return createRateLimitErrorResponse(limit);

    const body = await request.json().catch(() => null);
    const sku = body?.sku;
    if (typeof sku !== "string" || !/^[a-z0-9_]{1,64}$/.test(sku)) {
      return NextResponse.json({ error: "SKU tidak valid." }, { status: 400 });
    }
    const eventId = body?.eventId;
    if (eventId !== undefined && (typeof eventId !== "string" || eventId.length > 64)) {
      return NextResponse.json({ error: "eventId tidak valid." }, { status: 400 });
    }
    const idempotencyKey = request.headers.get("idempotency-key");
    if (idempotencyKey && idempotencyKey.length > 100) {
      return NextResponse.json({ error: "Idempotency-Key terlalu panjang." }, { status: 400 });
    }

    const appUrl = process.env.APP_URL?.replace(/\/$/, "");
    const { order, reused } = await createCheckoutOrder({
      user,
      sku,
      eventId,
      idempotencyKey,
      finishBaseUrl: appUrl || undefined,
    });
    return NextResponse.json({ order, reused }, { status: reused ? 200 : 201 });
  } catch (error) {
    const authError = authErrorResponse(error);
    if (authError) return NextResponse.json({ error: authError.error }, { status: authError.status });
    if (error instanceof CheckoutError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[API_CHECKOUT_ERROR]:", error);
    return NextResponse.json({ error: "Gagal membuat order." }, { status: 500 });
  }
}

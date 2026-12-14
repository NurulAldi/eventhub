import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runEventLifecycleJob } from "@/lib/event-lifecycle-jobs";
import { query } from "@/lib/db";
import { reconcileRecentOrders } from "@/lib/monetization/orders";
import { releaseStalePromotions } from "@/lib/monetization/promotions";
import { deliverDuePaymentEmails } from "@/lib/monetization/payment-emails";
import { isAutomatedPaymentActive } from "@/lib/monetization/config";
import { isMidtransConfigured } from "@/lib/payments/midtrans";

/** Rekonsiliasi pembayaran; kegagalannya tidak boleh menutupi hasil job lifecycle. */
async function runPaymentReconcile() {
  if (!isAutomatedPaymentActive() || !isMidtransConfigured()) return { skipped: true };
  const [run] = await query<{ id: string }>(
    "INSERT INTO cron_job_runs (job_name, status) VALUES ('payment_reconcile', 'running') RETURNING id"
  );
  try {
    const result = await reconcileRecentOrders();
    await query(
      "UPDATE cron_job_runs SET status = 'succeeded', completed_at = CURRENT_TIMESTAMP, result = $2 WHERE id = $1",
      [run.id, result]
    );
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await query(
      "UPDATE cron_job_runs SET status = 'failed', completed_at = CURRENT_TIMESTAMP, error = $2 WHERE id = $1",
      [run.id, message]
    );
    console.error("[CRON_PAYMENT_RECONCILE_ERROR]:", error);
    return { error: "Rekonsiliasi pembayaran gagal. Periksa cron_job_runs." };
  }
}

function isAuthorized(request: Request, secret: string): boolean {
  const authorization = request.headers.get("authorization") || "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(authorization);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET belum dikonfigurasi." },
      { status: 503 }
    );
  }
  if (!isAuthorized(request, secret)) {
    return NextResponse.json({ error: "Tidak diizinkan." }, { status: 401 });
  }

  let paymentReconcile: unknown = null;
  let lifecycleResult: Awaited<ReturnType<typeof runEventLifecycleJob>> | null = null;
  let lifecycleError: unknown = null;

  try {
    paymentReconcile = await runPaymentReconcile();
  } catch (error) {
    paymentReconcile = { error: "Rekonsiliasi pembayaran gagal. Periksa cron_job_runs." };
    console.error("[CRON_PAYMENT_RECONCILE_ERROR]:", error);
  }

  try {
    lifecycleResult = await runEventLifecycleJob();
  } catch (error) {
    lifecycleError = lifecycleError ?? error;
    console.error("[CRON_EVENT_LIFECYCLE_ERROR]:", error);
  }

  await releaseStalePromotions().catch((e) => console.error("[CRON_PROMOTION_EXPIRE_ERROR]:", e));
  const paymentEmails = await deliverDuePaymentEmails().catch((e) => {
    console.error("[CRON_PAYMENT_EMAIL_ERROR]:", e);
    return { error: "Pengiriman email pembayaran gagal." };
  });

  if (lifecycleError) {
    return NextResponse.json(
      { error: "Job event lifecycle gagal. Periksa audit cron_job_runs.", paymentReconcile, paymentEmails },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json({ ...lifecycleResult, paymentReconcile, paymentEmails }, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}

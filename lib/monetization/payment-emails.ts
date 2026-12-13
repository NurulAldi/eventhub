import type { PoolClient } from "pg";
import { query, queryOne } from "@/lib/db";
import { EmailDeliveryError } from "@/lib/email-monetization";

export type PaymentEmailType = "payment_success" | "payment_late" | "refund_confirmed" | "payment_review";

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 10;
const BATCH = 10;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

const rupiah = (v: number) => `Rp${v.toLocaleString("id-ID")}`;

interface OutboxRow {
  id: string;
  order_id: string;
  email_type: PaymentEmailType;
  recipient_email: string;
  recipient_name: string;
  data: Record<string, unknown>;
  attempt_count: number;
}

/**
 * Jadwalkan email dalam transaksi pemanggil (outbox). Unik per (order, tipe) sehingga
 * webhook ganda tidak mengirim email ganda. Pengiriman terjadi setelah commit.
 */
export async function enqueuePaymentEmail(
  client: PoolClient,
  orderId: string,
  type: PaymentEmailType,
  extra: Record<string, unknown> = {}
): Promise<void> {
  const dedupeKey =
    type === "refund_confirmed" && typeof extra.refundId === "string" && extra.refundId
      ? `refund_confirmed:${extra.refundId}`
      : type;
  await client.query(
    `INSERT INTO payment_email_outbox (order_id, email_type, dedupe_key, recipient_email, recipient_name, data)
     SELECT o.id, $2, $3, u.email, u.name,
            jsonb_build_object('productName', o.product_snapshot->>'name',
                               'amountIdr', o.amount_idr,
                               'kind', o.product_snapshot->>'kind') || $4::jsonb
       FROM orders o JOIN users u ON u.id = o.user_id
      WHERE o.id = $1
     ON CONFLICT (order_id, dedupe_key) DO NOTHING`,
    [orderId, type, dedupeKey, JSON.stringify(extra)]
  );
}

function render(row: OutboxRow, appOrigin: string, supportEmail: string | undefined) {
  const name = escapeHtml(row.recipient_name);
  const product = escapeHtml(String(row.data.productName ?? "produk EventHub"));
  const amount = rupiah(Number(row.data.amountIdr ?? 0));
  const support = supportEmail
    ? `Jika ada pertanyaan, hubungi ${escapeHtml(supportEmail)} dan sertakan ID order ${row.order_id}.`
    : `Sertakan ID order ${row.order_id} jika menghubungi dukungan.`;
  const link = new URL("/langganan", appOrigin).toString();

  switch (row.email_type) {
    case "payment_success":
      return {
        subject: "Pembayaran EventHub berhasil",
        body: `<p>Halo ${name},</p><p>Pembayaran <strong>${product}</strong> sebesar ${amount} telah kami terima dan manfaatnya sudah aktif.</p><p>Akses posting bukan verifikasi identitas; setiap pengajuan event tetap ditinjau admin. Riwayat: <a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p><p>${support}</p>`,
      };
    case "payment_late":
      return {
        subject: "Pembayaran EventHub diterima setelah batas waktu",
        body: `<p>Halo ${name},</p><p>Pembayaran <strong>${product}</strong> (${amount}) diterima setelah batas waktu order, sehingga manfaat tidak diaktifkan. Kami akan memproses refund penuh setelah ditinjau.</p><p>${support}</p>`,
      };
    case "refund_confirmed":
      return {
        subject: "Refund EventHub telah dikonfirmasi",
        body: `<p>Halo ${name},</p><p>Refund sebesar ${rupiah(Number(row.data.refundAmountIdr ?? 0))} untuk <strong>${product}</strong> telah dikonfirmasi oleh penyedia pembayaran. Dana dapat membutuhkan beberapa hari kerja untuk masuk.</p><p>${support}</p>`,
      };
    case "payment_review":
      return {
        subject: "Pembayaran EventHub sedang kami tinjau",
        body: `<p>Halo ${name},</p><p>Pembayaran <strong>${product}</strong> (${amount}) sedang ditinjau tim kami. Kami akan menghubungi Anda sesuai hasil peninjauan.</p><p>${support}</p>`,
      };
  }
}

async function sendViaResend(row: OutboxRow): Promise<string> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const appUrl = process.env.APP_URL;
  if (!apiKey || !from || !appUrl) {
    throw new EmailDeliveryError("RESEND_API_KEY, EMAIL_FROM, dan APP_URL wajib dikonfigurasi.", "retry");
  }
  let origin: string;
  try {
    origin = new URL(appUrl).origin;
  } catch {
    throw new EmailDeliveryError("APP_URL tidak valid.", "permanent");
  }
  const { subject, body } = render(row, origin, process.env.SUPPORT_EMAIL);

  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `payment-email-${row.id}`,
      },
      body: JSON.stringify({ from, to: [row.recipient_email], subject, html: body }),
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
  } catch {
    throw new EmailDeliveryError("Hasil pengiriman tidak diketahui karena koneksi terputus.", "unknown");
  }
  if (response.status === 429) throw new EmailDeliveryError("Resend membatasi laju pengiriman.", "retry");
  if (response.status === 409) throw new EmailDeliveryError("Konflik idempotency Resend.", "unknown");
  if (!response.ok) {
    throw new EmailDeliveryError(
      `Resend menolak pengiriman (HTTP ${response.status}).`,
      response.status >= 500 ? "unknown" : "permanent"
    );
  }
  const result = (await response.json().catch(() => ({}))) as { id?: unknown };
  if (typeof result.id !== "string" || !result.id) {
    throw new EmailDeliveryError("Resend tidak mengembalikan ID pesan.", "unknown");
  }
  return result.id;
}

function retryDelayMs(attempt: number): number {
  return Math.min(6 * 60 * 60 * 1000, 5 * 60 * 1000 * 2 ** (attempt - 1));
}

export interface PaymentEmailRunResult {
  sent: number;
  retried: number;
  needsReview: number;
  dead: number;
}

/**
 * Kirim email jatuh tempo. Dipanggil segera setelah commit (best-effort) dan oleh cron.
 * Hasil ambigu (jaringan/5xx/409) menjadi needs_review agar tidak mengirim ganda.
 */
export async function deliverDuePaymentEmails(): Promise<PaymentEmailRunResult> {
  // Email yang terkunci terlalu lama: hasil pengiriman tidak diketahui.
  await query(
    `UPDATE payment_email_outbox SET status = 'needs_review', locked_until = NULL,
            last_error = 'Lock pengiriman habis; hasil pengiriman tidak diketahui.',
            updated_at = CURRENT_TIMESTAMP
      WHERE status = 'sending' AND locked_until <= CURRENT_TIMESTAMP`
  );
  const claimed = await query<OutboxRow>(
    `WITH due AS (
       SELECT id FROM payment_email_outbox
        WHERE status IN ('pending', 'retry') AND available_at <= CURRENT_TIMESTAMP
        ORDER BY available_at, id LIMIT $1 FOR UPDATE SKIP LOCKED
     )
     UPDATE payment_email_outbox o
        SET status = 'sending', attempt_count = attempt_count + 1,
            locked_until = CURRENT_TIMESTAMP + ($2 * INTERVAL '1 minute'),
            updated_at = CURRENT_TIMESTAMP
       FROM due WHERE o.id = due.id
     RETURNING o.id, o.order_id, o.email_type, o.recipient_email, o.recipient_name, o.data, o.attempt_count`,
    [BATCH, LOCK_MINUTES]
  );

  const result: PaymentEmailRunResult = { sent: 0, retried: 0, needsReview: 0, dead: 0 };
  for (const row of claimed) {
    try {
      const messageId = await sendViaResend(row);
      await query(
        `UPDATE payment_email_outbox SET status = 'sent', provider_message_id = $2, sent_at = CURRENT_TIMESTAMP,
                locked_until = NULL, last_error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [row.id, messageId]
      );
      result.sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const disposition = error instanceof EmailDeliveryError ? error.disposition : "unknown";
      let status: "retry" | "dead" | "needs_review";
      if (disposition === "retry") status = row.attempt_count >= MAX_ATTEMPTS ? "dead" : "retry";
      else if (disposition === "permanent") status = "dead";
      else status = "needs_review";
      await query(
        `UPDATE payment_email_outbox
            SET status = $2, last_error = $3, locked_until = NULL,
                available_at = CURRENT_TIMESTAMP + ($4 * INTERVAL '1 millisecond'),
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $1`,
        [row.id, status, message.slice(0, 500), retryDelayMs(row.attempt_count)]
      );
      if (status === "retry") result.retried += 1;
      else if (status === "dead") result.dead += 1;
      else result.needsReview += 1;
    }
  }
  return result;
}

/** Aman dipanggil setelah commit: tidak pernah melempar ke alur pembayaran. */
export async function tryDeliverPaymentEmails(): Promise<void> {
  try {
    await deliverDuePaymentEmails();
  } catch (error) {
    console.error("[PAYMENT_EMAIL_DELIVERY_ERROR]:", error);
  }
}

export async function countPaymentEmailProblems(): Promise<{ needsReview: number; dead: number }> {
  const row = await queryOne<{ nr: string; dead: string }>(
    `SELECT COUNT(*) FILTER (WHERE status = 'needs_review')::text AS nr,
            COUNT(*) FILTER (WHERE status = 'dead')::text AS dead
       FROM payment_email_outbox`
  );
  return { needsReview: Number(row?.nr ?? 0), dead: Number(row?.dead ?? 0) };
}

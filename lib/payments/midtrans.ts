import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Klien Midtrans minimal (Snap + Status API) tanpa SDK.
 * Server Key hanya dibaca di server dan tidak pernah dikirim ke browser.
 */

export class MidtransConfigError extends Error {}
export class MidtransApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function isProduction(): boolean {
  return process.env.MIDTRANS_IS_PRODUCTION === "true";
}

function getServerKey(): string {
  const key = process.env.MIDTRANS_SERVER_KEY;
  if (!key) throw new MidtransConfigError("MIDTRANS_SERVER_KEY belum dikonfigurasi.");
  return key;
}

export function isMidtransConfigured(): boolean {
  return Boolean(process.env.MIDTRANS_SERVER_KEY);
}

function authHeader(): string {
  return `Basic ${Buffer.from(`${getServerKey()}:`).toString("base64")}`;
}

const SNAP_BASE = () =>
  isProduction() ? "https://app.midtrans.com" : "https://app.sandbox.midtrans.com";
const API_BASE = () =>
  isProduction() ? "https://api.midtrans.com" : "https://api.sandbox.midtrans.com";

/** Signature notifikasi: SHA512(order_id + status_code + gross_amount + ServerKey). */
export function computeNotificationSignature(
  orderId: string,
  statusCode: string,
  grossAmount: string,
  serverKey: string
): string {
  return createHash("sha512").update(`${orderId}${statusCode}${grossAmount}${serverKey}`).digest("hex");
}

export function verifyNotificationSignature(
  payload: { order_id?: unknown; status_code?: unknown; gross_amount?: unknown; signature_key?: unknown },
  serverKey: string | undefined = process.env.MIDTRANS_SERVER_KEY
): boolean {
  const { order_id, status_code, gross_amount, signature_key } = payload;
  const fieldTypes = {
    order_id: typeof order_id,
    status_code: typeof status_code,
    gross_amount: typeof gross_amount,
    signature_key: typeof signature_key,
  };
  if (!serverKey) {
    console.log("[MIDTRANS_WEBHOOK_SIGNATURE_DEBUG]", {
      hasServerKey: false,
      isSandboxServerKey: false,
      fieldTypes,
      received: signature_key,
      expected: null,
    });
    throw new MidtransConfigError("MIDTRANS_SERVER_KEY belum dikonfigurasi.");
  }

  if (
    typeof order_id !== "string" ||
    typeof status_code !== "string" ||
    typeof gross_amount !== "string" ||
    typeof signature_key !== "string"
  ) {
    console.log("[MIDTRANS_WEBHOOK_SIGNATURE_DEBUG]", {
      hasServerKey: Boolean(serverKey),
      isSandboxServerKey: serverKey.startsWith("SB-Mid-server-"),
      fieldTypes,
      received: signature_key,
      expected: null,
    });
    return false;
  }

  const expectedSignature = computeNotificationSignature(order_id, status_code, gross_amount, serverKey);
  console.log("[MIDTRANS_WEBHOOK_SIGNATURE_DEBUG]", {
    hasServerKey: Boolean(serverKey),
    isSandboxServerKey: serverKey.startsWith("SB-Mid-server-"),
    fieldTypes,
    received: signature_key,
    expected: expectedSignature,
  });

  const expected = Buffer.from(expectedSignature);
  const received = Buffer.from(signature_key);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export interface SnapTransactionInput {
  orderId: string;
  grossAmount: number;
  itemName: string;
  expiresInMinutes: number;
  customer: { name: string; email: string };
  finishUrl?: string;
}

export interface SnapTransaction {
  token: string;
  redirectUrl: string;
}

export async function createSnapTransaction(input: SnapTransactionInput): Promise<SnapTransaction> {
  const response = await fetch(`${SNAP_BASE()}/snap/v1/transactions`, {
    method: "POST",
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      transaction_details: { order_id: input.orderId, gross_amount: input.grossAmount },
      item_details: [
        { id: input.orderId.slice(0, 50), price: input.grossAmount, quantity: 1, name: input.itemName.slice(0, 50) },
      ],
      customer_details: { first_name: input.customer.name.slice(0, 50), email: input.customer.email },
      expiry: { unit: "minutes", duration: input.expiresInMinutes },
      callbacks: input.finishUrl ? { finish: input.finishUrl } : undefined,
    }),
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.token || !data.redirect_url) {
    throw new MidtransApiError(
      `Midtrans Snap gagal: ${(data.error_messages ?? []).join("; ") || response.status}`,
      response.status
    );
  }
  return { token: data.token, redirectUrl: data.redirect_url };
}

export interface MidtransStatus {
  order_id: string;
  transaction_id: string;
  transaction_status: string;
  fraud_status?: string;
  status_code: string;
  gross_amount: string;
  currency?: string;
  payment_type?: string;
  transaction_time?: string;
  settlement_time?: string;
}

/** Status API: sumber otoritatif untuk status, nominal, dan waktu bayar. */
export async function fetchTransactionStatus(orderId: string): Promise<MidtransStatus | null> {
  const response = await fetch(`${API_BASE()}/v2/${encodeURIComponent(orderId)}/status`, {
    headers: { Authorization: authHeader(), Accept: "application/json" },
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  // Midtrans mengembalikan HTTP 200 dengan status_code "404" bila transaksi belum ada.
  if (response.status === 404 || String(data.status_code) === "404") return null;
  if (!response.ok || !data.transaction_status) {
    throw new MidtransApiError(`Midtrans Status API gagal (${response.status}).`, response.status);
  }
  return data as MidtransStatus;
}

/**
 * Midtrans mengirim waktu "YYYY-MM-DD HH:mm:ss" dalam WIB (GMT+7).
 */
export function parseMidtransTime(value?: string | null): Date | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(value.trim());
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}+07:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function getPaidAt(status: MidtransStatus): Date | null {
  return parseMidtransTime(status.settlement_time) ?? parseMidtransTime(status.transaction_time);
}

export interface MidtransRefundResult {
  ok: boolean;
  refundId: string | null;
  message: string;
}

/**
 * Refund via API Midtrans. Tidak semua metode pembayaran mendukung refund API
 * (mis. sebagian transfer bank); jika ditolak, admin memprosesnya lewat dashboard
 * Midtrans lalu menandai refund sebagai dikonfirmasi manual.
 * `refundKey` membuat permintaan idempoten di sisi Midtrans.
 */
export async function requestMidtransRefund(input: {
  orderId: string;
  amount: number;
  reason: string;
  refundKey: string;
}): Promise<MidtransRefundResult> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE()}/v2/${encodeURIComponent(input.orderId)}/refund`, {
      method: "POST",
      headers: { Authorization: authHeader(), "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        refund_key: input.refundKey,
        amount: input.amount,
        reason: input.reason.slice(0, 200),
      }),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    return { ok: false, refundId: null, message: "Koneksi ke Midtrans terputus; status refund tidak diketahui." };
  }
  const data = await response.json().catch(() => ({}));
  const code = String(data.status_code ?? response.status);
  if (code === "200") {
    return {
      ok: true,
      refundId: data.refund_chargeback_id != null ? String(data.refund_chargeback_id) : input.refundKey,
      message: data.status_message ?? "OK",
    };
  }
  return { ok: false, refundId: null, message: `Midtrans ${code}: ${data.status_message ?? "refund ditolak"}` };
}

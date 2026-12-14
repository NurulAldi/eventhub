import type { PoolClient } from "pg";
import { getPool, query, queryOne } from "@/lib/db";
import { DAY_MS, isAutomatedPaymentActive } from "@/lib/monetization/config";
import { grantPostingAccess } from "@/lib/monetization/entitlements";
import { enqueuePaymentEmail, tryDeliverPaymentEmails } from "@/lib/monetization/payment-emails";
import {
  PromotionError,
  PROMOTION_EVENT_COLUMNS,
  activatePromotionForOrder,
  assertCanReserve,
  cancelReservationForOrder,
  createReservation,
  toPromotable,
  type PromotionEventRow,
} from "@/lib/monetization/promotions";
import { getPromotionEligibility, promotionKindToType, type PromotionType } from "@/lib/monetization/promotion-rules";
import {
  computeExtensionWindow,
  effectiveArchiveExpiresAt,
  getExtensionEligibility,
  type ListingState,
} from "@/lib/monetization/listing";
import {
  canTransition,
  decideOutcome,
  isOrderStatus,
  type OrderStatus,
} from "@/lib/monetization/order-state";
import {
  createSnapTransaction,
  fetchTransactionStatus,
  getPaidAt,
  verifyNotificationSignature,
  type MidtransStatus,
} from "@/lib/payments/midtrans";

export const ORDER_TTL_MINUTES = 60;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export interface ProductSnapshot {
  sku: string;
  kind: string;
  name: string;
  priceIdr: number;
  durationDays: number;
}

interface OrderRow {
  id: string;
  user_id: string;
  product_id: number;
  product_snapshot: ProductSnapshot;
  amount_idr: number;
  currency: string;
  status: string;
  event_id: string | null;
  idempotency_key: string;
  provider_token: string | null;
  provider_redirect_url: string | null;
  expires_at: Date | string;
  paid_at: Date | string | null;
  needs_review: boolean;
  review_reason: string | null;
  created_at: Date | string;
}

export interface OrderView {
  id: string;
  status: OrderStatus;
  sku: string;
  kind: string;
  eventId: string | null;
  name: string;
  amountIdr: number;
  currency: string;
  expiresAt: string;
  paidAt: string | null;
  createdAt: string;
  /** Hanya ada selama order masih menunggu pembayaran. */
  redirectUrl: string | null;
  needsReview: boolean;
}

function toView(row: OrderRow): OrderView {
  const pending = row.status === "pending" && new Date(row.expires_at).getTime() > Date.now();
  return {
    id: row.id,
    status: row.status as OrderStatus,
    sku: row.product_snapshot.sku,
    kind: row.product_snapshot.kind,
    eventId: row.event_id ?? null,
    name: row.product_snapshot.name,
    amountIdr: row.amount_idr,
    currency: row.currency,
    expiresAt: new Date(row.expires_at).toISOString(),
    paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    redirectUrl: pending && isAutomatedPaymentActive() ? row.provider_redirect_url : null,
    needsReview: row.needs_review,
  };
}

/** Ubah status lewat state machine; tidak ada update status bebas. */
export async function transitionOrder(
  client: PoolClient,
  orderId: string,
  from: OrderStatus,
  to: OrderStatus,
  reason: string,
  paidAt?: Date | null
): Promise<void> {
  if (!canTransition(from, to)) {
    throw new Error(`Transisi order tidak valid: ${from} → ${to}`);
  }
  const updated = await client.query(
    `UPDATE orders
        SET status = $3, paid_at = COALESCE($4::timestamptz, paid_at), updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND status = $2`,
    [orderId, from, to, paidAt ?? null]
  );
  if (!updated.rowCount) throw new Error(`Order ${orderId} berubah saat transisi ${from} → ${to}.`);
  await client.query(
    `INSERT INTO order_status_history (order_id, from_status, to_status, reason)
     VALUES ($1, $2, $3, $4)`,
    [orderId, from, to, reason]
  );
  if (to === "failed" || to === "cancelled" || to === "expired" || to === "refund_pending") {
    await cancelReservationForOrder(client, orderId);
  }
}

/** Kedaluwarsakan order pending yang melewati batas waktu (dipanggil lazy dan oleh cron). */
export async function expireStaleOrders(userId?: string, client?: PoolClient): Promise<number> {
  const sql = `
    WITH expired AS (
      UPDATE orders
         SET status = 'expired', updated_at = CURRENT_TIMESTAMP
       WHERE status = 'pending' AND expires_at <= CURRENT_TIMESTAMP
         AND ($1::uuid IS NULL OR user_id = $1::uuid)
      RETURNING id
    )
    INSERT INTO order_status_history (order_id, from_status, to_status, reason)
    SELECT id, 'pending', 'expired', 'Batas waktu pembayaran terlampaui' FROM expired
    RETURNING order_id`;
  const result = client
    ? await client.query(sql, [userId ?? null])
    : await getPool().query(sql, [userId ?? null]);
  return result.rowCount ?? 0;
}

export class CheckoutError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

interface CheckoutInput {
  user: { id: string; name: string; email: string };
  sku: string;
  idempotencyKey?: string | null;
  finishUrl?: string;
  finishBaseUrl?: string;
  /** Wajib untuk produk listing_extension; diabaikan untuk akses posting. */
  eventId?: string | null;
}

interface ListingEventRow {
  id: string;
  created_by: string | null;
  event_type: string | null;
  status: string;
  event_ends_at: Date | string | null;
  listing_expires_at: Date | string | null;
  archive_expires_at: Date | string | null;
  archived_at: Date | string | null;
}

function toListingState(row: ListingEventRow): ListingState {
  const d = (v: Date | string | null) => (v ? new Date(v) : null);
  return {
    eventType: row.event_type,
    status: row.status,
    eventEndsAt: d(row.event_ends_at),
    listingExpiresAt: d(row.listing_expires_at),
    archiveExpiresAt: d(row.archive_expires_at),
    archivedAt: d(row.archived_at),
  };
}

const LISTING_EVENT_COLUMNS = `id, created_by, event_type, status, event_ends_at,
  listing_expires_at, archive_expires_at, archived_at`;

export async function createCheckoutOrder(
  input: CheckoutInput
): Promise<{ order: OrderView; reused: boolean }> {
  const client = await getPool().connect();
  let orderId: string;
  let orderCreatedAt: Date;
  let snapshot: ProductSnapshot;
  let resolvedEventId: string | null = null;
  let effectiveTtlMinutes = ORDER_TTL_MINUTES;
  try {
    // Kedaluwarsakan order pending sebelum mengunci row user untuk menghindari deadlock AB-BA.
    await expireStaleOrders(input.user.id);
    await client.query("BEGIN");
    // Serialisasi checkout per user agar tidak membuat order ganda.
    await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [input.user.id]);

    const product = (
      await client.query(
        `SELECT id, sku, kind, name, price_idr, duration_days
           FROM products WHERE sku = $1 AND is_active = TRUE`,
        [input.sku]
      )
    ).rows[0];
    if (!product) throw new CheckoutError("Produk tidak ditemukan.", 404);
    if (
      product.kind !== "posting_access" &&
      product.kind !== "listing_extension" &&
      !promotionKindToType(product.kind)
    ) {
      throw new CheckoutError("Produk ini belum tersedia untuk dibeli.", 400);
    }

    const promoType: PromotionType | null = promotionKindToType(product.kind);
    let promoEvent: PromotionEventRow | null = null;
    let eventId: string | null = null;
    if (promoType) {
      if (typeof input.eventId !== "string" || !input.eventId) {
        throw new CheckoutError("eventId wajib untuk promosi.", 400);
      }
      promoEvent =
        (
          await client.query<PromotionEventRow>(
            `SELECT ${PROMOTION_EVENT_COLUMNS} FROM events WHERE id = $1`,
            [input.eventId]
          )
        ).rows[0] ?? null;
      if (!promoEvent || promoEvent.created_by !== input.user.id) {
        throw new CheckoutError("Event tidak ditemukan.", 404);
      }
      const promotable = toPromotable(promoEvent);
      const eligibility = getPromotionEligibility(promotable, product.duration_days, new Date());
      if (!eligibility.eligible) {
        throw new CheckoutError(eligibility.message ?? "Event tidak layak untuk promosi.", 409);
      }
      if (promotable.eventEndsAt) {
        const deadlineMs = promotable.eventEndsAt.getTime() - product.duration_days * DAY_MS;
        const remainingMinutes = Math.floor((deadlineMs - Date.now()) / 60_000);
        if (remainingMinutes < 1) {
          throw new CheckoutError("Sisa waktu kelayakan promosi tidak mencukupi untuk checkout.", 409);
        }
        effectiveTtlMinutes = Math.min(ORDER_TTL_MINUTES, remainingMinutes);
      }
      eventId = promoEvent.id;
    }
    if (product.kind === "listing_extension") {
      if (typeof input.eventId !== "string" || !input.eventId) {
        throw new CheckoutError("eventId wajib untuk perpanjangan masa tampil.", 400);
      }
      const event = (
        await client.query<ListingEventRow>(
          `SELECT ${LISTING_EVENT_COLUMNS} FROM events WHERE id = $1 FOR SHARE`,
          [input.eventId]
        )
      ).rows[0];
      // 404 yang sama untuk event milik orang lain agar keberadaannya tidak bocor.
      if (!event || event.created_by !== input.user.id) {
        throw new CheckoutError("Event tidak ditemukan.", 404);
      }
      const listingState = toListingState(event);
      const eligibility = getExtensionEligibility(listingState, new Date());
      if (!eligibility.eligible) {
        throw new CheckoutError(eligibility.message ?? "Event tidak dapat diperpanjang.", 409);
      }
      const archiveDeadline = effectiveArchiveExpiresAt(listingState);
      if (archiveDeadline) {
        const remainingMinutes = Math.floor((archiveDeadline.getTime() - Date.now()) / 60_000);
        if (remainingMinutes < 1) {
          throw new CheckoutError("Sisa masa tenggang perpanjangan tidak mencukupi untuk checkout.", 409);
        }
        effectiveTtlMinutes = Math.min(ORDER_TTL_MINUTES, remainingMinutes);
      }
      eventId = event.id;
    }

    const key = input.idempotencyKey?.trim();
    if (key) {
      const existing = (
        await client.query<OrderRow>(
          "SELECT * FROM orders WHERE user_id = $1 AND idempotency_key = $2",
          [input.user.id, key]
        )
      ).rows[0];
      if (existing) {
        await client.query("COMMIT");
        if (existing.product_id !== product.id || existing.event_id !== eventId) {
          throw new CheckoutError("Idempotency-Key sudah digunakan untuk produk atau event lain.", 409);
        }
        if (existing.status === "pending" && !existing.provider_redirect_url) {
          throw new CheckoutError("Checkout sedang diproses, coba lagi sebentar.", 409);
        }
        return { order: toView(existing), reused: true };
      }
    }

    const pending = (
      await client.query<OrderRow>(
        `SELECT * FROM orders
          WHERE user_id = $1 AND product_id = $2 AND status = 'pending'
            AND event_id IS NOT DISTINCT FROM $3
            AND expires_at > CURRENT_TIMESTAMP
          ORDER BY created_at DESC LIMIT 1`,
        [input.user.id, product.id, eventId]
      )
    ).rows[0];
    if (pending) {
      await client.query("COMMIT");
      if (!pending.provider_redirect_url) {
        throw new CheckoutError("Checkout sedang diproses, coba lagi sebentar.", 409);
      }
      return { order: toView(pending), reused: true };
    }

    // Kapasitas & kelayakan dicek (dengan advisory lock) sebelum order dibuat / uang diminta.
    if (promoType && promoEvent) {
      try {
        await assertCanReserve(client, promoEvent, promoType, product.duration_days);
      } catch (error) {
        if (error instanceof PromotionError) throw new CheckoutError(error.message, error.status);
        throw error;
      }
    }

    snapshot = {
      sku: product.sku,
      kind: product.kind,
      name: product.name,
      priceIdr: product.price_idr,
      durationDays: product.duration_days,
    };
    const inserted = await client.query<{ id: string; created_at: Date }>(
      `INSERT INTO orders
         (user_id, product_id, product_snapshot, amount_idr, currency, idempotency_key, event_id, expires_at)
       VALUES ($1, $2, $3::jsonb, $4, 'IDR', $5, $7,
               CURRENT_TIMESTAMP + ($6 * INTERVAL '1 minute'))
       RETURNING id, created_at`,
      [
        input.user.id,
        product.id,
        JSON.stringify(snapshot),
        product.price_idr,
        key || `auto:${crypto.randomUUID()}`,
        effectiveTtlMinutes,
        eventId,
      ]
    );
    orderId = inserted.rows[0].id;
    orderCreatedAt = new Date(inserted.rows[0].created_at);
    resolvedEventId = eventId;
    await client.query(
      `INSERT INTO order_status_history (order_id, from_status, to_status, reason)
       VALUES ($1, NULL, 'pending', 'Order dibuat')`,
      [orderId]
    );
    if (promoType && promoEvent) {
      await createReservation(client, {
        eventId: promoEvent.id,
        orderId,
        type: promoType,
        category: promoEvent.category,
        durationDays: product.duration_days,
      });
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  // Panggilan jaringan ke provider dilakukan di luar transaksi database.
  const resolvedFinishUrl =
    input.finishUrl ??
    (input.finishBaseUrl
      ? `${input.finishBaseUrl}${
          snapshot.kind === "posting_access"
            ? "/langganan"
            : snapshot.kind === "listing_extension"
              ? `/perpanjang/${encodeURIComponent(resolvedEventId ?? "")}`
              : `/promosi/${encodeURIComponent(resolvedEventId ?? "")}`
        }`
      : undefined);
  try {
    const snap = await createSnapTransaction({
      orderId,
      grossAmount: snapshot.priceIdr,
      itemName: snapshot.name,
      expiresInMinutes: effectiveTtlMinutes,
      startTime: orderCreatedAt,
      customer: { name: input.user.name, email: input.user.email },
      finishUrl: resolvedFinishUrl,
    });
    await query(
      `UPDATE orders SET provider_token = $2, provider_redirect_url = $3, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1`,
      [orderId, snap.token, snap.redirectUrl]
    );
  } catch (error) {
    const failClient = await getPool().connect();
    try {
      await failClient.query("BEGIN");
      await transitionOrder(
        failClient,
        orderId,
        "pending",
        "cancelled",
        "Gagal membuat transaksi di provider"
      );
      await failClient.query(
        `UPDATE orders SET idempotency_key = $2, updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 AND provider_token IS NULL`,
        [orderId, `failed:${orderId}`]
      );
      await failClient.query("COMMIT");
    } catch {
      await failClient.query("ROLLBACK").catch(() => undefined);
    } finally {
      failClient.release();
    }
    console.error("[CHECKOUT_PROVIDER_ERROR]:", error);
    throw new CheckoutError("Gagal menghubungi penyedia pembayaran. Silakan coba lagi.", 502);
  }

  const row = await queryOne<OrderRow>("SELECT * FROM orders WHERE id = $1", [orderId]);
  return { order: toView(row as OrderRow), reused: false };
}

/** Ambil order milik user (atau admin) dengan expiry lazy. */
export async function getOrderRow(orderId: string): Promise<OrderRow | null> {
  if (!isUuid(orderId)) return null;
  await expireStaleOrders();
  return queryOne<OrderRow>("SELECT * FROM orders WHERE id = $1", [orderId]);
}

export function orderToView(row: OrderRow): OrderView {
  return toView(row);
}

export async function listUserOrders(userId: string, limit = 20): Promise<OrderView[]> {
  await expireStaleOrders(userId);
  const rows = await query<OrderRow>(
    "SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2",
    [userId, Math.min(Math.max(limit, 1), 100)]
  );
  return rows.map(toView);
}

export type ApplyResult =
  | "no_order"
  | "amount_mismatch"
  | "no_change"
  | "transitioned"
  | "review";

/**
 * Terapkan status otoritatif provider ke order. Satu transaksi:
 * kunci order, catat attempt, ubah status, berikan manfaat, audit.
 * Aman dipanggil berulang (idempoten).
 */
export async function applyProviderStatus(status: MidtransStatus): Promise<ApplyResult> {
  if (!isUuid(status.order_id)) return "no_order";

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const order = (
      await client.query<OrderRow>("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [status.order_id])
    ).rows[0];
    if (!order || !isOrderStatus(order.status)) {
      await client.query("ROLLBACK");
      return "no_order";
    }

    const grossAmount = Number(status.gross_amount);
    const currencyOk = !status.currency || status.currency === order.currency.trim();
    if (!Number.isFinite(grossAmount) || grossAmount !== order.amount_idr || !currencyOk) {
      await client.query(
        `UPDATE orders SET needs_review = TRUE, updated_at = CURRENT_TIMESTAMP,
                review_reason = $2 WHERE id = $1`,
        [
          order.id,
          `Nominal/mata uang tidak cocok: provider ${status.gross_amount} ${status.currency ?? ""}, order ${order.amount_idr} ${order.currency}`,
        ]
      );
      await client.query("COMMIT");
      return "amount_mismatch";
    }

    await client.query(
      `INSERT INTO payment_attempts
         (order_id, provider, provider_transaction_id, provider_status, payment_type, payload)
       VALUES ($1, 'midtrans', $2, $3, $4, $5::jsonb)
       ON CONFLICT (provider, provider_transaction_id) DO UPDATE
         SET provider_status = EXCLUDED.provider_status,
             payload = EXCLUDED.payload,
             updated_at = CURRENT_TIMESTAMP`,
      [
        order.id,
        status.transaction_id,
        status.transaction_status,
        status.payment_type ?? null,
        JSON.stringify(status),
      ]
    );

    const current = order.status as OrderStatus;
    const outcome = decideOutcome({
      currentStatus: current,
      providerStatus: status.transaction_status,
      fraudStatus: status.fraud_status,
      paidAt: getPaidAt(status),
      expiresAt: new Date(order.expires_at),
    });

    let needsReview = outcome.needsReview;
    if (needsReview && status.transaction_status === "partial_refund") {
      const confirmedRow = (
        await client.query<{ total: string; cnt: string }>(
          "SELECT COALESCE(SUM(amount_idr), 0)::text AS total, COUNT(*)::text AS cnt FROM refunds WHERE order_id = $1 AND status = 'confirmed'",
          [order.id]
        )
      ).rows[0];
      const confirmedTotal = Number(confirmedRow?.total ?? 0);
      const confirmedCount = Number(confirmedRow?.cnt ?? 0);
      const providerRefundTotal =
        status.refund_amount != null
          ? Number(status.refund_amount)
          : Array.isArray(status.refunds) && status.refunds.length > 0
            ? status.refunds.reduce((sum, item) => sum + Number(item.refund_amount ?? 0), 0)
            : null;
      const matchesConfirmedRefund =
        confirmedCount > 0 &&
        confirmedTotal > 0 &&
        (providerRefundTotal != null && Number.isFinite(providerRefundTotal)
          ? providerRefundTotal === confirmedTotal
          : confirmedTotal < order.amount_idr);
      if (matchesConfirmedRefund) {
        needsReview = undefined;
      }
    }

    if (needsReview) {
      await client.query(
        `UPDATE orders SET needs_review = TRUE, review_reason = $2, updated_at = CURRENT_TIMESTAMP
          WHERE id = $1`,
        [order.id, needsReview]
      );
    }

    if (outcome.target) {
      await transitionOrder(
        client,
        order.id,
        current,
        outcome.target,
        `Provider: ${status.transaction_status}`,
        outcome.target === "paid" || outcome.target === "paid_late" ? getPaidAt(status) : null
      );
      if (outcome.grantBenefit) {
        await fulfillOrder(client, { ...order, status: outcome.target }, getPaidAt(status) ?? new Date());
      }
      // Email dijadwalkan di outbox pada transaksi yang sama; dikirim setelah commit.
      const finalStatus = (
        await client.query<{ status: string }>("SELECT status FROM orders WHERE id = $1", [order.id])
      ).rows[0]?.status;
      if (outcome.target === "paid" && finalStatus === "paid") {
        await enqueuePaymentEmail(client, order.id, "payment_success");
      } else if (outcome.target === "paid" && finalStatus === "refund_pending") {
        await enqueuePaymentEmail(client, order.id, "payment_review");
      } else if (outcome.target === "paid_late") {
        await enqueuePaymentEmail(client, order.id, "payment_late");
      }
    }

    await client.query("COMMIT");
    if (outcome.target) {
      await tryDeliverPaymentEmails();
      return "transitioned";
    }
    return needsReview ? "review" : "no_change";
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Berikan manfaat produk tepat satu kali per (order, benefit_type). */
async function fulfillOrder(client: PoolClient, order: OrderRow, paidAt: Date): Promise<void> {
  const snapshot = order.product_snapshot;
  if (snapshot.kind === "listing_extension") {
    await fulfillListingExtension(client, order, paidAt);
    return;
  }
  if (snapshot.kind === "category_pin" || snapshot.kind === "featured") {
    await fulfillPromotion(client, order, paidAt);
    return;
  }
  if (snapshot.kind !== "posting_access") {
    await client.query(
      `UPDATE orders SET needs_review = TRUE, review_reason = $2 WHERE id = $1`,
      [order.id, `Fulfillment untuk produk ${snapshot.kind} belum diimplementasikan.`]
    );
    return;
  }

  const claimed = await client.query(
    `INSERT INTO order_fulfillments (order_id, benefit_type) VALUES ($1, 'posting_access')
     ON CONFLICT (order_id, benefit_type) DO NOTHING RETURNING order_id`,
    [order.id]
  );
  if (!claimed.rowCount) return; // sudah diberikan

  const grant = await grantPostingAccess(
    {
      userId: order.user_id,
      days: snapshot.durationDays,
      source: "purchase",
      orderId: order.id,
      note: `Pembelian ${snapshot.sku}`,
    },
    client
  );
  await client.query(
    "UPDATE order_fulfillments SET reference_id = $3 WHERE order_id = $1 AND benefit_type = $2",
    [order.id, "posting_access", grant.entitlementId]
  );
}

/**
 * Aktifkan Pin/Featured sejak waktu bayar. Jika slot sudah penuh atau event tidak lagi
 * layak saat callback tiba, manfaat tidak diberikan dan order masuk refund_pending.
 */
async function fulfillPromotion(client: PoolClient, order: OrderRow, paidAt: Date): Promise<void> {
  const claimed = await client.query(
    `INSERT INTO order_fulfillments (order_id, benefit_type, reference_id)
     VALUES ($1, 'promotion', $2)
     ON CONFLICT (order_id, benefit_type) DO NOTHING RETURNING order_id`,
    [order.id, order.event_id]
  );
  if (!claimed.rowCount) return;

  const result = await activatePromotionForOrder(client, order.id, paidAt);
  if (!result.ok) {
    // Batalkan klaim agar tidak tercatat sebagai manfaat yang sudah diberikan.
    await client.query(
      "DELETE FROM order_fulfillments WHERE order_id = $1 AND benefit_type = 'promotion'",
      [order.id]
    );
    await cancelReservationForOrder(client, order.id);
    await transitionOrder(client, order.id, "paid", "refund_pending", `Promosi tidak dapat diaktifkan: ${result.reason}`);
    await client.query(
      `UPDATE orders SET needs_review = TRUE, review_reason = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [order.id, `Promosi tidak dapat diaktifkan; refund perlu diproses. ${result.reason}`]
    );
  }
}

/**
 * Perpanjangan masa tampil: listing_expires_at dan archive_expires_at diubah atomik
 * dalam transaksi pembayaran. Status event dan pendaftaran tidak disentuh.
 * Jika event sudah tidak memenuhi syarat saat dibayar (diarsipkan/masa tenggang habis),
 * manfaat tidak diberikan dan order dialihkan ke refund_pending untuk ditinjau.
 */
async function fulfillListingExtension(
  client: PoolClient,
  order: OrderRow,
  paidAt: Date
): Promise<void> {
  const flagReview = async (reason: string) => {
    await client.query(
      `UPDATE orders SET needs_review = TRUE, review_reason = $2, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1`,
      [order.id, reason]
    );
  };

  if (!order.event_id) {
    await flagReview("Order perpanjangan tanpa event.");
    return;
  }
  const event = (
    await client.query<ListingEventRow>(
      `SELECT ${LISTING_EVENT_COLUMNS} FROM events WHERE id = $1 FOR UPDATE`,
      [order.event_id]
    )
  ).rows[0];
  const state = event ? toListingState(event) : null;
  const eligibility = state ? getExtensionEligibility(state, paidAt) : null;
  if (!event || !state || !eligibility?.eligible) {
    await transitionOrder(
      client,
      order.id,
      "paid",
      "refund_pending",
      `Event tidak memenuhi syarat perpanjangan saat dibayar: ${eligibility?.message ?? "event tidak ada"}`
    );
    await flagReview("Perpanjangan tidak dapat diberikan; refund perlu diproses.");
    return;
  }

  const claimed = await client.query(
    `INSERT INTO order_fulfillments (order_id, benefit_type, reference_id)
     VALUES ($1, 'listing_extension', $2)
     ON CONFLICT (order_id, benefit_type) DO NOTHING RETURNING order_id`,
    [order.id, event.id]
  );
  if (!claimed.rowCount) return;

  const window = computeExtensionWindow(state, paidAt, order.product_snapshot.durationDays);
  await client.query(
    `UPDATE events
        SET listing_expires_at = $2, archive_expires_at = $3, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1`,
    [event.id, window.listingExpiresAt, window.archiveExpiresAt]
  );
}

export type NotificationResult =
  | { kind: "invalid_signature" }
  | { kind: "ignored" }
  | { kind: "duplicate" }
  | { kind: "processed"; result: ApplyResult };

/**
 * Proses notifikasi webhook Midtrans. Payload tidak dipercaya: setelah signature
 * valid, status/nominal/waktu bayar diambil ulang dari Status API.
 */
export async function processMidtransNotification(
  payload: Record<string, unknown>
): Promise<NotificationResult> {
  if (!verifyNotificationSignature(payload)) return { kind: "invalid_signature" };

  const orderId = String(payload.order_id);
  if (!isUuid(orderId)) return { kind: "ignored" }; // mis. tes dari dashboard Midtrans

  let refundDedupeKey =
    payload.refund_amount != null && String(payload.refund_amount) !== ""
      ? String(payload.refund_amount)
      : "";
  if (!refundDedupeKey && Array.isArray(payload.refunds)) {
    const items = payload.refunds as Array<Record<string, unknown>>;
    const totalRefund = items.reduce((sum, item) => sum + (Number(item?.refund_amount) || 0), 0);
    refundDedupeKey = `count=${items.length},total=${totalRefund}`;
  }

  const eventId = [
    payload.transaction_id ?? orderId,
    payload.transaction_status,
    payload.status_code,
    payload.fraud_status ?? "",
    refundDedupeKey,
  ].join(":");

  const inserted = await queryOne<{ id: string }>(
    `INSERT INTO webhook_inbox (provider, provider_event_id, order_id, payload)
     VALUES ('midtrans', $1, $2, $3::jsonb)
     ON CONFLICT (provider, provider_event_id) DO NOTHING
     RETURNING id`,
    [eventId, orderId, JSON.stringify(payload)]
  );

  let inboxId = inserted?.id;
  if (!inboxId) {
    const existing = await queryOne<{ id: string; processed_at: Date | null }>(
      "SELECT id, processed_at FROM webhook_inbox WHERE provider = 'midtrans' AND provider_event_id = $1",
      [eventId]
    );
    if (existing?.processed_at) return { kind: "duplicate" };
    inboxId = existing?.id; // diterima tapi belum selesai diproses: coba lagi
  }

  const status = await fetchTransactionStatus(orderId);
  if (!status) throw new Error("Status transaksi belum tersedia di Midtrans.");

  const result = await applyProviderStatus(status);
  if (inboxId) {
    await query(
      "UPDATE webhook_inbox SET processed_at = CURRENT_TIMESTAMP, result = $2 WHERE id = $1",
      [inboxId, result]
    );
  }
  return { kind: "processed", result };
}

/** Sinkronkan satu order dengan Status API (untuk polling UI dan rekonsiliasi). */
export async function syncOrderWithProvider(orderId: string): Promise<ApplyResult | "not_found_at_provider"> {
  const status = await fetchTransactionStatus(orderId);
  if (!status) return "not_found_at_provider";
  return applyProviderStatus(status);
}

export interface ReconcileResult {
  expired: number;
  checked: number;
  changed: number;
  failed: number;
}

/**
 * Rekonsiliasi harian: kedaluwarsakan order basi lalu bandingkan order pending/expired
 * 48 jam terakhir dengan Status API. Selisih ditangani state machine / ditandai review.
 */
export async function reconcileRecentOrders(limit = 100): Promise<ReconcileResult> {
  const expired = await expireStaleOrders();
  const rows = await query<{ id: string }>(
    `SELECT id FROM orders
      WHERE status IN ('pending', 'expired') AND provider_token IS NOT NULL
        AND created_at > CURRENT_TIMESTAMP - INTERVAL '48 hours'
      ORDER BY created_at DESC LIMIT $1`,
    [limit]
  );
  const result: ReconcileResult = { expired, checked: 0, changed: 0, failed: 0 };
  for (const { id } of rows) {
    try {
      const outcome = await syncOrderWithProvider(id);
      result.checked += 1;
      if (outcome === "transitioned") result.changed += 1;
    } catch (error) {
      result.failed += 1;
      console.error("[RECONCILE_ORDER_ERROR]:", id, error);
    }
  }
  return result;
}

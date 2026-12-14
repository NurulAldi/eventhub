import type { PoolClient } from "pg";
import { getPool } from "@/lib/db";
import { rebaseFutureWindows } from "@/lib/monetization/entitlement-window";
import { transitionOrder } from "@/lib/monetization/orders";
import { enqueuePaymentEmail, tryDeliverPaymentEmails } from "@/lib/monetization/payment-emails";
import { isOrderStatus, type OrderStatus } from "@/lib/monetization/order-state";
import { planRefund } from "@/lib/monetization/refund-rules";
import { requestMidtransRefund } from "@/lib/payments/midtrans";

export class RefundError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

interface RefundRow {
  id: string;
  order_id: string;
  amount_idr: number;
  status: "pending" | "confirmed" | "rejected" | "failed";
  reason: string;
  revoke_benefit: boolean;
}

async function audit(client: PoolClient, orderId: string, actorId: string | null, action: string, detail: object) {
  await client.query(
    `INSERT INTO payment_admin_audit (order_id, actor_id, action, detail) VALUES ($1, $2, $3, $4::jsonb)`,
    [orderId, actorId, action, JSON.stringify(detail)]
  );
}

async function confirmedTotal(client: PoolClient, orderId: string): Promise<number> {
  const { rows } = await client.query<{ n: string }>(
    "SELECT COALESCE(SUM(amount_idr), 0)::text AS n FROM refunds WHERE order_id = $1 AND status = 'confirmed'",
    [orderId]
  );
  return Number(rows[0].n);
}

/** Tahap 1: catat permintaan refund (pending) setelah validasi aturan. */
export async function createRefundRequest(input: {
  orderId: string;
  actorId: string;
  amountIdr?: number | null;
  reason: string;
  revokeBenefit: boolean;
}): Promise<string> {
  const reason = input.reason.trim();
  if (reason.length < 5) throw new RefundError("Alasan refund wajib diisi (minimal 5 karakter).", 400);

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const order = (
      await client.query<{ status: string; amount_idr: number }>(
        "SELECT status, amount_idr FROM orders WHERE id = $1 FOR UPDATE",
        [input.orderId]
      )
    ).rows[0];
    if (!order || !isOrderStatus(order.status)) throw new RefundError("Order tidak ditemukan.", 404);

    const open = await client.query(
      "SELECT 1 FROM refunds WHERE order_id = $1 AND status = 'pending'",
      [input.orderId]
    );
    if (open.rowCount) throw new RefundError("Masih ada refund yang sedang diproses untuk order ini.");

    const plan = planRefund({
      orderStatus: order.status as OrderStatus,
      orderAmount: order.amount_idr,
      alreadyRefunded: await confirmedTotal(client, input.orderId),
      requested: input.amountIdr ?? null,
      allowOutOfBandRefunded: true,
    });
    if (!plan.ok) throw new RefundError(plan.error);

    const refund = await client.query<{ id: string }>(
      `INSERT INTO refunds (order_id, amount_idr, status, reason, created_by, revoke_benefit)
       VALUES ($1, $2, 'pending', $3, $4, $5) RETURNING id`,
      [input.orderId, plan.amount, reason, input.actorId, input.revokeBenefit && plan.full]
    );
    await audit(client, input.orderId, input.actorId, "refund_requested", {
      refundId: refund.rows[0].id,
      amountIdr: plan.amount,
      full: plan.full,
      revokeBenefit: input.revokeBenefit && plan.full,
      reason,
    });
    await client.query("COMMIT");
    return refund.rows[0].id;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function withRefundAdvisoryLock<T>(
  refundId: string,
  fn: (lockClient: PoolClient) => Promise<T>
): Promise<T> {
  const lockClient = await getPool().connect();
  let locked = false;
  try {
    const lockRes = await lockClient.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
      [refundId]
    );
    locked = Boolean(lockRes.rows[0]?.locked);
    if (!locked) {
      throw new RefundError("Refund ini sedang diproses oleh permintaan lain.", 409);
    }
    return await fn(lockClient);
  } finally {
    if (locked) {
      await lockClient.query("SELECT pg_advisory_unlock(hashtext($1))", [refundId]).catch(() => undefined);
    }
    lockClient.release();
  }
}

/** Tahap 2: kirim ke Midtrans. Refund baru final setelah provider mengonfirmasi. */
export async function executeRefund(
  refundId: string,
  actorId: string,
  expectedOrderId?: string
): Promise<"confirmed" | "failed" | "unknown"> {
  return withRefundAdvisoryLock(refundId, async (lockClient) => {
    const whereClause = expectedOrderId ? "WHERE id = $1 AND order_id = $2" : "WHERE id = $1";
    const params = expectedOrderId ? [refundId, expectedOrderId] : [refundId];
    const refund = (
      await lockClient.query<RefundRow>(
        `SELECT id, order_id, amount_idr, status, reason, revoke_benefit FROM refunds ${whereClause}`,
        params
      )
    ).rows[0];
    if (!refund) throw new RefundError("Refund tidak ditemukan.", 404);
    if (refund.status !== "pending") throw new RefundError("Refund ini sudah diselesaikan.");

    const order = (
      await lockClient.query<{ status: string; amount_idr: number }>(
        "SELECT status, amount_idr FROM orders WHERE id = $1",
        [refund.order_id]
      )
    ).rows[0];
    if (!order || !isOrderStatus(order.status)) {
      throw new RefundError("Order tidak ditemukan.", 404);
    }

    const plan = planRefund({
      orderStatus: order.status as OrderStatus,
      orderAmount: order.amount_idr,
      alreadyRefunded: await confirmedTotal(lockClient, refund.order_id),
      requested: refund.amount_idr,
      allowOutOfBandRefunded: false,
    });
    if (!plan.ok) {
      throw new RefundError(plan.error);
    }

    const result = await requestMidtransRefund({
      orderId: refund.order_id,
      amount: refund.amount_idr,
      reason: refund.reason,
      refundKey: refund.id, // idempotensi di sisi Midtrans
    });

    if (result.ok) {
      await finalizeRefundLocked(refund.id, actorId, result.refundId ?? refund.id, "api", refund.order_id);
      return "confirmed";
    }
    const ambiguous = Boolean(result.ambiguous) || result.message.includes("terputus");
    await lockClient.query(
      `UPDATE refunds SET failure_reason = $2, status = CASE WHEN $3 THEN status ELSE 'failed' END
        WHERE id = $1 AND status = 'pending'`,
      [refund.id, result.message.slice(0, 500), ambiguous]
    );
    await audit(lockClient, refund.order_id, actorId, ambiguous ? "refund_unknown" : "refund_failed", {
      refundId: refund.id,
      message: result.message,
    });
    return ambiguous ? "unknown" : "failed";
  });
}

/** Tandai refund dikonfirmasi (API sukses, atau admin memprosesnya manual di dashboard Midtrans). */
export async function finalizeRefund(
  refundId: string,
  actorId: string,
  providerRefundId: string,
  method: "api" | "manual",
  expectedOrderId?: string
): Promise<void> {
  await withRefundAdvisoryLock(refundId, () =>
    finalizeRefundLocked(refundId, actorId, providerRefundId, method, expectedOrderId)
  );
}

async function finalizeRefundLocked(
  refundId: string,
  actorId: string,
  providerRefundId: string,
  method: "api" | "manual",
  expectedOrderId?: string
): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const whereClause = expectedOrderId ? "WHERE id = $1 AND order_id = $2" : "WHERE id = $1";
    const params = expectedOrderId ? [refundId, expectedOrderId] : [refundId];
    const refund = (
      await client.query<RefundRow>(
        `SELECT id, order_id, amount_idr, status, reason, revoke_benefit FROM refunds ${whereClause} FOR UPDATE`,
        params
      )
    ).rows[0];
    if (!refund) throw new RefundError("Refund tidak ditemukan.", 404);
    if (refund.status === "confirmed") {
      await client.query("COMMIT");
      return; // idempoten
    }
    if (refund.status === "rejected") throw new RefundError("Refund ini sudah ditolak.");

    const order = (
      await client.query<{ status: string; amount_idr: number; user_id: string; review_reason: string | null; product_snapshot: { kind: string } }>(
        "SELECT status, amount_idr, user_id, review_reason, product_snapshot FROM orders WHERE id = $1 FOR UPDATE",
        [refund.order_id]
      )
    ).rows[0];
    if (!order || !isOrderStatus(order.status)) throw new RefundError("Order tidak ditemukan.", 404);

    const alreadyConfirmed = await confirmedTotal(client, refund.order_id);
    const remaining = order.amount_idr - alreadyConfirmed;
    if (remaining <= 0) throw new RefundError("Order sudah direfund penuh.");
    if (refund.amount_idr > remaining) {
      throw new RefundError(`Nominal melebihi sisa yang dapat direfund (${remaining}).`);
    }
    const isFull = refund.amount_idr === remaining;
    const expectedNextStatus: OrderStatus = isFull ? "refunded" : "partially_refunded";

    let plan: { ok: true; amount: number; full: boolean; nextStatus: OrderStatus };
    if (order.status === expectedNextStatus) {
      // Webhook refund dari provider sudah mengubah status order lebih dulu.
      plan = { ok: true, amount: refund.amount_idr, full: isFull, nextStatus: expectedNextStatus };
    } else {
      const planned = planRefund({
        orderStatus: order.status as OrderStatus,
        orderAmount: order.amount_idr,
        alreadyRefunded: alreadyConfirmed,
        requested: refund.amount_idr,
        allowOutOfBandRefunded: true,
      });
      if (!planned.ok) throw new RefundError(planned.error);
      plan = planned;
    }

    await client.query(
      `UPDATE refunds SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP,
              provider_refund_id = $2, method = $3, failure_reason = NULL WHERE id = $1`,
      [refund.id, providerRefundId.slice(0, 128), method]
    );
    if (order.status !== plan.nextStatus) {
      await transitionOrder(
        client,
        refund.order_id,
        order.status as OrderStatus,
        plan.nextStatus,
        `Refund ${method === "api" ? "via Midtrans" : "manual"} dikonfirmasi`
      );
    }
    const isPartialRefundReview =
      !plan.full &&
      order.status === expectedNextStatus &&
      typeof order.review_reason === "string" &&
      order.review_reason.startsWith("Refund parsial");
    if (plan.full || isPartialRefundReview) {
      await client.query("UPDATE orders SET needs_review = FALSE, review_reason = NULL WHERE id = $1", [refund.order_id]);
    }

    if (refund.revoke_benefit && plan.full) {
      const kind = order.product_snapshot.kind;
      if (kind === "posting_access") {
        await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [order.user_id]);
        const revoked = await client.query<{ id: string }>(
          `UPDATE posting_entitlements SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
            WHERE order_id = $1 AND revoked_at IS NULL RETURNING id`,
          [refund.order_id, actorId]
        );
        if (revoked.rowCount) {
          await client.query(
            `INSERT INTO entitlement_audit (user_id, entitlement_id, actor_id, action, detail)
             VALUES ($1, $2, $3, 'revoke', $4::jsonb)`,
            [order.user_id, revoked.rows[0].id, actorId, JSON.stringify({ reason: "refund", orderId: refund.order_id })]
          );

          const now = new Date();
          const remainingRows = await client.query<{
            id: string;
            starts_at: Date | string;
            expires_at: Date | string;
          }>(
            `SELECT id, starts_at, expires_at
               FROM posting_entitlements
              WHERE user_id = $1
                AND revoked_at IS NULL
                AND expires_at > $2
              ORDER BY starts_at ASC, expires_at ASC
              FOR UPDATE`,
            [order.user_id, now]
          );
          const rebased = rebaseFutureWindows(
            remainingRows.rows.map((r) => ({
              id: r.id,
              startsAt: new Date(r.starts_at),
              expiresAt: new Date(r.expires_at),
            })),
            now
          );
          for (const u of rebased) {
            await client.query(
              `UPDATE posting_entitlements SET starts_at = $2, expires_at = $3 WHERE id = $1`,
              [u.id, u.startsAt, u.expiresAt]
            );
          }
        }
      } else if (kind === "category_pin" || kind === "featured") {
        await client.query(
          `UPDATE event_promotions SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
            WHERE order_id = $1 AND status IN ('reserved', 'active')`,
          [refund.order_id]
        );
      }
      // listing_extension tidak dibalik otomatis; ditinjau manusia (lihat runbook).
    }

    await audit(client, refund.order_id, actorId, "refund_confirmed", {
      refundId: refund.id,
      amountIdr: refund.amount_idr,
      method,
      providerRefundId,
      benefitRevoked: refund.revoke_benefit && plan.full,
    });
    await enqueuePaymentEmail(client, refund.order_id, "refund_confirmed", {
      refundAmountIdr: refund.amount_idr,
      refundId: refund.id,
    });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  await tryDeliverPaymentEmails();
}

export async function rejectRefund(
  refundId: string,
  actorId: string,
  note: string,
  expectedOrderId?: string
): Promise<void> {
  await withRefundAdvisoryLock(refundId, async () => {
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      const whereClause = expectedOrderId ? "WHERE id = $1 AND order_id = $2" : "WHERE id = $1";
      const params = expectedOrderId ? [refundId, expectedOrderId] : [refundId];
      const refund = (
        await client.query<RefundRow>(`SELECT id, order_id, status FROM refunds ${whereClause} FOR UPDATE`, params)
      ).rows[0];
      if (!refund) throw new RefundError("Refund tidak ditemukan.", 404);
      if (refund.status === "confirmed") throw new RefundError("Refund sudah dikonfirmasi.");
      await client.query("UPDATE refunds SET status = 'rejected', failure_reason = $2 WHERE id = $1", [refundId, note.slice(0, 500)]);
      await audit(client, refund.order_id, actorId, "refund_rejected", { refundId, note });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });
}

export async function resolveReview(orderId: string, actorId: string, note: string): Promise<void> {
  const trimmed = note.trim();
  if (trimmed.length < 5) throw new RefundError("Catatan penyelesaian wajib diisi (minimal 5 karakter).", 400);
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      "UPDATE orders SET needs_review = FALSE, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND needs_review RETURNING id",
      [orderId]
    );
    if (!updated.rowCount) throw new RefundError("Order tidak sedang menunggu peninjauan.");
    await audit(client, orderId, actorId, "review_resolved", { note: trimmed });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

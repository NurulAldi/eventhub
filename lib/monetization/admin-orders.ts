import { query, queryOne } from "@/lib/db";
import { isUuid } from "@/lib/monetization/orders";
import { countPaymentEmailProblems } from "@/lib/monetization/payment-emails";

export interface AdminOrderRow {
  id: string;
  status: string;
  productName: string;
  sku: string;
  amountIdr: number;
  userName: string;
  userEmail: string;
  eventId: string | null;
  needsReview: boolean;
  reviewReason: string | null;
  createdAt: string;
  paidAt: string | null;
  refundedIdr: number;
  pendingRefund: boolean;
}

export async function listAdminOrders(filters: {
  id?: string;
  status?: string;
  review?: boolean;
  q?: string;
  limit?: number;
}): Promise<AdminOrderRow[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.id) {
    params.push(filters.id);
    where.push(`o.id = $${params.length}`);
  }
  if (filters.status) {
    params.push(filters.status);
    where.push(`o.status = $${params.length}`);
  }
  if (filters.review) where.push("o.needs_review");
  if (filters.q?.trim()) {
    params.push(`%${filters.q.trim()}%`);
    where.push(`(u.email ILIKE $${params.length} OR u.name ILIKE $${params.length} OR o.id::text ILIKE $${params.length})`);
  }
  params.push(Math.min(Math.max(filters.limit ?? 100, 1), 200));

  const rows = await query<{
    id: string; status: string; product_snapshot: { name: string; sku: string }; amount_idr: number;
    name: string; email: string; event_id: string | null; needs_review: boolean; review_reason: string | null;
    created_at: Date | string; paid_at: Date | string | null; refunded: string; pending_refund: boolean;
  }>(
    `SELECT o.id, o.status, o.product_snapshot, o.amount_idr, u.name, u.email, o.event_id,
            o.needs_review, o.review_reason, o.created_at, o.paid_at,
            COALESCE((SELECT SUM(r.amount_idr) FROM refunds r WHERE r.order_id = o.id AND r.status = 'confirmed'), 0)::text AS refunded,
            EXISTS (SELECT 1 FROM refunds r WHERE r.order_id = o.id AND r.status = 'pending') AS pending_refund
       FROM orders o JOIN users u ON u.id = o.user_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY o.needs_review DESC, o.created_at DESC
      LIMIT $${params.length}`,
    params
  );
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    productName: r.product_snapshot.name,
    sku: r.product_snapshot.sku,
    amountIdr: r.amount_idr,
    userName: r.name,
    userEmail: r.email,
    eventId: r.event_id,
    needsReview: r.needs_review,
    reviewReason: r.review_reason,
    createdAt: new Date(r.created_at).toISOString(),
    paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
    refundedIdr: Number(r.refunded),
    pendingRefund: r.pending_refund,
  }));
}

export async function getAdminOrderDetail(orderId: string) {
  if (!isUuid(orderId)) return null;
  const [order] = await listAdminOrdersById(orderId);
  if (!order) return null;
  const [history, attempts, refunds, audit, fulfillments] = await Promise.all([
    query(`SELECT from_status, to_status, reason, created_at FROM order_status_history WHERE order_id = $1 ORDER BY id`, [orderId]),
    query(`SELECT provider_transaction_id, provider_status, payment_type, updated_at FROM payment_attempts WHERE order_id = $1 ORDER BY id`, [orderId]),
    query(`SELECT id, amount_idr, status, reason, method, provider_refund_id, failure_reason, revoke_benefit, created_at, confirmed_at FROM refunds WHERE order_id = $1 ORDER BY created_at`, [orderId]),
    query(`SELECT actor_id, action, detail, created_at FROM payment_admin_audit WHERE order_id = $1 ORDER BY id`, [orderId]),
    query(`SELECT benefit_type, reference_id, created_at FROM order_fulfillments WHERE order_id = $1`, [orderId]),
  ]);
  return { order, history, attempts, refunds, audit, fulfillments };
}

async function listAdminOrdersById(id: string): Promise<AdminOrderRow[]> {
  return listAdminOrders({ id, limit: 1 });
}

export interface PaymentSummary {
  windowDays: number;
  ordersByStatus: Record<string, number>;
  conversionRate: number | null;
  revenueIdr: number;
  needsReview: number;
  pendingRefunds: number;
  webhooksUnprocessed: number;
  emailNeedsReview: number;
  emailDead: number;
  archivedEvents: number;
  activePromotions: number;
  lastRuns: { jobName: string; status: string; startedAt: string; error: string | null }[];
}

export async function getPaymentSummary(windowDays = 30): Promise<PaymentSummary> {
  const [byStatus, review, refunds, hooks, archived, promos, runs, revenue] = await Promise.all([
    query<{ status: string; n: string }>(
      `SELECT status, COUNT(*)::text AS n FROM orders
        WHERE created_at > CURRENT_TIMESTAMP - ($1 * INTERVAL '1 day') GROUP BY status`,
      [windowDays]
    ),
    queryOne<{ n: string }>("SELECT COUNT(*)::text AS n FROM orders WHERE needs_review"),
    queryOne<{ n: string }>("SELECT COUNT(*)::text AS n FROM refunds WHERE status = 'pending'"),
    queryOne<{ n: string }>(
      "SELECT COUNT(*)::text AS n FROM webhook_inbox WHERE processed_at IS NULL AND received_at < CURRENT_TIMESTAMP - INTERVAL '10 minutes'"
    ),
    queryOne<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM events WHERE archived_at > CURRENT_TIMESTAMP - ($1 * INTERVAL '1 day')`,
      [windowDays]
    ),
    queryOne<{ n: string }>(
      "SELECT COUNT(*)::text AS n FROM event_promotions WHERE status = 'active' AND ends_at > CURRENT_TIMESTAMP"
    ),
    query<{ job_name: string; status: string; started_at: Date | string; error: string | null }>(
      `SELECT DISTINCT ON (job_name) job_name, status, started_at, error
         FROM cron_job_runs ORDER BY job_name, started_at DESC`
    ),
    queryOne<{ n: string }>(
      `SELECT COALESCE(SUM(o.amount_idr) - COALESCE(SUM((SELECT SUM(r.amount_idr) FROM refunds r WHERE r.order_id = o.id AND r.status = 'confirmed')), 0), 0)::text AS n
         FROM orders o WHERE o.status IN ('paid', 'partially_refunded', 'refunded', 'refund_pending')
          AND o.paid_at > CURRENT_TIMESTAMP - ($1 * INTERVAL '1 day')`,
      [windowDays]
    ),
  ]);
  const email = await countPaymentEmailProblems();

  const ordersByStatus: Record<string, number> = {};
  for (const r of byStatus) ordersByStatus[r.status] = Number(r.n);
  const total = Object.values(ordersByStatus).reduce((a, b) => a + b, 0);
  const paidLike =
    (ordersByStatus.paid ?? 0) + (ordersByStatus.partially_refunded ?? 0) + (ordersByStatus.refunded ?? 0) +
    (ordersByStatus.refund_pending ?? 0);

  return {
    windowDays,
    ordersByStatus,
    conversionRate: total > 0 ? paidLike / total : null,
    revenueIdr: Number(revenue?.n ?? 0),
    needsReview: Number(review?.n ?? 0),
    pendingRefunds: Number(refunds?.n ?? 0),
    webhooksUnprocessed: Number(hooks?.n ?? 0),
    emailNeedsReview: email.needsReview,
    emailDead: email.dead,
    archivedEvents: Number(archived?.n ?? 0),
    activePromotions: Number(promos?.n ?? 0),
    lastRuns: runs.map((r) => ({
      jobName: r.job_name,
      status: r.status,
      startedAt: new Date(r.started_at).toISOString(),
      error: r.error,
    })),
  };
}

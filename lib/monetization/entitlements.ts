import type { PoolClient } from "pg";
import { getPool, query } from "@/lib/db";
import { computeGrantWindow, computeRecoveryWindow, resolveActiveExpiry } from "@/lib/monetization/entitlement-window";

export type EntitlementSource = "purchase" | "admin_grant" | "legacy_rollout";

export interface PostingAccessStatus {
  active: boolean;
  expiresAt: string | null;
}

async function queryActiveExpiry(userId: string, at: Date, client?: PoolClient): Promise<Date | null> {
  const sql = `SELECT starts_at, expires_at
                 FROM posting_entitlements
                WHERE user_id = $1
                  AND revoked_at IS NULL
                  AND expires_at > $2`;
  const rows = client
    ? (await client.query<{ starts_at: Date | string; expires_at: Date | string }>(sql, [userId, at])).rows
    : await query<{ starts_at: Date | string; expires_at: Date | string }>(sql, [userId, at]);

  return resolveActiveExpiry(
    rows.map((r) => ({ startsAt: new Date(r.starts_at), expiresAt: new Date(r.expires_at) })),
    at
  );
}

/**
 * Status akses posting efektif. Server adalah sumber kebenaran; akses yang
 * kedaluwarsa atau dicabut langsung tidak berlaku (tanpa masa tenggang).
 */
export async function getPostingAccess(userId: string): Promise<PostingAccessStatus> {
  const now = new Date();
  let expiresAt = await queryActiveExpiry(userId, now);
  if (!expiresAt) {
    await recoverPaidPostingAccess(userId);
    expiresAt = await queryActiveExpiry(userId, new Date());
  }
  if (!expiresAt) return { active: false, expiresAt: null };
  return { active: true, expiresAt: expiresAt.toISOString() };
}

interface PaidPostingOrder {
  id: string;
  user_id: string;
  status: string;
  product_snapshot: {
    kind?: unknown;
    sku?: unknown;
    durationDays?: unknown;
  };
  paid_at: Date | string | null;
  expires_at: Date | string;
}

/**
 * Pulihkan manfaat order paid yang masih berada dalam jendela aksesnya. Status
 * paid hanya ditulis setelah verifikasi provider; transaksi ini mengisi ulang
 * fulfillment dan entitlement secara atomik serta idempoten.
 */
async function recoverPaidPostingAccess(userId: string): Promise<void> {
  const candidates = await getPool().query<{ id: string }>(
    `SELECT o.id
       FROM orders o
      WHERE o.user_id = $1
        AND o.status = 'paid'
        AND o.paid_at IS NOT NULL
        AND o.paid_at <= o.expires_at
        AND o.product_snapshot->>'kind' = 'posting_access'
        AND NOT EXISTS (
          SELECT 1 FROM posting_entitlements pe WHERE pe.order_id = o.id
        )
      ORDER BY o.paid_at ASC`,
    [userId]
  );

  for (const candidate of candidates.rows) {
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      const order = (
        await client.query<PaidPostingOrder>(
          `SELECT id, user_id, status, product_snapshot, paid_at, expires_at
             FROM orders
            WHERE id = $1 AND user_id = $2
            FOR UPDATE`,
          [candidate.id, userId]
        )
      ).rows[0];
      if (
        !order ||
        order.status !== "paid" ||
        !order.paid_at ||
        new Date(order.paid_at).getTime() > new Date(order.expires_at).getTime() ||
        order.product_snapshot.kind !== "posting_access"
      ) {
        await client.query("COMMIT");
        continue;
      }

      const existing = await client.query<{ id: string }>(
        "SELECT id FROM posting_entitlements WHERE order_id = $1",
        [order.id]
      );
      if (existing.rows[0]) {
        await client.query(
          `INSERT INTO order_fulfillments (order_id, benefit_type, reference_id)
           VALUES ($1, 'posting_access', $2)
           ON CONFLICT (order_id, benefit_type) DO UPDATE
             SET reference_id = EXCLUDED.reference_id`,
          [order.id, existing.rows[0].id]
        );
        await client.query("COMMIT");
        continue;
      }

      const durationDays = order.product_snapshot.durationDays;
      if (typeof durationDays !== "number" || !Number.isInteger(durationDays) || durationDays <= 0) {
        throw new Error(`Durasi akses pada order ${order.id} tidak valid.`);
      }
      const paidAt = new Date(order.paid_at);
      const currentExpiresAt = await queryActiveExpiry(userId, paidAt, client);
      const window = computeRecoveryWindow(
        paidAt,
        durationDays,
        currentExpiresAt,
        new Date()
      );
      if (!window) {
        await client.query("COMMIT");
        continue;
      }

      // Pemulihan dapat menjumpai klaim fulfillment lama tanpa entitlement.
      await client.query(
        "DELETE FROM order_fulfillments WHERE order_id = $1 AND benefit_type = 'posting_access'",
        [order.id]
      );
      const grant = await grantPostingAccess(
        {
          userId,
          days: durationDays,
          source: "purchase",
          orderId: order.id,
          note: `Pemulihan pembelian ${String(order.product_snapshot.sku ?? "posting_access")}`,
          effectiveAt: window.startsAt,
        },
        client
      );
      await client.query(
        `INSERT INTO order_fulfillments (order_id, benefit_type, reference_id)
         VALUES ($1, 'posting_access', $2)
         ON CONFLICT (order_id, benefit_type) DO UPDATE
           SET reference_id = EXCLUDED.reference_id`,
        [order.id, grant.entitlementId]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}

export async function hasActivePostingAccess(userId: string): Promise<boolean> {
  return (await getPostingAccess(userId)).active;
}

interface GrantInput {
  userId: string;
  days: number;
  source: Exclude<EntitlementSource, "legacy_rollout">;
  actorId?: string | null;
  orderId?: string | null;
  note?: string | null;
  effectiveAt?: Date;
}

/**
 * Berikan/perpanjang akses. Dipakai bersama oleh grant admin dan (nanti)
 * fulfillment pembayaran agar audit dan aturan perpanjangan seragam.
 * Boleh dipanggil dalam transaksi pemanggil (client) atau mandiri.
 */
export async function grantPostingAccess(
  input: GrantInput,
  externalClient?: PoolClient
): Promise<{ entitlementId: string; startsAt: string; expiresAt: string }> {
  const client = externalClient ?? (await getPool().connect());
  try {
    if (!externalClient) await client.query("BEGIN");

    // Serialisasi grant per user agar perpanjangan tidak saling menimpa.
    const lock = await client.query(
      "SELECT id FROM users WHERE id = $1 AND role = 'user' FOR UPDATE",
      [input.userId]
    );
    if (!lock.rowCount) throw new Error("ENTITLEMENT_USER_NOT_FOUND");

    const effectiveAt = input.effectiveAt ?? new Date();
    const currentExpiresAt = await queryActiveExpiry(input.userId, effectiveAt, client);
    const window = computeGrantWindow(
      effectiveAt,
      input.days,
      currentExpiresAt
    );

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO posting_entitlements
         (user_id, source, order_id, granted_by, note, starts_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        input.userId,
        input.source,
        input.orderId ?? null,
        input.actorId ?? null,
        input.note ?? null,
        window.startsAt,
        window.expiresAt,
      ]
    );
    const entitlementId = inserted.rows[0].id;

    await client.query(
      `INSERT INTO entitlement_audit (user_id, entitlement_id, actor_id, action, detail)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        input.userId,
        entitlementId,
        input.actorId ?? null,
        input.source === "admin_grant" ? "grant" : "extend",
        JSON.stringify({
          source: input.source,
          days: input.days,
          orderId: input.orderId ?? null,
          note: input.note ?? null,
          startsAt: window.startsAt.toISOString(),
          expiresAt: window.expiresAt.toISOString(),
        }),
      ]
    );

    if (!externalClient) await client.query("COMMIT");
    return {
      entitlementId,
      startsAt: window.startsAt.toISOString(),
      expiresAt: window.expiresAt.toISOString(),
    };
  } catch (error) {
    if (!externalClient) await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    if (!externalClient) client.release();
  }
}

/** Cabut seluruh akses aktif user. Mengembalikan jumlah entitlement yang dicabut. */
export async function revokePostingAccess(
  userId: string,
  actorId: string,
  note?: string | null
): Promise<number> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const lock = await client.query(
      "SELECT id FROM users WHERE id = $1 AND role = 'user' FOR UPDATE",
      [userId]
    );
    if (!lock.rowCount) throw new Error("ENTITLEMENT_USER_NOT_FOUND");

    const revoked = await client.query<{ id: string }>(
      `UPDATE posting_entitlements
          SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP
        RETURNING id`,
      [userId, actorId]
    );

    await client.query(
      `INSERT INTO entitlement_audit (user_id, actor_id, action, detail)
       VALUES ($1, $2, 'revoke', $3::jsonb)`,
      [
        userId,
        actorId,
        JSON.stringify({ note: note ?? null, entitlementIds: revoked.rows.map((r) => r.id) }),
      ]
    );
    await client.query("COMMIT");
    return revoked.rowCount ?? 0;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export interface EntitlementAuditEntry {
  id: string;
  action: string;
  actorId: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

export async function listEntitlementAudit(
  userId: string,
  limit = 50
): Promise<EntitlementAuditEntry[]> {
  const { rows } = await getPool().query(
    `SELECT id, action, actor_id, detail, created_at
       FROM entitlement_audit WHERE user_id = $1
      ORDER BY created_at DESC, id DESC LIMIT $2`,
    [userId, Math.min(Math.max(limit, 1), 200)]
  );
  return rows.map((r) => ({
    id: String(r.id),
    action: r.action,
    actorId: r.actor_id,
    detail: r.detail ?? {},
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

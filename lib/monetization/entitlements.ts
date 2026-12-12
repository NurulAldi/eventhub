import type { PoolClient } from "pg";
import { getPool, queryOne } from "@/lib/db";
import { computeGrantWindow } from "@/lib/monetization/entitlement-window";

export type EntitlementSource = "purchase" | "admin_grant" | "legacy_rollout";

export interface PostingAccessStatus {
  active: boolean;
  expiresAt: string | null;
}

/**
 * Status akses posting efektif. Server adalah sumber kebenaran; akses yang
 * kedaluwarsa atau dicabut langsung tidak berlaku (tanpa masa tenggang).
 */
export async function getPostingAccess(userId: string): Promise<PostingAccessStatus> {
  const row = await queryOne<{ expires_at: Date | string | null }>(
    `SELECT MAX(expires_at) AS expires_at
       FROM posting_entitlements
      WHERE user_id = $1
        AND revoked_at IS NULL
        AND starts_at <= CURRENT_TIMESTAMP
        AND expires_at > CURRENT_TIMESTAMP`,
    [userId]
  );
  if (!row?.expires_at) return { active: false, expiresAt: null };
  return { active: true, expiresAt: new Date(row.expires_at).toISOString() };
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

    const current = await client.query<{ expires_at: Date | null }>(
      `SELECT MAX(expires_at) AS expires_at
         FROM posting_entitlements
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
      [input.userId]
    );
    const window = computeGrantWindow(
      new Date(),
      input.days,
      current.rows[0]?.expires_at ? new Date(current.rows[0].expires_at) : null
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

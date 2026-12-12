import { NextRequest, NextResponse } from "next/server";
import { connection } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { MAX_ADMIN_GRANT_DAYS } from "@/lib/monetization/config";
import {
  getPostingAccess,
  grantPostingAccess,
  listEntitlementAudit,
  revokePostingAccess,
} from "@/lib/monetization/entitlements";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function handleError(error: unknown, label: string) {
  const authError = authErrorResponse(error);
  if (authError) return NextResponse.json({ error: authError.error }, { status: authError.status });
  if (error instanceof Error && error.message === "ENTITLEMENT_USER_NOT_FOUND") {
    return NextResponse.json({ error: "User tidak ditemukan." }, { status: 404 });
  }
  console.error(`[${label}]:`, error);
  return NextResponse.json({ error: "Gagal memproses akses posting." }, { status: 500 });
}

function parseNote(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const note = value.trim().slice(0, 500);
  return note || null;
}

/** GET /api/admin/entitlements?userId=... → status akses + riwayat audit; tanpa userId → daftar akses aktif */
export async function GET(request: NextRequest) {
  await connection();
  try {
    await requireAdmin();
    const userId = request.nextUrl.searchParams.get("userId");
    if (userId === null) {
      const { rows } = await getPool().query(
        `SELECT u.id, u.name, u.email, MAX(pe.expires_at) AS expires_at,
                (ARRAY_AGG(pe.source ORDER BY pe.expires_at DESC))[1] AS source
           FROM posting_entitlements pe JOIN users u ON u.id = pe.user_id
          WHERE pe.revoked_at IS NULL AND pe.starts_at <= CURRENT_TIMESTAMP AND pe.expires_at > CURRENT_TIMESTAMP
          GROUP BY u.id ORDER BY MAX(pe.expires_at) ASC LIMIT 200`
      );
      return NextResponse.json({
        active: rows.map((r) => ({
          userId: r.id, name: r.name, email: r.email, source: r.source,
          expiresAt: new Date(r.expires_at).toISOString(),
        })),
      });
    }
    if (!UUID_RE.test(userId)) {
      return NextResponse.json({ error: "userId tidak valid." }, { status: 400 });
    }
    const [access, audit] = await Promise.all([
      getPostingAccess(userId),
      listEntitlementAudit(userId),
    ]);
    return NextResponse.json({ access, audit });
  } catch (error) {
    return handleError(error, "API_ADMIN_GET_ENTITLEMENT_ERROR");
  }
}

/** POST { userId, days, note? } → grant/perpanjang akses posting */
export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin();
    const body = await request.json().catch(() => null);
    const userId = body?.userId;
    const days = body?.days;
    if (typeof userId !== "string" || !UUID_RE.test(userId)) {
      return NextResponse.json({ error: "userId tidak valid." }, { status: 400 });
    }
    if (!Number.isInteger(days) || days < 1 || days > MAX_ADMIN_GRANT_DAYS) {
      return NextResponse.json(
        { error: `days harus bilangan bulat 1–${MAX_ADMIN_GRANT_DAYS}.` },
        { status: 400 }
      );
    }
    const result = await grantPostingAccess({
      userId,
      days,
      source: "admin_grant",
      actorId: admin.id,
      note: parseNote(body?.note),
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return handleError(error, "API_ADMIN_GRANT_ENTITLEMENT_ERROR");
  }
}

/** DELETE { userId, note? } → cabut seluruh akses aktif */
export async function DELETE(request: NextRequest) {
  try {
    const admin = await requireAdmin();
    const body = await request.json().catch(() => null);
    const userId = body?.userId;
    if (typeof userId !== "string" || !UUID_RE.test(userId)) {
      return NextResponse.json({ error: "userId tidak valid." }, { status: 400 });
    }
    const revoked = await revokePostingAccess(userId, admin.id, parseNote(body?.note));
    return NextResponse.json({ revoked });
  } catch (error) {
    return handleError(error, "API_ADMIN_REVOKE_ENTITLEMENT_ERROR");
  }
}

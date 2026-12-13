import { NextRequest, NextResponse } from "next/server";
import { connection } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { MAX_ADMIN_GRANT_DAYS } from "@/lib/monetization/config";
import { resolveActiveExpiry } from "@/lib/monetization/entitlement-window";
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
      const { rows } = await getPool().query<{
        id: string;
        name: string;
        email: string;
        source: string;
        starts_at: Date | string;
        expires_at: Date | string;
      }>(
        `SELECT u.id, u.name, u.email, pe.source, pe.starts_at, pe.expires_at
           FROM posting_entitlements pe
           JOIN users u ON u.id = pe.user_id
          WHERE pe.revoked_at IS NULL
            AND pe.expires_at > CURRENT_TIMESTAMP
            AND EXISTS (
              SELECT 1 FROM posting_entitlements pe2
               WHERE pe2.user_id = pe.user_id
                 AND pe2.revoked_at IS NULL
                 AND pe2.starts_at <= CURRENT_TIMESTAMP
                 AND pe2.expires_at > CURRENT_TIMESTAMP
            )
          ORDER BY u.id, pe.starts_at ASC, pe.expires_at ASC`
      );
      const now = new Date();
      const byUser = new Map<
        string,
        {
          userId: string;
          name: string;
          email: string;
          windows: { startsAt: Date; expiresAt: Date; source: string }[];
        }
      >();
      for (const r of rows) {
        let entry = byUser.get(r.id);
        if (!entry) {
          entry = { userId: r.id, name: r.name, email: r.email, windows: [] };
          byUser.set(r.id, entry);
        }
        entry.windows.push({
          startsAt: new Date(r.starts_at),
          expiresAt: new Date(r.expires_at),
          source: r.source,
        });
      }
      const active = Array.from(byUser.values())
        .map((entry) => {
          const effectiveExpiry = resolveActiveExpiry(entry.windows, now);
          if (!effectiveExpiry) return null;
          const matchingWindow =
            entry.windows.find((w) => w.expiresAt.getTime() === effectiveExpiry.getTime()) ??
            entry.windows[entry.windows.length - 1];
          return {
            userId: entry.userId,
            name: entry.name,
            email: entry.email,
            source: matchingWindow.source,
            expiresAt: effectiveExpiry.toISOString(),
            _expiryMs: effectiveExpiry.getTime(),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .sort((a, b) => a._expiryMs - b._expiryMs)
        .slice(0, 200)
        .map((item) => ({
          userId: item.userId,
          name: item.name,
          email: item.email,
          source: item.source,
          expiresAt: item.expiresAt,
        }));
      return NextResponse.json({ active });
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

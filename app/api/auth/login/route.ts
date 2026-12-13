import { NextRequest, NextResponse } from "next/server";
import { queryOne } from "@/lib/db";
import { setSession, verifyPassword, type AuthUser } from "@/lib/auth";
import { loginSchema, formatZodError } from "@/lib/validations";
import { isPostingAccessEnforced } from "@/lib/monetization/config";
import { getPostingAccess } from "@/lib/monetization/entitlements";
import { checkRateLimit, createRateLimitErrorResponse, getClientIp } from "@/lib/rate-limit";

interface LoginRow extends AuthUser {
  password_hash: string;
  isActive: boolean;
  emailVerified: boolean;
}

export async function POST(request: NextRequest) {
  try {
    // 1. Rate limiting: Maksimal 5 percobaan login per menit per IP
    const clientIp = getClientIp(request);
    const rateLimit = await checkRateLimit(`auth:login:${clientIp}`, 5, 60_000);
    if (!rateLimit.success) {
      return createRateLimitErrorResponse(rateLimit);
    }

    // 2. Validasi input menggunakan Zod
    const body = await request.json().catch(() => null);
    const validation = loginSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: formatZodError(validation.error) },
        { status: 400 }
      );
    }

    const { email, password } = validation.data;

    const user = await queryOne<LoginRow>(
      `SELECT id, name, email, university, avatar_url AS "avatarUrl", role, password_hash,
              is_active AS "isActive", email_verified AS "emailVerified"
       FROM users
       WHERE LOWER(email) = LOWER($1)`,
      [email]
    );

    if (!user) {
      return NextResponse.json({ error: "Email belum terdaftar." }, { status: 404 });
    }

    if (!user.isActive) {
      return NextResponse.json({ error: "Akun pengguna tidak aktif." }, { status: 403 });
    }

    if (!(await verifyPassword(password, user.password_hash))) {
      return NextResponse.json({ error: "Kata sandi salah." }, { status: 401 });
    }

    if (!user.emailVerified) {
      return NextResponse.json(
        { error: "Email belum diverifikasi. Periksa kotak masuk atau kirim ulang email verifikasi." },
        { status: 403 }
      );
    }

    await setSession(user.id);
    const postingAccess =
      user.role === "user"
        ? { ...(await getPostingAccess(user.id)), enforced: isPostingAccessEnforced() }
        : undefined;

    return NextResponse.json({
      id: user.id,
      name: user.name,
      email: user.email,
      university: user.university,
      avatarUrl: user.avatarUrl || null,
      role: user.role,
      postingAccess,
    });
  } catch (error) {
    console.error("[API_AUTH_LOGIN_ERROR]:", error);
    return NextResponse.json({ error: "Login gagal diproses." }, { status: 500 });
  }
}

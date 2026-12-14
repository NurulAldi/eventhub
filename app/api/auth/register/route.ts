import { NextRequest, NextResponse } from "next/server";
import { queryOne } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { createEmailVerificationToken, sendVerificationEmail } from "@/lib/email-verification";
import { registerSchema, formatZodError } from "@/lib/validations";
import { checkRateLimit, createRateLimitErrorResponse, getClientIp } from "@/lib/rate-limit";

export async function POST(request: NextRequest) {
  try {
    // 1. Rate limiting: Maksimal 5 percobaan pendaftaran per menit per IP
    const clientIp = getClientIp(request);
    const rateLimit = await checkRateLimit(`auth:register:${clientIp}`, 5, 60_000);
    if (!rateLimit.success) {
      return createRateLimitErrorResponse(rateLimit);
    }

    // 2. Validasi input menggunakan Zod
    const body = await request.json().catch(() => null);
    const validation = registerSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: formatZodError(validation.error) },
        { status: 400 }
      );
    }

    const { name, email, university, password } = validation.data;
    const pendingConflict = await queryOne<{ id: string }>(
      `SELECT id FROM users WHERE LOWER(pending_email) = LOWER($1) LIMIT 1`,
      [email]
    );
    if (pendingConflict) {
      return NextResponse.json(
        { error: "Email tersebut sedang menunggu verifikasi pada akun lain." },
        { status: 409 }
      );
    }
    const verification = createEmailVerificationToken();
    const user = await queryOne<{ id: string }>(
      `INSERT INTO users (
         name, email, university, password_hash, role, email_verified,
         email_verification_token_hash, email_verification_expires_at
       )
       VALUES ($1, $2, $3, $4, 'user', FALSE, $5, $6)
       ON CONFLICT (LOWER(email)) DO UPDATE
       SET name = EXCLUDED.name,
           university = EXCLUDED.university,
           password_hash = EXCLUDED.password_hash,
           email_verification_token_hash = EXCLUDED.email_verification_token_hash,
           email_verification_expires_at = EXCLUDED.email_verification_expires_at,
           updated_at = CURRENT_TIMESTAMP
       WHERE users.email_verified = FALSE AND users.is_active = TRUE
       RETURNING id`,
      [
        name,
        email,
        university,
        await hashPassword(password),
        verification.tokenHash,
        verification.expiresAt,
      ]
    );

    if (!user) {
      const existing = await queryOne<{ is_active: boolean }>(
        `SELECT is_active FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [email]
      );
      if (existing && !existing.is_active) {
        return NextResponse.json(
          { error: "Akun dengan email ini telah dinonaktifkan oleh administrator." },
          { status: 403 }
        );
      }
      return NextResponse.json({ error: "Email tersebut sudah terdaftar." }, { status: 409 });
    }

    try {
      await sendVerificationEmail(email, name, verification.token);
    } catch (error) {
      console.error("[API_AUTH_REGISTER_EMAIL_ERROR]:", error);
      return NextResponse.json(
        { error: "Akun dibuat, tetapi email verifikasi gagal dikirim. Silakan coba kirim ulang." },
        { status: 503 }
      );
    }

    return NextResponse.json(
      { message: "Email verifikasi telah dikirim. Verifikasi email sebelum masuk." },
      { status: 201 }
    );
  } catch (error) {
    console.error("[API_AUTH_REGISTER_ERROR]:", error);
    return NextResponse.json({ error: "Registrasi gagal diproses." }, { status: 500 });
  }
}

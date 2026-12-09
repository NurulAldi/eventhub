import { NextRequest, NextResponse } from "next/server";
import { queryOne } from "@/lib/db";
import { hashEmailVerificationToken } from "@/lib/email-verification";
import { emailVerificationTokenSchema, formatZodError } from "@/lib/validations";
import { checkRateLimit, createRateLimitErrorResponse, getClientIp } from "@/lib/rate-limit";

export async function POST(request: NextRequest) {
  try {
    const rateLimit = await checkRateLimit(`auth:verify-email:${getClientIp(request)}`, 10, 60_000);
    if (!rateLimit.success) {
      return createRateLimitErrorResponse(rateLimit);
    }

    const body = await request.json().catch(() => null);
    const validation = emailVerificationTokenSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: formatZodError(validation.error) },
        { status: 400 }
      );
    }

    const user = await queryOne<{ id: string; emailChanged: boolean }>(
      `WITH candidate AS (
         SELECT id, pending_email
         FROM users
         WHERE email_verification_token_hash = $1
           AND email_verification_expires_at > CURRENT_TIMESTAMP
           AND is_active = TRUE
         FOR UPDATE
       )
       UPDATE users AS account
       SET email = COALESCE(candidate.pending_email, account.email),
           email_verified = TRUE,
           pending_email = NULL,
           email_verification_token_hash = NULL,
           email_verification_expires_at = NULL,
           updated_at = CURRENT_TIMESTAMP
       FROM candidate
       WHERE account.id = candidate.id
         AND (
           candidate.pending_email IS NULL
           OR NOT EXISTS (
             SELECT 1
             FROM users AS other
             WHERE other.id != account.id
               AND LOWER(other.email) = LOWER(candidate.pending_email)
           )
         )
       RETURNING account.id, (candidate.pending_email IS NOT NULL) AS "emailChanged"`,
      [hashEmailVerificationToken(validation.data.token)]
    );

    if (!user) {
      return NextResponse.json(
        { error: "Tautan verifikasi tidak valid atau sudah kedaluwarsa. Minta email verifikasi baru." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      message: user.emailChanged
        ? "Email akun berhasil diperbarui dan diverifikasi."
        : "Email berhasil diverifikasi. Silakan masuk.",
    });
  } catch (error) {
    console.error("[API_AUTH_VERIFY_EMAIL_ERROR]:", error);
    return NextResponse.json({ error: "Verifikasi email gagal diproses." }, { status: 500 });
  }
}

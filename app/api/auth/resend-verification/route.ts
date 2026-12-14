import { NextRequest, NextResponse } from "next/server";
import { queryOne } from "@/lib/db";
import { createEmailVerificationToken, sendVerificationEmail } from "@/lib/email-verification";
import { formatZodError, resendVerificationSchema } from "@/lib/validations";
import { checkRateLimit, createRateLimitErrorResponse, getClientIp } from "@/lib/rate-limit";

export async function POST(request: NextRequest) {
  try {
    const clientIp = getClientIp(request);
    const rateLimit = await checkRateLimit(`auth:resend-verification:${clientIp}`, 3, 60_000);
    if (!rateLimit.success) {
      return createRateLimitErrorResponse(rateLimit);
    }

    const body = await request.json().catch(() => null);
    const validation = resendVerificationSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: formatZodError(validation.error) },
        { status: 400 }
      );
    }

    const verification = createEmailVerificationToken();
    const user = await queryOne<{ name: string }>(
      `UPDATE users
       SET email_verification_token_hash = $1,
           email_verification_expires_at = $2,
           updated_at = CURRENT_TIMESTAMP
       WHERE is_active = TRUE
         AND (
           (LOWER(email) = LOWER($3) AND email_verified = FALSE)
           OR LOWER(pending_email) = LOWER($3)
         )
       RETURNING name`,
      [verification.tokenHash, verification.expiresAt, validation.data.email]
    );

    if (user) {
      try {
        await sendVerificationEmail(validation.data.email, user.name, verification.token);
      } catch (error) {
        console.error("[API_AUTH_RESEND_VERIFICATION_EMAIL_ERROR]:", error);
        return NextResponse.json(
          { error: "Email verifikasi gagal dikirim. Silakan coba lagi nanti." },
          { status: 503 }
        );
      }
    }

    return NextResponse.json({
      message: "Jika email terdaftar dan belum diverifikasi, tautan verifikasi akan dikirim.",
    });
  } catch (error) {
    console.error("[API_AUTH_RESEND_VERIFICATION_ERROR]:", error);
    return NextResponse.json({ error: "Permintaan verifikasi gagal diproses." }, { status: 500 });
  }
}

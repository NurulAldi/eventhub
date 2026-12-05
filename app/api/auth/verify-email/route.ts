import { NextRequest, NextResponse } from "next/server";
import { queryOne } from "@/lib/db";
import { hashEmailVerificationToken } from "@/lib/email-verification";
import { emailVerificationTokenSchema, formatZodError } from "@/lib/validations";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const validation = emailVerificationTokenSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: formatZodError(validation.error) },
        { status: 400 }
      );
    }

    const user = await queryOne<{ id: string }>(
      `UPDATE users
       SET email_verified = TRUE,
           email_verification_token_hash = NULL,
           email_verification_expires_at = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE email_verification_token_hash = $1
         AND email_verification_expires_at > CURRENT_TIMESTAMP
         AND is_active = TRUE
       RETURNING id`,
      [hashEmailVerificationToken(validation.data.token)]
    );

    if (!user) {
      return NextResponse.json(
        { error: "Tautan verifikasi tidak valid atau sudah kedaluwarsa. Minta email verifikasi baru." },
        { status: 400 }
      );
    }

    return NextResponse.json({ message: "Email berhasil diverifikasi. Silakan masuk." });
  } catch (error) {
    console.error("[API_AUTH_VERIFY_EMAIL_ERROR]:", error);
    return NextResponse.json({ error: "Verifikasi email gagal diproses." }, { status: 500 });
  }
}

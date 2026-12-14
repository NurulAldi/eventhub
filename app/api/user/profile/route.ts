import { NextRequest, NextResponse } from "next/server";
import { queryOne } from "@/lib/db";
import { authErrorResponse, requireUser, type AuthUser } from "@/lib/auth";
import { updateProfileSchema, formatZodError } from "@/lib/validations";
import { createEmailVerificationToken, sendVerificationEmail } from "@/lib/email-verification";
import { checkRateLimit, createRateLimitErrorResponse } from "@/lib/rate-limit";

export async function PATCH(request: NextRequest) {
  try {
    const currentUser = await requireUser();
    const rawBody = await request.json().catch(() => null);

    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json({ error: "Payload data tidak valid." }, { status: 400 });
    }

    const validation = updateProfileSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json(
        { error: formatZodError(validation.error) },
        { status: 400 }
      );
    }

    const body = validation.data;
    const name = body.name ?? currentUser.name;
    const emailProvided = body.email !== undefined;
    const email = body.email ?? currentUser.email;
    const university = body.university !== undefined ? body.university : currentUser.university || null;
    const avatarUrl = body.avatarUrl !== undefined ? body.avatarUrl : currentUser.avatarUrl || null;

    if (!name || name.length < 2) {
      return NextResponse.json({ error: "Nama lengkap minimal 2 karakter." }, { status: 400 });
    }

    if (currentUser.role === "user" && !university?.trim()) {
      return NextResponse.json({ error: "Nama universitas/instansi wajib diisi." }, { status: 400 });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || !emailRegex.test(email)) {
      return NextResponse.json({ error: "Format email tidak valid." }, { status: 400 });
    }

    const emailChanged = emailProvided && email.toLowerCase() !== currentUser.email.toLowerCase();
    const verification = emailChanged ? createEmailVerificationToken() : null;

    if (emailChanged) {
      const rateLimit = await checkRateLimit(`profile:email-change:${currentUser.id}`, 3, 60_000);
      if (!rateLimit.success) {
        return createRateLimitErrorResponse(rateLimit);
      }

      const conflict = await queryOne<{ id: string }>(
        `SELECT id
         FROM users
         WHERE id != $2
           AND (LOWER(email) = $1 OR LOWER(pending_email) = $1)
         LIMIT 1`,
        [email, currentUser.id]
      );
      if (conflict) {
        return NextResponse.json({ error: "Email tersebut sudah digunakan atau sedang menunggu verifikasi." }, { status: 409 });
      }
    }

    const updatedUser = await queryOne<AuthUser>(
      `UPDATE users
       SET name = $1,
           pending_email = CASE WHEN $6 THEN CASE WHEN $7 THEN $2 ELSE NULL END ELSE pending_email END,
           email_verification_token_hash = CASE WHEN $6 THEN CASE WHEN $7 THEN $8 ELSE NULL END ELSE email_verification_token_hash END,
           email_verification_expires_at = CASE WHEN $6 THEN CASE WHEN $7 THEN $9 ELSE NULL END ELSE email_verification_expires_at END,
           avatar_url = $3,
           university = $4,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $5
       RETURNING id, name, email, university, avatar_url AS "avatarUrl", role`,
      [
        name,
        email,
        avatarUrl,
        university,
        currentUser.id,
        emailProvided,
        emailChanged,
        verification?.tokenHash ?? null,
        verification?.expiresAt ?? null,
      ]
    );

    if (!updatedUser) {
      return NextResponse.json({ error: "Gagal memperbarui profil pengguna." }, { status: 500 });
    }

    if (emailChanged && verification) {
      try {
        await sendVerificationEmail(email, name, verification.token);
      } catch (error) {
        console.error("[API_USER_PROFILE_EMAIL_VERIFICATION_ERROR]:", error);
        return NextResponse.json(
          { error: "Profil tersimpan, tetapi tautan verifikasi email gagal dikirim. Silakan coba lagi." },
          { status: 503 }
        );
      }
    }

    return NextResponse.json(
      { ...updatedUser, emailChangePending: emailChanged },
      { status: 200 }
    );
  } catch (error) {
    console.error("[API_USER_PROFILE_PATCH_ERROR]:", error);
    const authError = authErrorResponse(error);
    if (authError) {
      return NextResponse.json({ error: authError.error }, { status: authError.status });
    }
    if ((error as { code?: string })?.code === "23505") {
      return NextResponse.json(
        { error: "Email tersebut sudah digunakan atau sedang menunggu verifikasi." },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Terjadi kesalahan saat menyimpan profil." },
      { status: 500 }
    );
  }
}


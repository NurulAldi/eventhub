import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { isUuid } from "@/lib/monetization/orders";
import { createUserNotification } from "@/lib/services/notification-service";

export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
    const body = await request.json().catch(() => null);

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Payload request tidak valid." },
        { status: 400 }
      );
    }

    const userId = typeof body.userId === "string" ? body.userId.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const message = typeof body.message === "string" ? body.message.trim() : "";
    const href = typeof body.href === "string" && body.href.trim() ? body.href.trim() : undefined;

    if (!userId || !title || !message) {
      return NextResponse.json(
        { error: "userId, title, dan message wajib diisi." },
        { status: 400 }
      );
    }

    if (!isUuid(userId)) {
      return NextResponse.json(
        { error: "Format userId tidak valid." },
        { status: 400 }
      );
    }

    await createUserNotification(userId, title, message, href);

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error("[API_CREATE_NOTIFICATION_ERROR]:", error);
    const authError = authErrorResponse(error);
    if (authError) {
      return NextResponse.json({ error: authError.error }, { status: authError.status });
    }
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === "23503"
    ) {
      return NextResponse.json({ error: "Pengguna tidak ditemukan." }, { status: 404 });
    }
    return NextResponse.json(
      { error: "Gagal membuat notifikasi." },
      { status: 500 }
    );
  }
}
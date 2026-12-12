import { NextResponse } from "next/server";
import { connection } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isPostingAccessEnforced } from "@/lib/monetization/config";
import { getPostingAccess } from "@/lib/monetization/entitlements";

export async function GET() {
  await connection();
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ user: null });

    // Hanya untuk tampilan; penegakan sebenarnya tetap di server (POST /api/events).
    const postingAccess =
      user.role === "user"
        ? { ...(await getPostingAccess(user.id)), enforced: isPostingAccessEnforced() }
        : undefined;

    return NextResponse.json({ user: { ...user, postingAccess } });
  } catch (error) {
    console.error("[API_AUTH_ME_ERROR]:", error);
    return NextResponse.json({ error: "Sesi gagal diperiksa." }, { status: 500 });
  }
}

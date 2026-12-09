import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runEventLifecycleJob } from "@/lib/event-lifecycle-jobs";

function isAuthorized(request: Request, secret: string): boolean {
  const authorization = request.headers.get("authorization") || "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(authorization);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET belum dikonfigurasi." },
      { status: 503 }
    );
  }
  if (!isAuthorized(request, secret)) {
    return NextResponse.json({ error: "Tidak diizinkan." }, { status: 401 });
  }

  try {
    const result = await runEventLifecycleJob();
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[CRON_EVENT_LIFECYCLE_ERROR]:", error);
    return NextResponse.json(
      { error: "Job event lifecycle gagal. Periksa audit cron_job_runs." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

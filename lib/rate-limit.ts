import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { query, queryOne } from "@/lib/db";

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/**
 * Ekstrak IP client dari request headers
 */
export function getClientIp(request: Request): string {
  const xForwardedFor = request.headers.get("x-forwarded-for");
  if (xForwardedFor) {
    const firstIp = xForwardedFor.split(",")[0].trim();
    if (firstIp) return firstIp;
  }
  const xRealIp = request.headers.get("x-real-ip");
  if (xRealIp) return xRealIp.trim();
  return "127.0.0.1";
}

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

/**
 * Fixed-window limiter shared by all application instances through PostgreSQL.
 */
export async function checkRateLimit(
  key: string,
  limit: number = 10,
  windowMs: number = 60_000
): Promise<RateLimitResult> {
  if (!key.trim() || !Number.isInteger(limit) || limit < 1 || !Number.isInteger(windowMs) || windowMs < 1) {
    throw new Error("Konfigurasi rate limit tidak valid.");
  }

  const row = await queryOne<{ request_count: number; reset_at: Date | string; server_now: Date | string }>(
    `INSERT INTO rate_limit_buckets (key_hash, request_count, reset_at)
     VALUES ($1, 1, CURRENT_TIMESTAMP + ($2 * INTERVAL '1 millisecond'))
     ON CONFLICT (key_hash) DO UPDATE
     SET request_count = CASE
           WHEN rate_limit_buckets.reset_at <= CURRENT_TIMESTAMP THEN 1
           ELSE rate_limit_buckets.request_count + 1
         END,
         reset_at = CASE
           WHEN rate_limit_buckets.reset_at <= CURRENT_TIMESTAMP
             THEN CURRENT_TIMESTAMP + ($2 * INTERVAL '1 millisecond')
           ELSE rate_limit_buckets.reset_at
         END,
         updated_at = CURRENT_TIMESTAMP
     RETURNING request_count, reset_at, CURRENT_TIMESTAMP AS server_now`,
    [hashKey(key), windowMs]
  );
  if (!row) {
    throw new Error("Rate limit tidak dapat diperiksa.");
  }

  const resetAt = new Date(row.reset_at).getTime();
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((resetAt - new Date(row.server_now).getTime()) / 1000)
  );
  const success = Number(row.request_count) <= limit;

  return {
    success,
    limit,
    remaining: Math.max(0, limit - Number(row.request_count)),
    resetAt,
    retryAfterSeconds,
  };
}

/**
 * Buat respons 429 Too Many Requests standar
 */
export function createRateLimitErrorResponse(result: RateLimitResult): NextResponse {
  return NextResponse.json(
    {
      error: `Terlalu banyak percobaan. Silakan coba kembali dalam ${result.retryAfterSeconds} detik.`,
      retryAfter: result.retryAfterSeconds,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(result.retryAfterSeconds),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": "0",
        "X-RateLimit-Reset": String(Math.ceil(result.resetAt / 1000)),
      },
    }
  );
}

export async function resetRateLimit(key: string): Promise<void> {
  if (!key.trim()) throw new Error("Key rate limit wajib diisi.");
  await query("DELETE FROM rate_limit_buckets WHERE key_hash = $1", [hashKey(key)]);
}

import { createHash, randomBytes } from "crypto";

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export function createEmailVerificationToken(): {
  token: string;
  tokenHash: string;
  expiresAt: Date;
} {
  const token = randomBytes(32).toString("hex");
  return {
    token,
    tokenHash: hashEmailVerificationToken(token),
    expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
  };
}

export function hashEmailVerificationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

export async function sendVerificationEmail(
  email: string,
  name: string,
  token: string
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const appUrl = process.env.APP_URL;
  if (!apiKey || !from || !appUrl) {
    throw new Error("RESEND_API_KEY, EMAIL_FROM, dan APP_URL wajib dikonfigurasi.");
  }

  const appOrigin = new URL(appUrl);
  if (appOrigin.protocol !== "https:" && appOrigin.protocol !== "http:") {
    throw new Error("APP_URL harus menggunakan protokol HTTP atau HTTPS.");
  }

  const verificationUrl = new URL("/verifikasi-email", appOrigin.origin);
  verificationUrl.hash = token;
  const safeName = escapeHtml(name);
  const safeUrl = escapeHtml(verificationUrl.toString());

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: "Verifikasi email akun EventHub",
      html: `<p>Halo ${safeName},</p><p>Klik tautan berikut untuk memverifikasi email akun EventHub Anda. Tautan berlaku selama 24 jam.</p><p><a href="${safeUrl}">Verifikasi email</a></p><p>Jika Anda tidak membuat akun ini, abaikan email ini.</p>`,
      text: `Halo ${name},\n\nVerifikasi email akun EventHub Anda melalui tautan ini (berlaku 24 jam):\n${verificationUrl}\n\nJika Anda tidak membuat akun ini, abaikan email ini.`,
    }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    const detail = typeof errorBody?.message === "string" && errorBody.message.trim()
      ? ` ${errorBody.message.trim()}`
      : "";
    throw new Error(`Layanan email menolak pengiriman (HTTP ${response.status}).${detail}`);
  }
}

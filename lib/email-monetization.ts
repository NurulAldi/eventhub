interface ListingExpiryReminder {
  email: string;
  name: string;
  eventTitle: string;
  eventEndsAt: Date | string;
  eventTimeZone: string;
  listingExpiresAt?: Date | string | null;
  archiveExpiresAt?: Date | string | null;
}

export class EmailDeliveryError extends Error {
  disposition: "retry" | "permanent" | "unknown";

  constructor(message: string, disposition: "retry" | "permanent" | "unknown") {
    super(message);
    this.name = "EmailDeliveryError";
    this.disposition = disposition;
  }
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

export async function sendListingExpiryReminder(
  reminder: ListingExpiryReminder,
  idempotencyKey: string
): Promise<string> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const appUrl = process.env.APP_URL;
  if (!apiKey || !from || !appUrl) {
    throw new EmailDeliveryError(
      "RESEND_API_KEY, EMAIL_FROM, dan APP_URL wajib dikonfigurasi.",
      "retry"
    );
  }

  let appOrigin: string;
  try {
    const parsedUrl = new URL(appUrl);
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      throw new Error("Protokol APP_URL tidak didukung.");
    }
    appOrigin = parsedUrl.origin;
  } catch {
    throw new EmailDeliveryError("APP_URL tidak valid.", "permanent");
  }

  const manageUrl = new URL("/profil", appOrigin).toString();
  const safeName = escapeHtml(reminder.name);
  const safeTitle = escapeHtml(reminder.eventTitle);
  const safeUrl = escapeHtml(manageUrl);
  const eventEndsAt = new Date(reminder.eventEndsAt);
  const listingExpiresAt = reminder.listingExpiresAt
    ? new Date(reminder.listingExpiresAt)
    : new Date(eventEndsAt.getTime() + 7 * 24 * 60 * 60 * 1000);
  const archiveExpiresAt = reminder.archiveExpiresAt
    ? new Date(reminder.archiveExpiresAt)
    : new Date(listingExpiresAt.getTime() + 24 * 60 * 60 * 1000);
  const formatEventDate = (date: Date) => date.toLocaleString("id-ID", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: reminder.eventTimeZone,
  });
  const formattedListingExpiry = formatEventDate(listingExpiresAt);
  const formattedArchiveTime = formatEventDate(archiveExpiresAt);

  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        from,
        to: [reminder.email],
        subject: "Pengingat masa tampil event Anda",
        html: `<p>Halo ${safeName},</p><p>Masa tampil event <strong>${safeTitle}</strong> berakhir pada ${formattedListingExpiry} (${reminder.eventTimeZone}). Setelah itu, event tersembunyi selama satu hari dan diarsipkan pada ${formattedArchiveTime}.</p><p>Silakan tinjau status dan pengelolaan event Anda di <a href="${safeUrl}">profil EventHub</a>.</p>`,
        text: `Halo ${reminder.name},\n\nMasa tampil event "${reminder.eventTitle}" berakhir pada ${formattedListingExpiry} (${reminder.eventTimeZone}). Setelah itu, event tersembunyi selama satu hari dan diarsipkan pada ${formattedArchiveTime}.\n\nTinjau status event Anda: ${manageUrl}`,
      }),
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
  } catch {
    throw new EmailDeliveryError(
      "Hasil pengiriman email tidak diketahui karena koneksi terputus.",
      "unknown"
    );
  }

  if (response.status === 429) {
    throw new EmailDeliveryError("Resend membatasi laju pengiriman email.", "retry");
  }
  if (response.status === 409) {
    throw new EmailDeliveryError(
      "Resend melaporkan konflik idempotency; periksa status pesan sebelum retry.",
      "unknown"
    );
  }
  if (!response.ok) {
    throw new EmailDeliveryError(
      `Resend menolak pengiriman email (HTTP ${response.status}).`,
      response.status >= 500 ? "unknown" : "permanent"
    );
  }

  let result: { id?: unknown };
  try {
    result = await response.json() as { id?: unknown };
  } catch {
    throw new EmailDeliveryError(
      "Resend menerima request tetapi responsnya tidak dapat dibaca.",
      "unknown"
    );
  }
  if (typeof result.id !== "string" || !result.id) {
    throw new EmailDeliveryError(
      "Resend menerima request tanpa mengembalikan ID pesan.",
      "unknown"
    );
  }

  return result.id;
}

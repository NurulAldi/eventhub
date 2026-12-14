import { query, queryOne } from "@/lib/db";
import { EmailDeliveryError, sendListingExpiryReminder } from "@/lib/email-monetization";
import { syncEventStatuses } from "@/lib/services/event-service";
import { removeInactiveEventsFromWishlists } from "@/lib/services/wishlist-service";

const EMAIL_BATCH_SIZE = 5;
const MAX_EMAIL_ATTEMPTS = 5;
const LOCK_DURATION_MINUTES = 30;

export interface LifecycleEmailRow {
  id: string;
  event_id: string;
  recipient_email: string;
  recipient_name: string;
  event_title: string;
  event_ends_at: Date | string;
  event_time_zone: string;
  listing_expires_at?: Date | string | null;
  archive_expires_at?: Date | string | null;
  dedupe_key?: string | null;
  attempt_count: number;
}

export type LifecycleEmailSender = typeof sendListingExpiryReminder;

export interface EventLifecycleJobResult {
  runId: string;
  remindersQueued: number;
  eventsArchived: number;
  remindersSent: number;
  remindersRetried: number;
  remindersNeedsReview: number;
  remindersDead: number;
  rateLimitBucketsRemoved: number;
}

export function getEmailRetryDelayMs(attemptCount: number): number {
  if (!Number.isInteger(attemptCount) || attemptCount < 1) {
    throw new Error("Nomor percobaan email tidak valid.");
  }
  return Math.min(6 * 60 * 60 * 1000, 15 * 60 * 1000 * 2 ** (attemptCount - 1));
}

async function queueDueReminders(): Promise<number> {
  const rows = await query(
    `INSERT INTO event_lifecycle_email_outbox (
       event_id, email_type, dedupe_key, recipient_email, recipient_name, event_title,
       event_ends_at, event_time_zone, listing_expires_at, archive_expires_at
     )
     SELECT e.id,
            'listing_expiry_reminder',
            'listing_expiry_reminder:' || to_char(
              COALESCE(e.listing_expires_at, e.event_ends_at + INTERVAL '7 days') AT TIME ZONE 'UTC',
              'YYYY-MM-DD"T"HH24:MI:SS"Z"'
            ),
            u.email,
            u.name,
            e.title,
            e.event_ends_at,
            e.time_zone,
            COALESCE(e.listing_expires_at, e.event_ends_at + INTERVAL '7 days'),
            COALESCE(e.archive_expires_at, e.event_ends_at + INTERVAL '8 days')
     FROM events e
     JOIN users u ON u.id = e.created_by
     WHERE e.event_type = 'event'
       AND e.status IN ('active', 'published', 'completed')
       AND e.archived_at IS NULL
       AND u.is_active = TRUE
       AND u.email_verified = TRUE
       AND COALESCE(e.listing_expires_at, e.event_ends_at + INTERVAL '7 days') <= CURRENT_TIMESTAMP + INTERVAL '1 day'
       AND COALESCE(e.listing_expires_at, e.event_ends_at + INTERVAL '7 days') > CURRENT_TIMESTAMP - INTERVAL '1 day'
     ON CONFLICT (event_id, dedupe_key) DO NOTHING
     RETURNING id`
  );
  return rows.length;
}

async function archiveExpiredEvents(): Promise<number> {
  const rows = await query(
    `WITH due_events AS (
       SELECT id
       FROM events
       WHERE event_type = 'event'
         AND archived_at IS NULL
         AND COALESCE(archive_expires_at, event_ends_at + INTERVAL '8 days') <= CURRENT_TIMESTAMP
         AND event_ends_at IS NOT NULL
       ORDER BY event_ends_at, id
       LIMIT 500
       FOR UPDATE SKIP LOCKED
     )
     UPDATE events e
     SET archived_at = CURRENT_TIMESTAMP,
         status = CASE
           WHEN e.status IN ('active', 'published') AND e.event_ends_at <= CURRENT_TIMESTAMP
           THEN 'completed'
           ELSE e.status
         END,
         updated_at = CURRENT_TIMESTAMP
     FROM due_events d
     WHERE e.id = d.id
     RETURNING e.id`
  );
  return rows.length;
}

async function claimDueReminders(): Promise<LifecycleEmailRow[]> {
  return query<LifecycleEmailRow>(
    `WITH due_emails AS (
       SELECT id
       FROM event_lifecycle_email_outbox
       WHERE status IN ('pending', 'retry')
         AND available_at <= CURRENT_TIMESTAMP
       ORDER BY available_at, id
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE event_lifecycle_email_outbox o
     SET status = 'sending',
         attempt_count = attempt_count + 1,
         locked_until = CURRENT_TIMESTAMP + ($2 * INTERVAL '1 minute'),
         updated_at = CURRENT_TIMESTAMP
     FROM due_emails d
     WHERE o.id = d.id
     RETURNING o.id, o.event_id, o.recipient_email, o.recipient_name,
             o.event_title, o.event_ends_at, o.event_time_zone,
             o.listing_expires_at, o.archive_expires_at, o.dedupe_key, o.attempt_count`,
    [EMAIL_BATCH_SIZE, LOCK_DURATION_MINUTES]
  );
}

export async function recoverStaleLifecycleEmails(emailIds?: string[]): Promise<number> {
  if (emailIds && emailIds.length === 0) return 0;
  const params: unknown[] = [];
  const idFilter = emailIds ? `AND id = ANY($1::bigint[])` : "";
  if (emailIds) params.push(emailIds);

  const rows = await query(
    `WITH recovered AS (
       UPDATE event_lifecycle_email_outbox
       SET status = 'needs_review',
           locked_until = NULL,
           last_error = COALESCE(last_error, 'Worker berhenti sebelum hasil pengiriman tersimpan; periksa log Resend sebelum retry.'),
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'sending'
         AND locked_until <= CURRENT_TIMESTAMP
         ${idFilter}
       RETURNING id, attempt_count, last_error
     )
     INSERT INTO event_lifecycle_email_attempts (
       outbox_id, attempt_number, outcome, error_message
     )
     SELECT id, attempt_count, 'needs_review', last_error
     FROM recovered
     RETURNING outbox_id`,
    params
  );
  return rows.length;
}

export async function deliverLifecycleReminder(
  job: LifecycleEmailRow,
  sendReminder: LifecycleEmailSender = sendListingExpiryReminder
): Promise<"sent" | "retry" | "needs_review" | "dead"> {
  let providerMessageId: string;
  try {
    const idempotencyKey = job.dedupe_key
      ? `event-lifecycle-reminder:${job.event_id}:${job.dedupe_key}`
      : `event-lifecycle-reminder:${job.event_id}`;
    providerMessageId = await sendReminder(
      {
        email: job.recipient_email,
        name: job.recipient_name,
        eventTitle: job.event_title,
        eventEndsAt: job.event_ends_at,
        eventTimeZone: job.event_time_zone,
        listingExpiresAt: job.listing_expires_at ?? undefined,
        archiveExpiresAt: job.archive_expires_at ?? undefined,
      },
      idempotencyKey
    );
  } catch (error) {
    const emailError = error instanceof EmailDeliveryError
      ? error
      : new EmailDeliveryError(
          error instanceof Error ? error.message : String(error),
          "unknown"
        );
    const nextStatus = emailError.disposition === "unknown"
      ? "needs_review"
      : emailError.disposition === "permanent" || job.attempt_count >= MAX_EMAIL_ATTEMPTS
        ? "dead"
        : "retry";
    const retryDelayMs = nextStatus === "retry"
      ? getEmailRetryDelayMs(job.attempt_count)
      : null;

    const recordedFailure = await query(
      `WITH updated AS (
         UPDATE event_lifecycle_email_outbox
         SET status = $2,
             available_at = CASE
               WHEN $2 = 'retry' THEN CURRENT_TIMESTAMP + ($3 * INTERVAL '1 millisecond')
               ELSE available_at
             END,
             locked_until = NULL,
             last_error = $4,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND status = 'sending'
         RETURNING id, attempt_count
       )
       INSERT INTO event_lifecycle_email_attempts (
         outbox_id, attempt_number, outcome, error_message
       )
       SELECT id, attempt_count, $2, $4
       FROM updated
       RETURNING outbox_id`,
      [job.id, nextStatus, retryDelayMs, emailError.message]
    );
    if (recordedFailure.length === 0) {
      throw new Error(`Attempt email ${job.id} kehilangan lease sebelum pencatatan hasil.`);
    }
    return nextStatus;
  }

  const recordedSuccess = await query(
    `WITH updated AS (
       UPDATE event_lifecycle_email_outbox
       SET status = 'sent',
           provider_message_id = $2,
           sent_at = CURRENT_TIMESTAMP,
           locked_until = NULL,
           last_error = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND status = 'sending'
       RETURNING id, attempt_count
     )
     INSERT INTO event_lifecycle_email_attempts (
       outbox_id, attempt_number, outcome, provider_message_id
     )
     SELECT id, attempt_count, 'sent', $2
     FROM updated
     RETURNING outbox_id`,
    [job.id, providerMessageId]
  );
  if (recordedSuccess.length === 0) {
    throw new Error(`Attempt email ${job.id} kehilangan lease sebelum pencatatan sukses.`);
  }
  return "sent";
}

export async function runEventLifecycleJob(): Promise<EventLifecycleJobResult> {
  const jobRun = await queryOne<{ id: string }>(
    `INSERT INTO cron_job_runs (job_name, status)
     VALUES ('event_lifecycle', 'running')
     RETURNING id`
  );
  if (!jobRun) throw new Error("Tidak dapat mencatat awal job event lifecycle.");

  try {
    await syncEventStatuses();
    const remindersQueued = await queueDueReminders();
    const eventsArchived = await archiveExpiredEvents();
    await removeInactiveEventsFromWishlists();
    await recoverStaleLifecycleEmails();
    const rateLimitBucketsRemoved = await query(
      `DELETE FROM rate_limit_buckets
       WHERE reset_at < CURRENT_TIMESTAMP - INTERVAL '1 day'
       RETURNING key_hash`
    );
    const emails = await claimDueReminders();
    const settledDeliveries = await Promise.allSettled(
      emails.map((email) => deliverLifecycleReminder(email))
    );
    const deliveryResults = settledDeliveries.flatMap((entry) => {
      if (entry.status === "fulfilled") return [entry.value];
      console.error("[LIFECYCLE_REMINDER_DELIVERY_ERROR]:", entry.reason);
      return [];
    });
    const result = {
      runId: jobRun.id,
      remindersQueued,
      eventsArchived,
      remindersSent: deliveryResults.filter((status) => status === "sent").length,
      remindersRetried: deliveryResults.filter((status) => status === "retry").length,
      remindersNeedsReview: deliveryResults.filter((status) => status === "needs_review").length,
      remindersDead: deliveryResults.filter((status) => status === "dead").length,
      rateLimitBucketsRemoved: rateLimitBucketsRemoved.length,
    };

    await query(
      `UPDATE cron_job_runs
       SET status = 'succeeded', completed_at = CURRENT_TIMESTAMP, result = $2
       WHERE id = $1`,
      [jobRun.id, result]
    );
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await query(
      `UPDATE cron_job_runs
       SET status = 'failed', completed_at = CURRENT_TIMESTAMP, error = $2
       WHERE id = $1`,
      [jobRun.id, message]
    );
    throw error;
  }
}

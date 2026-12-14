import { getPool } from "@/lib/db";
import { up as addEventScheduleAndArchive } from "@/lib/migrations/001_event_schedule_and_archive";
import { up as addDurableJobsAndRateLimits } from "@/lib/migrations/002_durable_jobs_and_rate_limits";
import { up as addEmailAttemptAudit } from "@/lib/migrations/003_email_attempt_audit";
import { up as addPendingEmailChange } from "@/lib/migrations/004_pending_email_change";
import { up as addEventStorageAssets } from "@/lib/migrations/005_event_storage_assets";
import { up as addProductsAndEntitlements } from "@/lib/migrations/006_products_and_entitlements";
import { up as addOrdersAndPayments } from "@/lib/migrations/007_orders_and_payments";
import { up as addPaidListingWindow } from "@/lib/migrations/008_paid_listing_window";
import { up as addEventPromotions } from "@/lib/migrations/009_event_promotions";
import { up as addPaymentOperations } from "@/lib/migrations/010_payment_operations";
import { up as addEmailOutboxDedupeAndReminders } from "@/lib/migrations/011_email_outbox_dedupe_and_reminders";
import { up as fixUserNotificationsCompositePk } from "@/lib/migrations/012_user_notifications_composite_pk";
import { up as addUsersEmailLowerUnique } from "@/lib/migrations/013_users_email_lower_unique";

const MIGRATIONS = [
  { version: "001_event_schedule_and_archive", up: addEventScheduleAndArchive },
  { version: "002_durable_jobs_and_rate_limits", up: addDurableJobsAndRateLimits },
  { version: "003_email_attempt_audit", up: addEmailAttemptAudit },
  { version: "004_pending_email_change", up: addPendingEmailChange },
  { version: "005_event_storage_assets", up: addEventStorageAssets },
  { version: "006_products_and_entitlements", up: addProductsAndEntitlements },
  { version: "007_orders_and_payments", up: addOrdersAndPayments },
  { version: "008_paid_listing_window", up: addPaidListingWindow },
  { version: "009_event_promotions", up: addEventPromotions },
  { version: "010_payment_operations", up: addPaymentOperations },
  { version: "011_email_outbox_dedupe_and_reminders", up: addEmailOutboxDedupeAndReminders },
  { version: "012_user_notifications_composite_pk", up: fixUserNotificationsCompositePk },
  { version: "013_users_email_lower_unique", up: addUsersEmailLowerUnique },
];

const MIGRATION_LOCK_ID = 74_351_910_271;

export async function runMigrations(): Promise<void> {
  const client = await getPool().connect();
  let lockAcquired = false;

  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    lockAcquired = true;
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(128) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    for (const migration of MIGRATIONS) {
      const result = await client.query(
        "SELECT version FROM schema_migrations WHERE version = $1",
        [migration.version]
      );
      if (result.rowCount) continue;

      await client.query("BEGIN");
      try {
        await migration.up(client);
        await client.query(
          "INSERT INTO schema_migrations (version) VALUES ($1)",
          [migration.version]
        );
        await client.query("COMMIT");
        console.info(`[database migration] Applied ${migration.version}`);
      } catch (error) {
        await client.query("ROLLBACK");
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`Database migration ${migration.version} failed: ${detail}`);
      }
    }
  } finally {
    try {
      if (lockAcquired) {
        await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
      }
    } finally {
      client.release();
    }
  }
}

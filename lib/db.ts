/**
 * Database connection layer for EventHub UNP
 * Menggunakan driver PostgreSQL resmi 'pg' dengan Connection Pooling.
 * Menghubungkan aplikasi langsung ke Database Server PostgreSQL (Lokal / Docker / Cloud).
 */

import { Pool, QueryResult, QueryResultRow } from "pg";
import fs from "fs";
import path from "path";

declare global {
  var __eventhub_pg_pool: Pool | undefined;
}

/**
 * Helper untuk membaca .env.local jika script dijalankan secara standalone (misal via tsx/node)
 */
export function ensureEnvLoaded(): void {
  if (process.env.DATABASE_URL && process.env.DIRECT_URL) return;

  const envFiles = [".env.local", ".env"];
  for (const file of envFiles) {
    const envPath = path.resolve(/*turbopackIgnore: true*/ process.cwd(), file);
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, "utf-8");
      for (const line of content.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx !== -1) {
          const key = trimmed.slice(0, eqIdx).trim();
          let val = trimmed.slice(eqIdx + 1).trim();
          if (
            (val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))
          ) {
            val = val.slice(1, -1);
          }
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      }
      if (process.env.DATABASE_URL) break;
    }
  }
}

/**
 * Validasi dan ambil konfigurasi connection string PostgreSQL dari environment
 */
export function getDatabaseUrl(): string {
  ensureEnvLoaded();

  const url = process.env.DATABASE_URL;
  if (!url || !url.trim()) {
    throw new Error(
      "[DATABASE_CONFIG_ERROR] Environment variable DATABASE_URL belum dikonfigurasi. " +
      "Pastikan Anda telah menyetel DATABASE_URL (misalnya: postgresql://postgres:postgrespassword@localhost:5432/eventhub) " +
      "di file .env.local atau environment hosting server."
    );
  }
  return url.trim();
}

/**
 * Singleton Connection Pool untuk Next.js
 * Mencegah exhaustion koneksi database saat Hot Module Replacement (HMR) di mode development
 */
export function getPool(): Pool {
  if (globalThis.__eventhub_pg_pool) {
    return globalThis.__eventhub_pg_pool;
  }

  const connectionString = getDatabaseUrl();
  const isCloudOrSsl =
    connectionString.includes("sslmode=require") ||
    connectionString.includes("neon.tech") ||
    connectionString.includes("supabase.co") ||
    connectionString.includes("supabase.com") ||
    connectionString.includes("pooler.supabase.com") ||
    process.env.DB_SSL === "true";
  const sslCa = process.env.DB_SSL_CA?.replace(/\\n/g, "\n");
  const sslRejectUnauthorized =
    process.env.DB_SSL_REJECT_UNAUTHORIZED?.toLowerCase() !== "false";

  if (isCloudOrSsl && !sslRejectUnauthorized) {
    console.warn(
      "[DATABASE_TLS_WARNING] TLS certificate verification is disabled. Prefer configuring DB_SSL_CA."
    );
  }

  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
    query_timeout: 15000,
    ssl: isCloudOrSsl
      ? {
          rejectUnauthorized: sslRejectUnauthorized,
          ...(sslCa ? { ca: sslCa } : {}),
        }
      : undefined,
  });

  pool.on("error", (err) => {
    console.error("[POSTGRESQL_POOL_ERROR] Unexpected error on idle client:", err);
  });

  globalThis.__eventhub_pg_pool = pool;
  return pool;
}

/**
 * Helper eksekusi query SQL terparameterisasi dengan return type aman
 */
export async function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params?: unknown[]
): Promise<T[]> {
  const pool = getPool();
  try {
    const result: QueryResult<T> = await pool.query<T>(
      sql,
      params as unknown[] | undefined
    );
    return result.rows || [];
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[POSTGRESQL_QUERY_FAILED]:", message);
    throw error;
  }
}

/**
 * Helper untuk query yang mengembalikan satu baris saja
 */
export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params?: unknown[]
): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

/**
 * Uji koneksi langsung ke PostgreSQL server
 */
export async function testConnection(): Promise<{
  ok: boolean;
  version?: string;
  database?: string;
  error?: string;
}> {
  try {
    const pool = getPool();
    const res = await pool.query<{ version: string; current_database: string }>(
      "SELECT version(), current_database();"
    );
    return {
      ok: true,
      version: res.rows[0]?.version,
      database: res.rows[0]?.current_database,
    };
  } catch (err: unknown) {
    let errorMsg = err instanceof Error ? err.message : String(err);
    if (errorMsg.includes("ENOTFOUND") && (errorMsg.includes("supabase.co") || getDatabaseUrl().includes("supabase.co"))) {
      errorMsg += "\n[SOLUSI]: Direct connection Supabase (db.*.supabase.co) hanya menyediakan DNS IPv6. " +
        "Karena jaringan/ISP Anda belum mendukung IPv6, ubah host pada DATABASE_URL ke Supavisor Connection Pooler yang mendukung IPv4 (misal: aws-0-eu-west-1.pooler.supabase.com:6543) dengan user postgres.[PROJECT_REF].";
    }
    return {
      ok: false,
      error: errorMsg,
    };
  }
}

/**
 * Inisialisasi skema tabel dan indeks pada PostgreSQL Server
 * Bersifat idempoten (aman dijalankan berulang kali)
 */
export async function initSchema(): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN;");
    await client.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name VARCHAR(150) NOT NULL,
        email VARCHAR(255) NOT NULL UNIQUE,
        university VARCHAR(255),
        nim VARCHAR(64),
        avatar_url TEXT,
        password_hash TEXT NOT NULL,
        role VARCHAR(16) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;`);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT TRUE;`);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_token_hash TEXT;`);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_expires_at TIMESTAMP WITH TIME ZONE;`);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_email VARCHAR(255);`);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower_unique
      ON users (LOWER(email));
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_pending_email_unique
      ON users (LOWER(pending_email))
      WHERE pending_email IS NOT NULL;
    `);
    await client.query(`ALTER TABLE users ALTER COLUMN university DROP NOT NULL;`);
    await client.query(`UPDATE users SET university = NULL WHERE role = 'admin';`);
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'users_university_required_for_user'
        ) THEN
          ALTER TABLE users
          ADD CONSTRAINT users_university_required_for_user
          CHECK (role = 'admin' OR NULLIF(BTRIM(university), '') IS NOT NULL);
        END IF;
      END $$;
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);`);

    // 1. Buat tabel events jika belum ada
    await client.query(`
      CREATE TABLE IF NOT EXISTS events (
        id VARCHAR(64) PRIMARY KEY,
        event_type VARCHAR(24) NOT NULL DEFAULT 'event' CHECK (event_type IN ('event', 'information')),
        title VARCHAR(255) NOT NULL,
        description TEXT NOT NULL,
        description_blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
        date VARCHAR(64) NOT NULL,
        duration_days INTEGER NOT NULL DEFAULT 1 CHECK (duration_days >= 1),
        time VARCHAR(64),
        location VARCHAR(255) NOT NULL,
        latitude DOUBLE PRECISION,
        longitude DOUBLE PRECISION,
        event_mode VARCHAR(16) NOT NULL DEFAULT 'offline',
        category VARCHAR(64) NOT NULL,
        image TEXT NOT NULL,
        price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
        organizer VARCHAR(255) NOT NULL,
        quota INTEGER NOT NULL DEFAULT 100 CHECK (quota >= 0),
        registered_count INTEGER NOT NULL DEFAULT 0 CHECK (registered_count >= 0),
        status VARCHAR(32) NOT NULL DEFAULT 'active',
        requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
        contact_pic VARCHAR(255),
        is_popular BOOLEAN NOT NULL DEFAULT FALSE,
        organizer_type VARCHAR(64),
        institution VARCHAR(255),
        organizer_contact VARCHAR(255),
        registration_deadline VARCHAR(64),
        registration_url TEXT,
        purpose TEXT,
        target_participants TEXT,
        speakers TEXT,
        facilities TEXT,
        rejection_reason TEXT,
        created_by UUID REFERENCES users(id),
        activated_at TIMESTAMP WITH TIME ZONE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS event_type VARCHAR(24) NOT NULL DEFAULT 'event' CHECK (event_type IN ('event', 'information'));`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS organizer_type VARCHAR(64);`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS institution VARCHAR(255);`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS duration_days INTEGER NOT NULL DEFAULT 1;`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS description_blocks JSONB NOT NULL DEFAULT '[]'::jsonb;`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS event_mode VARCHAR(16) NOT NULL DEFAULT 'offline';`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS organizer_contact VARCHAR(255);`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS registration_deadline VARCHAR(64);`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS registration_url TEXT;`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS purpose TEXT;`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS target_participants TEXT;`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS speakers TEXT;`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS facilities TEXT;`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS rejection_reason TEXT;`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS activated_at TIMESTAMP WITH TIME ZONE;`);
    await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id);`);

    // 2. Buat indeks performa events
    await client.query(`CREATE INDEX IF NOT EXISTS idx_events_category ON events(category);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_events_date ON events(date);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_events_status ON events(status);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_events_is_popular ON events(is_popular);`);

    // 3. Tabel event_registrations (Persistensi Registrasi Tiket)
    await client.query(`
      CREATE TABLE IF NOT EXISTS event_registrations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        event_id VARCHAR(64) NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        ticket_code VARCHAR(64) NOT NULL UNIQUE,
        ticket_status VARCHAR(32) NOT NULL DEFAULT 'active',
        qr_code_mock TEXT,
        registered_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT uq_event_registrations_user_event UNIQUE (user_id, event_id)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_event_reg_user ON event_registrations(user_id);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_event_reg_event ON event_registrations(event_id);`);

    // 4. Tabel user_wishlists (Persistensi Wishlist / Bookmark)
    await client.query(`
      CREATE TABLE IF NOT EXISTS user_wishlists (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        event_id VARCHAR(64) NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, event_id)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_wishlists_user ON user_wishlists(user_id);`);

    // 5. Tabel notification_preferences (Persistensi Preferensi Notifikasi)
    await client.query(`
      CREATE TABLE IF NOT EXISTS notification_preferences (
        user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        reminder_event BOOLEAN NOT NULL DEFAULT TRUE,
        update_event BOOLEAN NOT NULL DEFAULT TRUE,
        general_info BOOLEAN NOT NULL DEFAULT FALSE,
        event_reminders JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 6. Tabel user_notifications (Persistensi Notifikasi Terpusat)
    await client.query(`
      CREATE TABLE IF NOT EXISTS user_notifications (
        id VARCHAR(128) NOT NULL,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role VARCHAR(16) NOT NULL DEFAULT 'user',
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        href TEXT,
        read BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, id)
      );
    `);
    await client.query(`
      DO $$
      DECLARE
        pk_name text;
        pk_cols int;
      BEGIN
        SELECT c.conname, array_length(c.conkey, 1)
          INTO pk_name, pk_cols
        FROM pg_constraint c
        JOIN pg_class t ON c.conrelid = t.oid
        WHERE t.relname = 'user_notifications' AND c.contype = 'p';
        IF pk_name IS NOT NULL AND pk_cols = 1 THEN
          EXECUTE format('ALTER TABLE user_notifications DROP CONSTRAINT %I', pk_name);
          ALTER TABLE user_notifications ADD PRIMARY KEY (user_id, id);
        END IF;
      END $$;
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user_role ON user_notifications(user_id, role);`);

    await client.query("COMMIT;");
  } catch (error) {
    await client.query("ROLLBACK;");
    throw error;
  } finally {
    client.release();
  }
}

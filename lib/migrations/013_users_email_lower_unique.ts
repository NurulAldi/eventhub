import type { PoolClient } from "pg";

/**
 * Pastikan unique index case-insensitive pada public.users(LOWER(email)) tersedia
 * agar klausa ON CONFLICT (LOWER(email)) saat registrasi akun selalu valid.
 */
export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower_unique
      ON public.users (LOWER(email));
  `);
}

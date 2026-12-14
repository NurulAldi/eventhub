import type { PoolClient } from "pg";

/**
 * Pastikan primary key pada user_notifications adalah komposit (user_id, id)
 * agar klausa ON CONFLICT (user_id, id) di layanan notifikasi & wishlist valid.
 */
export async function up(client: PoolClient): Promise<void> {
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
      JOIN pg_namespace n ON t.relnamespace = n.oid
      WHERE n.nspname = 'public'
        AND t.relname = 'user_notifications'
        AND c.contype = 'p';

      IF pk_name IS NOT NULL AND pk_cols = 1 THEN
        EXECUTE format('ALTER TABLE public.user_notifications DROP CONSTRAINT %I', pk_name);
        ALTER TABLE public.user_notifications ADD PRIMARY KEY (user_id, id);
      ELSIF pk_name IS NULL THEN
        ALTER TABLE public.user_notifications ADD PRIMARY KEY (user_id, id);
      END IF;
    END $$;
  `);
}

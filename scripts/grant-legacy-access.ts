/**
 * Grant transisi akses posting untuk akun `user` aktif yang sudah ada (PR 3).
 *
 * Aturan (rancangan-implementasi-monet.md):
 *  - Snapshot akun aktif (is_active) role 'user' yang dibuat pada/sebelum waktu cutover.
 *    Tidak memakai email_verified dan tidak mengubahnya.
 *  - Setiap akun mendapat satu entitlement `legacy_rollout`, tepat 30 × 24 jam sejak cutover.
 *  - Idempoten: unique index (user_id) WHERE source='legacy_rollout' + ON CONFLICT DO NOTHING,
 *    jadi aman dijalankan ulang; akun yang sudah punya grant dilewati.
 *  - Akun yang dibuat setelah cutover tidak mendapat grant.
 *
 * Pemakaian:
 *   npx tsx scripts/grant-legacy-access.ts --cutover=2027-01-01T00:00:00+07:00          (dry-run)
 *   npx tsx scripts/grant-legacy-access.ts --cutover=2027-01-01T00:00:00+07:00 --apply  (tulis)
 * Cutover juga dapat diberikan lewat env MONETIZATION_CUTOVER_AT.
 *
 * Jalankan SETELAH `npm run db:migrate` dan SEBELUM MONETIZATION_ENABLED=true.
 */

import { getPool, testConnection } from "../lib/db";

const DAY_MS = 24 * 60 * 60 * 1000;
const LEGACY_DAYS = 30;

function readArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

function parseCutover(): Date {
  const raw = readArg("cutover") ?? process.env.MONETIZATION_CUTOVER_AT;
  if (!raw) {
    throw new Error("Cutover wajib: --cutover=<ISO-8601 dengan offset> atau env MONETIZATION_CUTOVER_AT.");
  }
  // Wajib menyertakan zona/offset agar tidak bergantung zona waktu mesin.
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(raw)) {
    throw new Error("Cutover harus memuat offset zona waktu, mis. 2027-01-01T00:00:00+07:00.");
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) throw new Error(`Cutover tidak valid: ${raw}`);
  return date;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const cutover = parseCutover();
  const expiresAt = new Date(cutover.getTime() + LEGACY_DAYS * DAY_MS);

  const connection = await testConnection();
  if (!connection.ok) throw new Error(`Koneksi database gagal: ${connection.error}`);

  console.log(`Mode      : ${apply ? "APPLY (menulis ke database)" : "DRY-RUN (tidak menulis)"}`);
  console.log(`Cutover   : ${cutover.toISOString()}`);
  console.log(`Berlaku   : ${cutover.toISOString()} → ${expiresAt.toISOString()} (${LEGACY_DAYS} × 24 jam)`);
  if (expiresAt.getTime() <= Date.now()) {
    console.warn("PERINGATAN: masa grant sudah lewat; grant tidak akan memberi akses aktif.");
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");

    const eligible = await client.query<{ total: string; already: string }>(
      `SELECT COUNT(*)::text AS total,
              COUNT(pe.id)::text AS already
         FROM users u
         LEFT JOIN posting_entitlements pe
           ON pe.user_id = u.id AND pe.source = 'legacy_rollout'
        WHERE u.role = 'user' AND u.is_active = TRUE AND u.created_at <= $1`,
      [cutover]
    );
    const total = Number(eligible.rows[0].total);
    const already = Number(eligible.rows[0].already);
    console.log(`Akun aktif eligible: ${total}; sudah punya grant legacy: ${already}; akan dibuat: ${total - already}`);

    if (!apply) {
      await client.query("ROLLBACK");
      console.log("Dry-run selesai. Tambahkan --apply untuk menulis.");
      return;
    }

    const inserted = await client.query<{ user_id: string; id: string }>(
      `INSERT INTO posting_entitlements (user_id, source, note, starts_at, expires_at)
       SELECT u.id, 'legacy_rollout', 'Grant transisi monetisasi', $1::timestamptz, $2::timestamptz
         FROM users u
        WHERE u.role = 'user' AND u.is_active = TRUE AND u.created_at <= $1
       ON CONFLICT (user_id) WHERE source = 'legacy_rollout' DO NOTHING
       RETURNING user_id, id`,
      [cutover, expiresAt]
    );

    if (inserted.rowCount) {
      await client.query(
        `INSERT INTO entitlement_audit (user_id, entitlement_id, action, detail)
         SELECT e.user_id, e.id, 'legacy_rollout',
                jsonb_build_object('cutover', $2::text, 'expiresAt', $3::text, 'days', $4::int)
           FROM posting_entitlements e
          WHERE e.id = ANY($1::uuid[])`,
        [inserted.rows.map((r) => r.id), cutover.toISOString(), expiresAt.toISOString(), LEGACY_DAYS]
      );
    }

    await client.query("COMMIT");
    console.log(`Selesai: ${inserted.rowCount ?? 0} grant legacy dibuat.`);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

main()
  .catch((error) => {
    console.error("Gagal menjalankan grant legacy:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => getPool().end());

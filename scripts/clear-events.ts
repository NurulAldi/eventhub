import { getPool } from "../lib/db";
import { runMigrations } from "../lib/migrations";
import { deleteStorageObjectPaths } from "../lib/services/storage-service";

/**
 * Mengambil object key yang telah dikaitkan dengan event melalui relasi aset tepercaya.
 */
export async function collectEventStorageObjectPaths(): Promise<string[]> {
  const result = await getPool().query<{ object_path: string }>(
    `SELECT object_path
     FROM event_storage_assets
    WHERE event_id IS NOT NULL`
  );
  return result.rows.map((row) => row.object_path);
}

async function main() {
  const pool = getPool();
  try {
    await runMigrations();
    const objectPaths = await collectEventStorageObjectPaths();
    const result = await pool.query("DELETE FROM events");
    console.log(`✓ ${result.rowCount ?? 0} data event dihapus dari database.`);
    if (objectPaths.length > 0) {
      const deletedImages = await deleteStorageObjectPaths(objectPaths);
      console.log(`✓ ${deletedImages.length} gambar event dihapus dari Supabase Storage.`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("✗ Gagal menghapus data event:", error);
  process.exitCode = 1;
});
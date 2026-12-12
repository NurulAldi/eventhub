import { ensureEnvLoaded, getPool, testConnection } from "../lib/db";
import { runMigrations } from "../lib/migrations";

async function main() {
  try {
    ensureEnvLoaded();
    const directUrl = process.env.DIRECT_URL?.trim();
    if (!directUrl) {
      throw new Error(
        "[DATABASE_CONFIG_ERROR] Environment variable DIRECT_URL belum dikonfigurasi. " +
        "Tambahkan DIRECT_URL pada .env.local untuk menjalankan migration database."
      );
    }
    process.env.DATABASE_URL = directUrl;

    const dbUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;
    console.log('Target Host:', dbUrl ? new URL(dbUrl).hostname : 'UNDEFINED');
    console.log('Target Port:', dbUrl ? new URL(dbUrl).port : 'UNDEFINED');

    const connection = await testConnection();
    if (!connection.ok) {
      throw new Error(`Koneksi database gagal: ${connection.error}`);
    }

    await runMigrations();
    console.log("Seluruh migration database berhasil diterapkan.");
  } catch (error) {
    console.error("Gagal menerapkan migration database:", error);
    process.exitCode = 1;
  } finally {
    await getPool().end();
  }
}

void main();

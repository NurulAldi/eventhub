import { getPool, testConnection } from "../lib/db";
import { runMigrations } from "../lib/migrations";

async function main() {
  try {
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

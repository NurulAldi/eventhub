/**
 * Helper Supabase Storage. Upload gambar event dilacak agar penghapusan event
 * hanya menghapus objek yang memang terasosiasi.
 */

import type { PoolClient } from "pg";
import { query } from "../db";

const DEFAULT_BUCKET = "event-images";

function getStorageConfig() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || DEFAULT_BUCKET;
  if (!supabaseUrl || !serviceRoleKey) return null;
  return { baseUrl: supabaseUrl.replace(/\/$/, ""), serviceRoleKey, bucket };
}

function getPublicPrefix(baseUrl: string, bucket: string) {
  return `${baseUrl}/storage/v1/object/public/${bucket}/`;
}

/**
 * Mengambil path objek storage dari URL publik Supabase Storage.
 * URL dari sumber lain (misalnya Unsplash) menghasilkan null dan tidak disentuh.
 */
export function getStorageObjectPath(imageUrl?: string | null): string | null {
  if (!imageUrl) return null;
  const config = getStorageConfig();
  if (!config) return null;

  const publicPrefix = getPublicPrefix(config.baseUrl, config.bucket);
  if (!imageUrl.startsWith(publicPrefix)) return null;

  let objectPath: string;
  try {
    objectPath = decodeURIComponent(imageUrl.slice(publicPrefix.length).split("?")[0]);
  } catch {
    return null;
  }
  // Jangan pernah mengirim path kosong atau path yang mencoba keluar dari bucket.
  if (!objectPath || objectPath.includes("..")) return null;
  return objectPath;
}

/**
 * Mencatat objek yang baru diunggah sebelum URL-nya dapat dipakai event.
 */
export async function registerStorageUpload(
  objectPath: string,
  ownerUserId: string
): Promise<void> {
  await query(
    `INSERT INTO event_storage_assets (object_path, owner_user_id)
     VALUES ($1, $2)`,
    [objectPath, ownerUserId]
  );
}

/**
 * Mengaitkan hanya objek event milik pengunggah dengan event yang dibuatnya.
 */
export async function associateEventStorageAssets(
  client: PoolClient,
  eventId: string,
  ownerUserId: string,
  imageUrls: Array<string | null | undefined>
): Promise<void> {
  const objectPaths = [...new Set(imageUrls
    .map((imageUrl) => getStorageObjectPath(imageUrl))
    .filter((objectPath): objectPath is string => objectPath !== null))];
  if (objectPaths.length === 0) return;

  await client.query(
    `UPDATE event_storage_assets
     SET event_id = $1
     WHERE owner_user_id = $2
       AND event_id IS NULL
       AND object_path = ANY($3::text[])`,
    [eventId, ownerUserId, objectPaths]
  );
}

/**
 * Menghapus hanya object key yang diambil dari relasi aset tepercaya di database.
 * Kegagalan tidak melempar error agar penghapusan event tetap berjalan.
 */
export async function deleteStorageObjectPaths(objectPaths: string[]): Promise<string[]> {
  const config = getStorageConfig();
  if (!config) return [];

  const safePaths = [...new Set(objectPaths.filter((objectPath) =>
    objectPath.startsWith("events/") &&
    !objectPath.includes("..") &&
    !objectPath.includes("\\")
  ))];
  if (safePaths.length === 0) return [];

  try {
    // Endpoint bulk delete: DELETE /storage/v1/object/{bucket} dengan body { prefixes }.
    const response = await fetch(`${config.baseUrl}/storage/v1/object/${config.bucket}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${config.serviceRoleKey}`,
        apikey: config.serviceRoleKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prefixes: safePaths }),
    });

    if (!response.ok) {
      console.error("[DELETE_STORAGE_OBJECTS_ERROR]:", await response.text().catch(() => ""));
      return [];
    }
    return safePaths;
  } catch (error) {
    console.error("[DELETE_STORAGE_OBJECTS_ERROR]:", error);
    return [];
  }
}
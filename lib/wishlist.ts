import { apiGetWishlist, apiToggleWishlist } from "./api";

const WISHLIST_CHANGE_EVENT = "eventhub-wishlist-change";
const WISHLIST_ERROR_EVENT = "eventhub-wishlist-error";

function getWishlistStorageKey(userId: string): string {
  return `eventhub_wishlist_${userId}`;
}

function readWishlistIds(userId: string): string[] {
  if (typeof window === "undefined" || !userId) return [];

  try {
    const saved = JSON.parse(localStorage.getItem(getWishlistStorageKey(userId)) || "[]");
    return Array.isArray(saved) && saved.every((id) => typeof id === "string") ? saved : [];
  } catch {
    return [];
  }
}

export function writeWishlistIds(userId: string, ids: string[]) {
  if (typeof window === "undefined" || !userId) return;
  const key = getWishlistStorageKey(userId);
  const newValue = JSON.stringify(ids);
  if (localStorage.getItem(key) === newValue) return;

  localStorage.setItem(key, newValue);
  window.dispatchEvent(new Event(WISHLIST_CHANGE_EVENT));
}

export function getWishlistIds(userId: string): string[] {
  return readWishlistIds(userId);
}

export function isEventInWishlist(userId: string, eventId: string): boolean {
  return readWishlistIds(userId).includes(eventId);
}

/**
 * Sinkronisasi wishlist pengguna dari PostgreSQL ke penyimpanan lokal
 */
export async function syncWishlistWithServer(userId: string): Promise<string[]> {
  if (!userId) return [];
  const seqAtStart = wishlistMutationSeq;
  try {
    const data = await apiGetWishlist();
    if (wishlistMutationSeq !== seqAtStart || pendingWishlistWrites > 0) {
      return readWishlistIds(userId);
    }
    writeWishlistIds(userId, data.ids);
    return data.ids;
  } catch (error) {
    console.error("Gagal menyinkronkan wishlist dari server:", error);
    return readWishlistIds(userId);
  }
}

/**
 * Membuang ID event dari salinan lokal wishlist.
 * Dipakai ketika server sudah menghapus event tidak aktif dari wishlist, supaya
 * status "Tersimpan" tidak tertinggal di perangkat ini.
 * @returns true jika ada perubahan pada penyimpanan lokal
 */
export function pruneWishlistIds(userId: string, removedIds: string[]): boolean {
  if (!userId || removedIds.length === 0) return false;
  const ids = readWishlistIds(userId);
  const nextIds = ids.filter((id) => !removedIds.includes(id));
  if (nextIds.length === ids.length) return false;
  wishlistMutationSeq += 1;
  writeWishlistIds(userId, nextIds);
  return true;
}

/**
 * Toggle bookmark/wishlist dengan persistensi database PostgreSQL
 */
let wishlistWriteQueue = Promise.resolve();
let pendingWishlistWrites = 0;
let wishlistMutationSeq = 0;
let wishlistSessionGen = 0;
let wishlistBatchSnapshot: string[] | null = null;

export function invalidateWishlistSession() {
  wishlistSessionGen += 1;
  pendingWishlistWrites = 0;
  wishlistBatchSnapshot = null;
}

export function getWishlistMutationSeq(): number {
  return wishlistMutationSeq;
}

export function hasPendingWishlistWrites(): boolean {
  return pendingWishlistWrites > 0;
}

export function toggleWishlist(userId: string, eventId: string): boolean {
  if (!userId || !eventId) return false;

  const ids = readWishlistIds(userId);
  const isSaved = ids.includes(eventId);
  const nextIds = isSaved ? ids.filter((id) => id !== eventId) : [...ids, eventId];

  // Optimistic update
  const sessionGen = wishlistSessionGen;
  wishlistMutationSeq += 1;
  if (pendingWishlistWrites === 0) {
    wishlistBatchSnapshot = ids;
  }
  writeWishlistIds(userId, nextIds);

  // Serialkan toggle agar response lama tidak menimpa perubahan wishlist berikutnya.
  pendingWishlistWrites += 1;
  wishlistWriteQueue = wishlistWriteQueue
    .catch(() => undefined)
    .then(async () => {
      if (sessionGen !== wishlistSessionGen) return;
      try {
        const res = await apiToggleWishlist(eventId, isSaved ? "remove" : "add");
        if (sessionGen !== wishlistSessionGen) return;
        if (pendingWishlistWrites === 1) {
          if (res && Array.isArray(res.ids)) {
            writeWishlistIds(userId, res.ids);
          }
          wishlistBatchSnapshot = null;
        }
      } catch (err) {
        if (sessionGen !== wishlistSessionGen) return;
        console.error("Gagal menyimpan wishlist ke database:", err);
        if (pendingWishlistWrites === 1 && wishlistBatchSnapshot !== null) {
          writeWishlistIds(userId, wishlistBatchSnapshot);
          wishlistBatchSnapshot = null;
        }
        if (typeof window !== "undefined") {
          const message = err instanceof Error ? err.message : "Gagal memperbarui wishlist.";
          window.dispatchEvent(new CustomEvent(WISHLIST_ERROR_EVENT, { detail: message }));
        }
      } finally {
        if (sessionGen === wishlistSessionGen) {
          pendingWishlistWrites = Math.max(0, pendingWishlistWrites - 1);
        }
      }
    });

  return !isSaved;
}

export function subscribeToWishlist(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", listener);
  window.addEventListener(WISHLIST_CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(WISHLIST_CHANGE_EVENT, listener);
  };
}

export function subscribeToWishlistError(listener: (message: string) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) => {
    const customEvent = event as CustomEvent<string>;
    listener(customEvent.detail || "Gagal memperbarui wishlist.");
  };
  window.addEventListener(WISHLIST_ERROR_EVENT, handler);
  return () => {
    window.removeEventListener(WISHLIST_ERROR_EVENT, handler);
  };
}

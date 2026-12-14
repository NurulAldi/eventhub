import type { Event } from "@/types";
import { getWishlistIds } from "@/lib/wishlist";
import { getSubmittedEvents, saveSubmittedEvent } from "@/lib/submissions";
import { getRegisteredTickets } from "@/lib/tickets";
import { getCalendarDaysDiff } from "@/lib/event-lifecycle";
import {
  apiGetNotificationPreferences,
  apiUpdateNotificationPreferences,
  apiGetNotifications,
  apiSyncNotifications,
  apiMarkNotificationRead,
  apiMarkAllNotificationsRead,
} from "./api";

export type NotificationRole = "user" | "admin";
export type ReminderTrigger = "7d" | "3d" | "1d";

export interface AppNotification {
  id: string;
  role: NotificationRole;
  title: string;
  message: string;
  href?: string;
  createdAt: string;
  read: boolean;
}

const notificationChangeEvent = "eventhub-notification-change";
const MAX_NOTIFICATIONS = 100;

function getNotificationsKey(userId: string): string {
  return `eventhub_notifications_${userId}`;
}

function getReminderPreferencesKey(userId: string): string {
  return `eventhub_reminder_preferences_${userId}`;
}

function getNotificationPrefsKey(userId: string): string {
  return `eventhub_notification_prefs_${userId}`;
}

function readCachedNotificationPrefs(userId: string): {
  reminderEvent: boolean;
  updateEvent: boolean;
} {
  if (typeof window === "undefined" || !userId) {
    return { reminderEvent: true, updateEvent: true };
  }
  try {
    const raw = JSON.parse(localStorage.getItem(getNotificationPrefsKey(userId)) || "{}");
    return {
      reminderEvent: typeof raw?.reminderEvent === "boolean" ? raw.reminderEvent : true,
      updateEvent: typeof raw?.updateEvent === "boolean" ? raw.updateEvent : true,
    };
  } catch {
    return { reminderEvent: true, updateEvent: true };
  }
}

function readCachedEventReminders(userId: string): Record<string, ReminderTrigger> {
  if (typeof window === "undefined" || !userId) return {};
  try {
    const raw = JSON.parse(localStorage.getItem(getReminderPreferencesKey(userId)) || "{}");
    return raw && typeof raw === "object" ? (raw as Record<string, ReminderTrigger>) : {};
  } catch {
    return {};
  }
}

export function readNotifications(userId: string): AppNotification[] {
  if (typeof window === "undefined" || !userId) return [];
  try {
    const value = JSON.parse(localStorage.getItem(getNotificationsKey(userId)) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function writeNotifications(userId: string, notifications: AppNotification[]) {
  if (typeof window === "undefined" || !userId) return;
  localStorage.setItem(getNotificationsKey(userId), JSON.stringify(notifications));
  window.dispatchEvent(new Event(notificationChangeEvent));
}

export function addNotification(userId: string, notification: Omit<AppNotification, "createdAt" | "read">) {
  const notifications = readNotifications(userId);
  if (notifications.some((item) => item.id === notification.id)) return;
  writeNotifications(userId, [
    { ...notification, createdAt: new Date().toISOString(), read: false },
    ...notifications,
  ].slice(0, MAX_NOTIFICATIONS));
}

export function getReminderPreferences(userId: string): Record<string, ReminderTrigger> {
  if (typeof window === "undefined" || !userId) return {};
  try {
    const value = JSON.parse(localStorage.getItem(getReminderPreferencesKey(userId)) || "{}");
    if (!value || typeof value !== "object") return {};
    const validTriggers: Record<string, ReminderTrigger> = {};
    Object.entries(value).forEach(([eventId, trigger]) => {
      if (trigger === "7d" || trigger === "3d" || trigger === "1d") {
        validTriggers[eventId] = trigger;
      }
    });
    return validTriggers;
  } catch {
    return {};
  }
}

let reminderWriteQueue = Promise.resolve();
let reminderMutationSeq = 0;
let pendingReminderWrites = 0;
let reminderSessionGen = 0;
let reminderBatchSnapshot: Record<string, ReminderTrigger> | null = null;

export function invalidateNotificationSession() {
  reminderSessionGen += 1;
  pendingReminderWrites = 0;
  reminderBatchSnapshot = null;
}

export function setReminderPreference(userId: string, eventId: string, trigger: ReminderTrigger | null) {
  if (!userId || !eventId) return;
  const sessionGen = reminderSessionGen;
  reminderMutationSeq += 1;
  const previousPreferences = getReminderPreferences(userId);
  if (pendingReminderWrites === 0) {
    reminderBatchSnapshot = previousPreferences;
  }
  pendingReminderWrites += 1;
  const preferences = { ...previousPreferences };
  if (trigger) preferences[eventId] = trigger;
  else delete preferences[eventId];

  localStorage.setItem(getReminderPreferencesKey(userId), JSON.stringify(preferences));
  window.dispatchEvent(new Event(notificationChangeEvent));

  // Serialkan write ke server agar klik berurutan tidak saling menimpa, dan rollback jika gagal.
  reminderWriteQueue = reminderWriteQueue
    .catch(() => undefined)
    .then(async () => {
      if (sessionGen !== reminderSessionGen) return;
      try {
        const latestPreferences = getReminderPreferences(userId);
        await apiUpdateNotificationPreferences({
          eventReminders: latestPreferences,
        });
        if (sessionGen === reminderSessionGen && pendingReminderWrites === 1) {
          reminderBatchSnapshot = null;
        }
      } catch (err) {
        if (sessionGen !== reminderSessionGen) return;
        console.error("Gagal menyimpan preferensi pengingat ke database:", err);
        if (pendingReminderWrites === 1 && reminderBatchSnapshot !== null) {
          localStorage.setItem(getReminderPreferencesKey(userId), JSON.stringify(reminderBatchSnapshot));
          window.dispatchEvent(new Event(notificationChangeEvent));
          reminderBatchSnapshot = null;
        }
      } finally {
        if (sessionGen === reminderSessionGen) {
          pendingReminderWrites = Math.max(0, pendingReminderWrites - 1);
        }
      }
    });
}

/**
 * Sinkronisasi notifikasi dan preferensi dari PostgreSQL
 */
function getNotifiedSubmissionsKey(userId: string): string {
  return `eventhub_notified_submissions_${userId}`;
}

export function getNotifiedSubmissionStatuses(userId: string): Record<string, string> {
  if (typeof window === "undefined" || !userId) return {};
  try {
    const value = JSON.parse(localStorage.getItem(getNotifiedSubmissionsKey(userId)) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

export function saveNotifiedSubmissionStatus(userId: string, eventId: string, status: string) {
  if (typeof window === "undefined" || !userId || !eventId) return;
  const current = getNotifiedSubmissionStatuses(userId);
  current[eventId] = status;
  localStorage.setItem(getNotifiedSubmissionsKey(userId), JSON.stringify(current));
}

export async function syncNotificationsWithServer(userId: string, role: NotificationRole): Promise<void> {
  if (!userId) return;
  const seqAtStart = reminderMutationSeq;
  try {
    const [prefs, notifs] = await Promise.all([
      apiGetNotificationPreferences().catch(() => null),
      apiSyncNotifications(role).catch(() => apiGetNotifications(role)),
    ]);

    if (prefs) {
      if (prefs.eventReminders && pendingReminderWrites === 0 && reminderMutationSeq === seqAtStart) {
        localStorage.setItem(getReminderPreferencesKey(userId), JSON.stringify(prefs.eventReminders));
      }
      localStorage.setItem(
        getNotificationPrefsKey(userId),
        JSON.stringify({
          reminderEvent: prefs.reminderEvent,
          updateEvent: prefs.updateEvent,
        })
      );
    }
    if (Array.isArray(notifs)) {
      const localNotifs = readNotifications(userId);

      // Pertahankan status 'read' hanya jika konten & timestamp notifikasi belum berubah di server
      const mergedServerNotifs = notifs.map((n) => {
        const local = localNotifs.find((l) => l.id === n.id);
        const sameContent =
          local &&
          local.message === n.message &&
          local.href === n.href &&
          local.createdAt === n.createdAt;
        return sameContent && local.read ? { ...n, read: true } : n;
      });

      // Pertahankan notifikasi lokal (mis. pengingat H-1/kuota) yang belum ada di server
      // agar status 'read: true' tidak hilang saat halaman dimuat ulang.
      const serverIds = new Set(mergedServerNotifs.map((n) => n.id));
      const remainingLocal = localNotifs.filter((n) => !serverIds.has(n.id));
      const combined = [...mergedServerNotifs, ...remainingLocal].slice(0, MAX_NOTIFICATIONS);

      writeNotifications(userId, combined);
    }
  } catch (error) {
    console.error("Gagal sinkronisasi notifikasi dengan server:", error);
    throw error;
  }
}

export function subscribeToNotifications(listener: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", listener);
  window.addEventListener(notificationChangeEvent, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(notificationChangeEvent, listener);
  };
}

export function getUnreadCount(userId: string, role: NotificationRole) {
  return readNotifications(userId).filter((item) => item.role === role && !item.read).length;
}

export function formatNotificationTime(createdAt: string, now = Date.now()): string {
  const createdTime = new Date(createdAt).getTime();
  if (!Number.isFinite(createdTime)) return "Waktu tidak diketahui";

  const elapsedSeconds = Math.max(0, Math.floor((now - createdTime) / 1000));
  if (elapsedSeconds < 60) return "Baru saja";
  if (elapsedSeconds < 3600) return `${Math.floor(elapsedSeconds / 60)} menit lalu`;
  if (elapsedSeconds < 86400) return `${Math.floor(elapsedSeconds / 3600)} jam lalu`;
  if (elapsedSeconds < 604800) return `${Math.floor(elapsedSeconds / 86400)} hari lalu`;

  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(createdTime));
}

export function markNotificationRead(userId: string, id: string) {
  const current = readNotifications(userId);
  const target = current.find((item) => item.id === id);
  const wasUnread = Boolean(target && !target.read);
  writeNotifications(userId, current.map((item) => (item.id === id ? { ...item, read: true } : item)));
  void apiMarkNotificationRead(id).catch((err) => {
    console.error("Gagal menandai notifikasi dibaca di server:", err);
    if (wasUnread) {
      writeNotifications(
        userId,
        readNotifications(userId).map((item) => (item.id === id ? { ...item, read: false } : item))
      );
    }
  });
}

export function markAllNotificationsRead(userId: string, role: NotificationRole) {
  const current = readNotifications(userId);
  const unreadIds = new Set(current.filter((item) => item.role === role && !item.read).map((item) => item.id));
  writeNotifications(userId, current.map((item) => (item.role === role ? { ...item, read: true } : item)));
  void apiMarkAllNotificationsRead(role).catch((err) => {
    console.error("Gagal menandai semua notifikasi dibaca di server:", err);
    if (unreadIds.size > 0) {
      writeNotifications(
        userId,
        readNotifications(userId).map((item) => (unreadIds.has(item.id) ? { ...item, read: false } : item))
      );
    }
  });
}

function daysUntil(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  if (![year, month, day].every(Number.isFinite)) return Number.NaN;

  const targetDay = Date.UTC(year, month - 1, day);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((targetDay - today) / 86400000);
}

export function generateNotifications(
  events: Event[],
  role: NotificationRole,
  userId: string,
  prefsOverride?: { reminderEvent?: boolean; updateEvent?: boolean }
) {
  if (role === "admin") {
    events.filter((event) => event.status === "pending_review").forEach((event) => {
      addNotification(userId, {
        id: `admin-submission-${event.id}`,
        role,
        title: "Pengajuan baru",
        message: `Pengajuan event ${event.title} telah dikirim atau diperbarui dan menunggu review.`,
        href: `/event/${event.id}`,
      });
    });
    return;
  }

  const cachedPrefs = readCachedNotificationPrefs(userId);
  const reminderEnabled = prefsOverride?.reminderEvent ?? cachedPrefs.reminderEvent;
  const updateEnabled = prefsOverride?.updateEvent ?? cachedPrefs.updateEvent;
  const eventReminders = readCachedEventReminders(userId);

  const wishlistIds = new Set(getWishlistIds(userId));
  const registeredEventIds = new Set(getRegisteredTickets(userId).map((t) => t.eventId));

  events.forEach((event) => {
    if (event.eventType === "information") return;
    const isInterested = wishlistIds.has(event.id) || registeredEventIds.has(event.id);
    const trigger = eventReminders[event.id];
    const triggerDays = trigger === "7d" ? 7 : trigger === "3d" ? 3 : trigger === "1d" ? 1 : null;
    if (!isInterested && triggerDays === null) return;

    if (event.status === "cancelled") {
      if (updateEnabled && isInterested) {
        addNotification(userId, {
          id: `cancelled-${event.id}`,
          role,
          title: "Event dibatalkan",
          message: `Event ${event.title} telah dibatalkan oleh penyelenggara.`,
          href: `/event/${event.id}`,
        });
      }
      return;
    }
    if (event.status === "rejected" || event.status === "completed" || !reminderEnabled) return;

    const deadlineDays = getCalendarDaysDiff(event.registrationDeadline, new Date(), event.timeZone);
    const eventDays = getCalendarDaysDiff(event.date, new Date(), event.timeZone);

    // H-1 deadline pendaftaran
    if (isInterested && deadlineDays === 1) {
      addNotification(userId, {
        id: `reminder-deadline-h-1-${event.id}-${event.registrationDeadline}`,
        role,
        title: "H-1 Deadline Pendaftaran",
        message: `Pendaftaran untuk event ${event.title} akan ditutup besok (${event.registrationDeadline}). Jangan sampai ketinggalan!`,
        href: `/event/${event.id}`,
      });
    }

    // H-1 pelaksanaan event
    if ((isInterested || triggerDays === 1) && eventDays === 1) {
      addNotification(userId, {
        id: `reminder-event-h-1-${event.id}-${event.date}`,
        role,
        title: "H-1 Tanggal Pelaksanaan",
        message: `Event ${event.title} akan dilaksanakan besok (${event.date}). Siapkan diri Anda!`,
        href: `/event/${event.id}`,
      });
    }

    // Hari H pelaksanaan event
    if (isInterested && eventDays === 0) {
      addNotification(userId, {
        id: `reminder-event-today-${event.id}-${event.date}`,
        role,
        title: "Event Berlangsung Hari Ini",
        message: `Event ${event.title} berlangsung hari ini! Selamat mengikuti acara.`,
        href: `/event/${event.id}`,
      });
    }

    // Pengingat kustom per-event (7d / 3d)
    if (triggerDays !== null && triggerDays > 1 && eventDays === triggerDays) {
      addNotification(userId, {
        id: `reminder-custom-${trigger}-${event.id}-${event.date}`,
        role,
        title: `Pengingat Event H-${triggerDays}`,
        message: `Event ${event.title} akan dilaksanakan ${triggerDays} hari lagi (${event.date}).`,
        href: `/event/${event.id}`,
      });
    }

    const registeredCount = event.registeredCount || 0;
    const quota = event.quota ?? 0;
    const percentage = quota > 0 ? Math.floor((registeredCount / quota) * 100) : 0;
    if (isInterested && quota > 0 && percentage >= 90 && registeredCount < quota) {
      addNotification(userId, {
        id: `quota-90-${event.id}`,
        role,
        title: "Kuota hampir penuh",
        message: `Kuota ${event.title} telah terisi ${percentage}%.`,
        href: `/event/${event.id}`,
      });
    }
  });

  const notifiedStatuses = getNotifiedSubmissionStatuses(userId);

  getSubmittedEvents(userId).forEach((submission) => {
    const latestSubmission = events.find((event) => event.id === submission.id) || submission;
    if (latestSubmission.id !== submission.id) return;
    if (latestSubmission.status !== submission.status) saveSubmittedEvent(userId, latestSubmission);

    const status = latestSubmission.status || "pending_review";
    // Jika status pengajuan belum berubah dari yang sudah pernah dinotifikasikan, jangan buat notifikasi baru
    if (notifiedStatuses[latestSubmission.id] === status) {
      return;
    }

    const statusNotification: Record<string, { title: string; message: string }> = {
      pending_review: {
        title: "Pengajuan event diterima",
        message: `Pengajuan event ${latestSubmission.title} berhasil dikirim dan sedang ditinjau.`,
      },
      needs_revision: {
        title: "Event perlu diperbaiki",
        message: `Pengajuan event ${latestSubmission.title} perlu dilengkapi sebelum dapat dipublikasikan.`,
      },
      rejected: {
        title: "Event ditolak",
        message: `Pengajuan event ${latestSubmission.title} ditolak. ${latestSubmission.rejectionReason || "Lihat alasan penolakan."}`,
      },
      active: {
        title: "Event disetujui",
        message: `Event ${latestSubmission.title} telah disetujui dan sekarang tampil di EventHub Kampus.`,
      },
      completed: {
        title: "Event selesai",
        message: `Event ${latestSubmission.title} telah berstatus selesai.`,
      },
      cancelled: {
        title: "Event dibatalkan",
        message: `Event ${latestSubmission.title} telah dibatalkan oleh penyelenggara.`,
      },
    };
    const notification = statusNotification[status];
    if (!notification) return;

    addNotification(userId, {
      id: `submission-${latestSubmission.id}-${status}`,
      role,
      ...notification,
      href: "/profil",
    });

    // Simpan status yang telah dinotifikasikan agar tidak muncul berulang kali setiap membuka notifikasi
    saveNotifiedSubmissionStatus(userId, latestSubmission.id, status);
  });
}

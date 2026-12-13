"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiGetEvents } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import {
  AppNotification,
  generateNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  readNotifications,
  subscribeToNotifications,
  syncNotificationsWithServer,
  formatNotificationTime,
} from "@/lib/notifications";

export default function NotificationsPage() {
  const { user, isLoading: isAuthLoading } = useAuth();
  const router = useRouter();
  const role = user?.role === "admin" ? "admin" : user?.role === "user" ? "user" : null;
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [currentTime, setCurrentTime] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadedRole, setLoadedRole] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    if (isAuthLoading) return;
    if (!role) {
      router.replace("/login");
      return;
    }
    const authenticatedRole = role;
    const userId = user?.id;
    if (!userId) return;
    const authenticatedUserId = userId;
    let mounted = true;
    const refresh = () => setNotifications(readNotifications(authenticatedUserId).filter((item) => item.role === authenticatedRole));
    async function load() {
      if (mounted) {
        setCurrentTime(Date.now());
        setSyncError(null);
      }
      // Sinkronkan notifikasi dari PostgreSQL Server
      await syncNotificationsWithServer(authenticatedUserId, authenticatedRole);
      const events = await apiGetEvents({ status: "Semua" });
      generateNotifications(events, authenticatedRole, authenticatedUserId);
      if (mounted) {
        refresh();
        setIsLoading(false);
        setLoadedRole(authenticatedRole);
      }
    }
    void load().catch((error) => {
      console.error("Gagal memuat notifikasi:", error);
      if (mounted) {
        refresh();
        setSyncError("Gagal menyinkronkan notifikasi terbaru dari server. Menampilkan notifikasi tersimpan.");
        setIsLoading(false);
        setLoadedRole(authenticatedRole);
      }
    });
    const unsubscribe = subscribeToNotifications(refresh);
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 60_000);
    return () => {
      mounted = false;
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [isAuthLoading, role, router, user?.id]);

  if (isAuthLoading) {
    return (
      <main className="flex-1 max-w-4xl w-full mx-auto px-6 lg:px-16 py-10">
        <div className="animate-pulse">
          <div className="h-8 w-40 rounded bg-[#E4DCCF]" />
          <div className="mt-2 h-4 w-80 max-w-full rounded bg-[#F0E9DC]" />
        </div>
        <div className="mt-8 flex flex-col gap-3 animate-pulse">
          {[1, 2, 3].map((item) => (
            <div key={item} className="h-28 rounded-xl border border-[#E4DCCF] bg-[#F0E9DC]" />
          ))}
        </div>
      </main>
    );
  }

  if (!role) return null;

  if (isLoading || loadedRole !== role) {
    return (
      <main className="flex-1 max-w-4xl w-full mx-auto px-6 lg:px-16 py-10">
        <div className="animate-pulse">
          <div className="h-8 w-40 rounded bg-[#E4DCCF]" />
          <div className="mt-2 h-4 w-80 max-w-full rounded bg-[#F0E9DC]" />
        </div>
        <div className="mt-8 flex flex-col gap-3 animate-pulse">
          {[1, 2, 3].map((item) => (
            <div key={item} className="h-28 rounded-xl border border-[#E4DCCF] bg-[#F0E9DC]" />
          ))}
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 max-w-4xl w-full mx-auto px-6 lg:px-16 py-10">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#29374A]">Notifikasi</h1>
          <p className="mt-1 text-sm text-[#6F7580]">Informasi penting berdasarkan aktivitas dan pengingat Anda.</p>
        </div>
        <button type="button" onClick={() => { if (!user?.id) return; markAllNotificationsRead(user.id, role); setNotifications(readNotifications(user.id).filter((item) => item.role === role)); }} className="text-xs font-semibold underline">
          Tandai semua dibaca
        </button>
      </div>
      <div className="flex flex-col gap-3">
        {syncError && (
          <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-xs sm:text-sm text-amber-800">
            {syncError}
          </div>
        )}
        {notifications.length === 0 && <div className="p-8 text-center bg-[#FFFCF6] border border-[#E4DCCF] rounded-xl text-sm text-[#6F7580]">Belum ada notifikasi.</div>}
        {notifications.map((notification) => (
          <div key={notification.id} className={`p-4 rounded-xl border shadow-sm ${notification.read ? "bg-[#FFFCF6] border-[#E4DCCF]" : "card-coral"}`}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className={`font-bold text-sm ${notification.read ? "text-[#29374A]" : "card-heading-coral"}`}>{notification.title}</h2>
                <time dateTime={notification.createdAt} className="mt-1 block text-[11px] text-[#92959C]">
                  {formatNotificationTime(notification.createdAt, currentTime)}
                </time>
                <p className="mt-1 text-sm text-[#6F7580]">{notification.message}</p>
                {notification.href && <Link href={notification.href} onClick={() => { if (user?.id) markNotificationRead(user.id, notification.id); }} className="inline-block mt-2 text-xs font-semibold underline">Lihat Detail</Link>}
              </div>
              {!notification.read && <button type="button" onClick={() => { if (!user?.id) return; markNotificationRead(user.id, notification.id); setNotifications(readNotifications(user.id).filter((item) => item.role === role)); }} className="text-[11px] font-semibold text-blue-700">Tandai dibaca</button>}
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}

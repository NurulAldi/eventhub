"use client";

import { useEffect } from "react";
import { apiGetEvents } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { generateNotifications, syncNotificationsWithServer } from "@/lib/notifications";
import { syncWishlistWithServer } from "@/lib/wishlist";
import { syncTicketsWithServer } from "@/lib/tickets";

export default function NotificationBootstrap() {
  const { user } = useAuth();
  const role = user?.role === "admin" ? "admin" : user?.role === "user" ? "user" : null;
  const userId = user?.id;

  useEffect(() => {
    if (!role || !userId) return;
    let active = true;
    const controller = new AbortController();

    const loadData = async () => {
      try {
        // Sync wishlist, tickets, and notifications with PostgreSQL server
        await Promise.allSettled([
          syncWishlistWithServer(userId),
          syncTicketsWithServer(userId),
          syncNotificationsWithServer(userId, role),
        ]);

        if (!active || controller.signal.aborted || role !== "user") return;
        const events = await apiGetEvents({ status: "Semua" }, controller.signal);
        if (active) generateNotifications(events, role, userId);
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        if (error instanceof DOMException && error.name === "AbortError") return;
        console.warn("Gagal melakukan preload notifikasi:", error);
      }
    };

    void loadData();
    return () => {
      active = false;
      controller.abort();
    };
  }, [role, userId]);

  return null;
}

"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { invalidateWishlistSession } from "@/lib/wishlist";
import { invalidateNotificationSession } from "@/lib/notifications";

function clearLastOrderSessionStorage() {
  if (typeof window === "undefined") return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (key && (key === "eventhub_last_order" || key.startsWith("eventhub_last_order:"))) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // Abaikan error akses sessionStorage (mis. mode privat)
  }
}

export type UserRole = "guest" | "user" | "admin";

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  university?: string;
  avatarUrl?: string | null;
  role: UserRole;
  avatarText: string;
  /** Hanya untuk tampilan; penegakan akses dilakukan server. Hanya ada untuk role "user". */
  postingAccess?: {
    active: boolean;
    expiresAt: string | null;
    enforced: boolean;
  };
}

interface AuthContextType {
  user: UserProfile | null;
  isLoggedIn: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<UserProfile>;
  register: (data: { name: string; email: string; university?: string; password: string }) => Promise<void>;
  updateProfile: (data: { name: string; email?: string; avatarUrl?: string | null; university?: string | null }) => Promise<void>;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
  /**
   * Logout dengan reload penuh ke beranda.
   * Parameter redirectTo dipakai untuk variasi tombol, default "/".
   */
  logoutAndRedirect: (redirectTo?: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const authSeqRef = useRef(0);
  const prevUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    const currentId = user?.id ?? null;
    if (prevUserIdRef.current !== currentId) {
      if (prevUserIdRef.current !== null) {
        invalidateWishlistSession();
        invalidateNotificationSession();
      }
      prevUserIdRef.current = currentId;
    }
  }, [user?.id]);

  useEffect(() => {
    let active = true;
    const seq = authSeqRef.current;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 12_000);

    fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Sesi gagal diperiksa.");
        const data = await response.json().catch(() => ({}));
        if (!active || authSeqRef.current !== seq) return;
        setUser(data.user ? { ...data.user, avatarText: data.user.name.slice(0, 2).toUpperCase() } : null);
      })
      .catch(() => {
        if (active && authSeqRef.current === seq) setUser(null);
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, []);

  const login = async (email: string, password: string): Promise<UserProfile> => {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Login gagal.");
    const profile = { ...data, avatarText: data.name.slice(0, 2).toUpperCase() } as UserProfile;
    authSeqRef.current += 1;
    invalidateWishlistSession();
    invalidateNotificationSession();
    setUser(profile);
    setIsLoading(false);
    return profile;
  };

  const register = async (data: { name: string; email: string; university?: string; password: string }) => {
    const response = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Registrasi gagal.");
  };

  const refreshUser = useCallback(async () => {
    const seq = ++authSeqRef.current;
    try {
      const response = await fetch("/api/auth/me", { cache: "no-store" });
      if (!response.ok || authSeqRef.current !== seq) return;
      const data = await response.json().catch(() => ({}));
      if (authSeqRef.current !== seq) return;
      setUser(data.user ? { ...data.user, avatarText: data.user.name.slice(0, 2).toUpperCase() } : null);
    } catch {
      // Pertahankan state user saat ini jika pemeriksaan sesi gagal sementara.
    }
  }, []);

  const updateProfile = async (data: {
    name: string;
    email?: string;
    avatarUrl?: string | null;
    university?: string | null;
  }) => {
    const response = await fetch("/api/user/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) {
        authSeqRef.current += 1;
        invalidateWishlistSession();
        invalidateNotificationSession();
        setUser(null);
      } else if (response.status === 503) {
        await refreshUser();
      }
      throw new Error(result.error || "Gagal memperbarui profil.");
    }
    authSeqRef.current += 1;
    setUser((prev) => ({
      ...(prev ?? { role: "user" as UserRole }),
      ...result,
      avatarText: result.name ? result.name.slice(0, 2).toUpperCase() : "U",
    }));
  };

  const logout = async () => {
    const response = await fetch("/api/auth/logout", { method: "POST" });
    if (!response.ok) throw new Error("Logout gagal.");
    authSeqRef.current += 1;
    clearLastOrderSessionStorage();
    invalidateWishlistSession();
    invalidateNotificationSession();
    setUser(null);
    setIsLoading(false);
  };

  /**
   * Logout lalu memuat ulang aplikasi ke halaman tujuan (default beranda).
   * Reload penuh dipakai agar seluruh state di memori (notifikasi, wishlist,
   * tiket, cache halaman) ikut bersih, bukan hanya state user. Cookie sesi sudah
   * terhapus di server sebelum reload sehingga sesi tidak kembali aktif.
   */
  const logoutAndRedirect = async (redirectTo = "/") => {
    try {
      await logout();
    } catch (error) {
      // Tetap lanjutkan reload: cookie sesi mungkin sudah terhapus sebagian.
      console.error("Logout gagal:", error);
    } finally {
      window.location.assign(redirectTo);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoggedIn: !!user,
        isLoading,
        login,
        register,
        updateProfile,
        refreshUser,
        logout,
        logoutAndRedirect,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

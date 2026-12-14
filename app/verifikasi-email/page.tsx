"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";

type VerificationState = "verifying" | "success" | "error";

export default function VerifyEmailPage() {
  const { user, refreshUser } = useAuth();
  const [state, setState] = useState<VerificationState>("verifying");
  const [message, setMessage] = useState("Memverifikasi alamat email...");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const token = window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname);
    void (async () => {
      try {
        const response = await fetch("/api/auth/verify-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Verifikasi email gagal.");
        await refreshUser();
        setState("success");
        setMessage(result.message);
      } catch (error) {
        setState("error");
        setMessage(error instanceof Error ? error.message : "Verifikasi email gagal.");
      }
    })();
  }, [refreshUser]);

  return (
    <div className="flex-1 flex flex-col items-center justify-center py-12 px-6 bg-[#F7F4EE]">
      <div className="w-full max-w-[480px] p-8 sm:p-10 card-sand border rounded-xl shadow-sm flex flex-col gap-5">
        <h1 className="text-2xl font-extrabold text-[#29374A] tracking-tight">
          Verifikasi Email
        </h1>
        <p
          role={state === "error" ? "alert" : "status"}
          className={`text-sm ${state === "error" ? "text-red-700" : "text-[#6F7580]"}`}
        >
          {message}
        </p>
        {state === "success" && (
          <Link
            href={user ? "/profil" : "/login"}
            className="w-full py-3 bg-[#315E9E] text-white text-center font-bold text-sm rounded-md hover:bg-[#244777] transition"
          >
            {user ? "Kembali ke Profil" : "Masuk Sekarang"}
          </Link>
        )}
        {state === "error" && (
          <Link href={user ? "/profil" : "/register"} className="text-sm font-bold text-[#315E9E] hover:underline">
            {user ? "Kembali ke Profil" : "Kembali ke pendaftaran"}
          </Link>
        )}
      </div>
    </div>
  );
}

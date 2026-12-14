"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import ConfirmDialog from "@/components/ConfirmDialog";

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [needsEmailVerification, setNeedsEmailVerification] = useState(false);
  const [showForgotModal, setShowForgotModal] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setErrorMsg("");
    setInfoMsg("");
    setNeedsEmailVerification(false);

    if (!email || !password) {
      setErrorMsg("Mohon isi email kampus dan kata sandi Anda.");
      return;
    }

    setIsLoading(true);
    try {
      const authenticatedUser = await login(email, password);
      setNeedsEmailVerification(false);
      router.push(authenticatedUser.role === "admin" ? "/dashboard" : "/profil");
    } catch (error) {
      setIsLoading(false);
      const message = error instanceof Error ? error.message : "Login gagal.";
      setErrorMsg(message);
      setNeedsEmailVerification(message.toLowerCase().includes("belum diverifikasi"));
    }
  };

  const handleResendVerification = async () => {
    if (isResending || !email.trim()) return;
    setIsResending(true);
    setInfoMsg("");
    try {
      const response = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Email verifikasi gagal dikirim.");
      setErrorMsg("");
      setNeedsEmailVerification(false);
      setInfoMsg(result.message);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : "Email verifikasi gagal dikirim.");
    } finally {
      setIsResending(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col items-center justify-center py-12 px-6 bg-[#F7F4EE]">
      <div className="w-full max-w-[480px] p-8 sm:p-10 card-sand border rounded-xl shadow-sm flex flex-col gap-6">
        {/* Header - Matching login.html */}
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-extrabold text-[#29374A] tracking-tight">
            Masuk Akun
          </h1>
          <p className="text-xs sm:text-sm text-[#6F7580]">
            Silakan masuk menggunakan email kampus terdaftarmu.
          </p>
        </div>

        <div className="h-px bg-[#E4DCCF]" />

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-md flex flex-col gap-2">
            <span>{errorMsg}</span>
            {needsEmailVerification && (
              <button
                type="button"
                disabled={isResending || !email.trim()}
                onClick={handleResendVerification}
                className="w-fit font-bold text-[#315E9E] hover:underline disabled:opacity-60 cursor-pointer"
              >
                {isResending ? "Mengirim ulang..." : "Kirim ulang email verifikasi"}
              </button>
            )}
          </div>
        )}
        {infoMsg && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-md">
            {infoMsg}
          </div>
        )}

        {/* Login Form */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="email"
              className="text-xs font-bold text-[#29374A] uppercase tracking-wide"
            >
              Email
            </label>
            <div className="relative">
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@email.com"
                required
                className="w-full px-3.5 py-3 text-xs sm:text-sm bg-[#F7F4EE] border border-[#E4DCCF] rounded-md focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E] transition"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="password"
                className="text-xs font-bold text-[#29374A] uppercase tracking-wide"
              >
                Password
              </label>
              <button
                type="button"
                onClick={() => setShowForgotModal(true)}
                className="text-xs text-[#6F7580] hover:text-[#29374A] cursor-pointer"
              >
                Lupa Password?
              </button>
            </div>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              required
              className="w-full px-3.5 py-3 text-xs sm:text-sm bg-[#F7F4EE] border border-[#E4DCCF] rounded-md focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E] transition"
            />
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="mt-2 w-full py-3 bg-[#315E9E] text-white font-bold text-sm rounded-md hover:bg-[#244777] transition cursor-pointer disabled:opacity-50 shadow-xs"
          >
            {isLoading ? "Memverifikasi..." : "Masuk Sekarang"}
          </button>
        </form>

        {/* Footer Link */}
        <div className="text-center text-xs sm:text-sm text-[#6F7580] flex items-center justify-center gap-1.5 pt-2 border-t border-[#ECE5DA]">
          <span>Belum punya akun?</span>
          <Link href="/register" className="font-bold text-[#29374A] hover:underline">
            Daftar Sekarang
          </Link>
        </div>
      </div>

      <ConfirmDialog
        open={showForgotModal}
        onClose={() => setShowForgotModal(false)}
        onConfirm={() => setShowForgotModal(false)}
        variant="info"
        title="Bantuan Pemulihan Akun"
        description="Fitur reset kata sandi mandiri belum tersedia saat ini. Silakan hubungi administrator EventHub untuk bantuan pemulihan akun Anda."
        confirmLabel="Mengerti"
        hideCancel
      />
    </div>
  );
}

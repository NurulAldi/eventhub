"use client";

import { useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";

export default function RegisterPage() {
  const { register } = useAuth();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [university, setUniversity] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [isResending, setIsResending] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setErrorMsg("");
    setInfoMsg("");

    if (!name.trim() || !email.trim() || !university.trim() || !password) {
      setErrorMsg("Mohon lengkapi seluruh formulir registrasi termasuk universitas.");
      return;
    }

    if (password !== confirmPassword) {
      setErrorMsg("Kata sandi dan konfirmasi kata sandi tidak cocok.");
      return;
    }

    if (password.length < 8) {
      setErrorMsg("Kata sandi minimal 8 karakter.");
      return;
    }

    setIsLoading(true);
    try {
      await register({ name: name.trim(), email: email.trim(), university: university.trim(), password });
      setInfoMsg(`Email verifikasi telah dikirim ke ${email.trim()}. Verifikasi email sebelum masuk.`);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : "Registrasi gagal.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (isResending) return;
    setErrorMsg("");
    setInfoMsg("");
    setIsResending(true);
    try {
      const response = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Email verifikasi gagal dikirim.");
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
        {/* Header - Matching register.html */}
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-extrabold text-[#29374A] tracking-tight">
            Buat Akun Baru
          </h1>
          <p className="text-xs sm:text-sm text-[#6F7580]">
            Daftar untuk mulai menemukan event kampus terbaik.
          </p>
        </div>

        <div className="h-px bg-[#E4DCCF]" />

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-md">
            {errorMsg}
          </div>
        )}
        {infoMsg && (
          <div className="p-3 bg-blue-50 border border-blue-200 text-blue-800 text-xs rounded-md" role="status">
            {infoMsg}
          </div>
        )}

        {/* Register Form */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {/* Nama Lengkap */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="name"
              className="text-xs font-bold text-[#29374A] uppercase tracking-wide"
            >
              Nama Lengkap
            </label>
            <input
              id="name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Masukkan nama lengkap Anda"
              required
              className="w-full px-3.5 py-3 text-xs sm:text-sm bg-[#F7F4EE] border border-[#E4DCCF] rounded-md focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E] transition"
            />
          </div>

          {/* Email */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="email"
              className="text-xs font-bold text-[#29374A] uppercase tracking-wide"
            >
              Email
            </label>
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

          {/* Universitas / Instansi */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="university"
              className="text-xs font-bold text-[#29374A] uppercase tracking-wide"
            >
              Universitas / Instansi
            </label>
            <input
              id="university"
              type="text"
              value={university}
              onChange={(e) => setUniversity(e.target.value)}
              placeholder="Contoh: Universitas Indonesia / PT Telkom"
              required
              className="w-full px-3.5 py-3 text-xs sm:text-sm bg-[#F7F4EE] border border-[#E4DCCF] rounded-md focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E] transition"
            />
          </div>

          {/* Password */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="password"
              className="text-xs font-bold text-[#29374A] uppercase tracking-wide"
            >
              Password
            </label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimal 8 karakter"
              required
              className="w-full px-3.5 py-3 text-xs sm:text-sm bg-[#F7F4EE] border border-[#E4DCCF] rounded-md focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E] transition"
            />
          </div>

          {/* Konfirmasi Password */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="confirmPassword"
              className="text-xs font-bold text-[#29374A] uppercase tracking-wide"
            >
              Konfirmasi Password
            </label>
            <input
              id="confirmPassword"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Ulangi kata sandi"
              required
              className="w-full px-3.5 py-3 text-xs sm:text-sm bg-[#F7F4EE] border border-[#E4DCCF] rounded-md focus:bg-[#FFFCF6] focus:outline-none focus:border-[#315E9E] transition"
            />
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="mt-2 w-full py-3 bg-[#315E9E] text-white font-bold text-sm rounded-md hover:bg-[#244777] transition cursor-pointer disabled:opacity-50 shadow-xs"
          >
            {isLoading ? "Mendaftarkan Akun..." : "Daftar Sekarang"}
          </button>
        </form>

        <button
          type="button"
          onClick={handleResendVerification}
          disabled={isResending || !email.trim()}
          className="text-xs font-bold text-[#315E9E] hover:underline cursor-pointer disabled:opacity-50"
        >
          {isResending ? "Mengirim ulang..." : "Kirim ulang email verifikasi"}
        </button>

        {/* Footer Link */}
        <div className="text-center text-xs sm:text-sm text-[#6F7580] flex items-center justify-center gap-1.5 pt-2 border-t border-[#ECE5DA]">
          <span>Sudah memiliki akun?</span>
          <Link href="/login" className="font-bold text-[#29374A] hover:underline">
            Masuk Sekarang
          </Link>
        </div>
      </div>
    </div>
  );
}

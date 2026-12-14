"use client";

import { useEffect } from "react";
import Link from "next/link";
import {
  PAYMENT_ACTIVATION_DETAIL,
  PAYMENT_ACTIVATION_MESSAGE,
} from "@/lib/monetization/config";

export interface SelectedPaymentPlan {
  name: string;
  priceIdr: number;
  durationDays?: number;
  categoryLabel?: string;
}

interface PaymentActivationModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedPlan?: SelectedPaymentPlan | null;
}

const formatRupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;

export default function PaymentActivationModal({
  isOpen,
  onClose,
  selectedPlan,
}: PaymentActivationModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-activation-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 border border-amber-200 text-amber-700">
              <svg
                className="h-6 w-6"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
            </div>
            <div>
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                Informasi Layanan
              </span>
              <h2
                id="payment-activation-title"
                className="mt-1 text-lg font-bold text-gray-900"
              >
                Aktivasi Pembayaran Otomatis
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup informasi"
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 transition cursor-pointer"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {selectedPlan && (
          <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              {selectedPlan.categoryLabel && (
                <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">
                  {selectedPlan.categoryLabel}
                </p>
              )}
              <p className="text-sm font-bold text-gray-900 truncate">{selectedPlan.name}</p>
              {selectedPlan.durationDays && (
                <p className="text-xs text-gray-500">Masa aktif {selectedPlan.durationDays} hari</p>
              )}
            </div>
            <p className="shrink-0 text-base font-extrabold text-gray-900">
              {formatRupiah(selectedPlan.priceIdr)}
            </p>
          </div>
        )}

        <div
          role="status"
          className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950"
        >
          <p className="text-sm font-bold">{PAYMENT_ACTIVATION_MESSAGE}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-amber-900">
            {PAYMENT_ACTIVATION_DETAIL}
          </p>
        </div>

        <div className="mt-5 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-gray-700 hover:bg-gray-50 transition cursor-pointer"
          >
            Mengerti
          </button>
          <Link
            href="/kontak"
            onClick={onClose}
            className="inline-flex items-center justify-center rounded-lg bg-blue-700 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-blue-800 transition"
          >
            Hubungi Pengelola
          </Link>
        </div>
      </div>
    </div>
  );
}

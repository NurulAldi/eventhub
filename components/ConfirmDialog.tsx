"use client";

import React, { useEffect, useId, useRef } from "react";

export type ConfirmDialogVariant = "danger" | "warning" | "primary" | "info";

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description?: React.ReactNode;
  variant?: ConfirmDialogVariant;
  confirmLabel?: string;
  cancelLabel?: string;
  hideCancel?: boolean;
  isLoading?: boolean;
  loadingLabel?: string;
  confirmDisabled?: boolean;
  /** Optional highlighted target item card (e.g. event title, user name, order ID) */
  subject?: {
    label?: string;
    title: string;
    subtitle?: string;
  };
  /** Optional warning callout box */
  warningText?: string;
  /** Optional inline error message */
  errorMessage?: string | null;
  /** Optional custom content (e.g. form inputs for refund/reason) */
  children?: React.ReactNode;
  maxWidthClass?: string;
}

const VARIANT_STYLES: Record<
  ConfirmDialogVariant,
  {
    iconBg: string;
    iconColor: string;
    confirmBtn: string;
    warningBox: string;
    accentBar: string;
  }
> = {
  danger: {
    iconBg: "bg-red-50 border-red-200/80",
    iconColor: "text-red-600",
    confirmBtn:
      "bg-red-600 hover:bg-red-700 active:bg-red-800 text-white focus-visible:outline-red-500/40",
    warningBox: "bg-red-50/80 border-red-200/80 text-red-700",
    accentBar: "bg-red-600",
  },
  warning: {
    iconBg: "bg-amber-50 border-amber-200/80",
    iconColor: "text-amber-600",
    confirmBtn:
      "bg-amber-600 hover:bg-amber-700 active:bg-amber-800 text-white focus-visible:outline-amber-500/40",
    warningBox: "bg-amber-50/80 border-amber-200/80 text-amber-800",
    accentBar: "bg-amber-500",
  },
  primary: {
    iconBg: "bg-[#EDF2F9] border-[#C8D7EC]",
    iconColor: "text-[#244777]",
    confirmBtn:
      "bg-[#244777] hover:bg-[#1C385E] active:bg-[#162C4B] text-white",
    warningBox: "bg-[#EDF2F9]/80 border-[#C8D7EC] text-[#244777]",
    accentBar: "bg-[#244777]",
  },
  info: {
    iconBg: "bg-[#F7F4EE] border-[#E4DCCF]",
    iconColor: "text-[#315E9E]",
    confirmBtn:
      "bg-[#315E9E] hover:bg-[#244777] active:bg-[#1C385E] text-white",
    warningBox: "bg-[#F7F4EE] border-[#E4DCCF] text-[#29374A]",
    accentBar: "bg-[#315E9E]",
  },
};

function VariantIcon({ variant }: { variant: ConfirmDialogVariant }) {
  if (variant === "danger") {
    return (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
        />
      </svg>
    );
  }
  if (variant === "warning") {
    return (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
        />
      </svg>
    );
  }
  if (variant === "primary") {
    return (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
        />
      </svg>
    );
  }
  return (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
      />
    </svg>
  );
}

export default function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  variant = "primary",
  confirmLabel = "Konfirmasi",
  cancelLabel = "Batal",
  hideCancel = false,
  isLoading = false,
  loadingLabel = "Memproses...",
  confirmDisabled = false,
  subject,
  warningText,
  errorMessage,
  children,
  maxWidthClass = "max-w-md",
}: ConfirmDialogProps) {
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    // Focus first form input if present, otherwise cancel (safer for destructive) or confirm
    const timer = window.setTimeout(() => {
      const firstInput = panelRef.current?.querySelector<HTMLElement>(
        "input:not([type='hidden']):not([disabled]), textarea:not([disabled]), select:not([disabled])"
      );
      if (firstInput) {
        firstInput.focus();
      } else if (!hideCancel && cancelBtnRef.current) {
        cancelBtnRef.current.focus();
      } else {
        confirmBtnRef.current?.focus();
      }
    }, 10);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isLoading) {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus?.();
    };
  }, [open, isLoading, onClose, hideCancel]);

  if (!open) return null;

  const styles = VARIANT_STYLES[variant];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[#1B2533]/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isLoading) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        className={`relative w-full ${maxWidthClass} bg-[#FFFCF6] border border-[#E4DCCF] rounded-2xl shadow-[0_24px_60px_-15px_rgba(41,55,74,0.28)] overflow-hidden animate-in fade-in zoom-in-95 duration-150`}
      >
        {/* Top subtle accent bar */}
        <div className={`h-1 w-full ${styles.accentBar}`} />

        {/* Body */}
        <div className="p-6 flex flex-col gap-4">
          {/* Header */}
          <div className="flex items-start gap-3.5">
            <div
              className={`shrink-0 w-10 h-10 rounded-xl border flex items-center justify-center ${styles.iconBg} ${styles.iconColor}`}
            >
              <VariantIcon variant={variant} />
            </div>

            <div className="flex-1 min-w-0 pt-0.5">
              <h3
                id={titleId}
                className="text-base font-extrabold text-[#29374A] leading-snug tracking-tight"
              >
                {title}
              </h3>
              {description && (
                <div
                  id={descId}
                  className="mt-1.5 text-xs sm:text-[13px] text-[#6F7580] leading-relaxed"
                >
                  {description}
                </div>
              )}
            </div>

            {!isLoading && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup dialog"
                className="shrink-0 -mt-1 -mr-1 p-1.5 rounded-lg text-[#92959C] hover:text-[#29374A] hover:bg-[#F0E9DC]/70 transition cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>

          {/* Highlighted Subject Card */}
          {subject && (
            <div className="rounded-xl bg-[#F7F4EE] border border-[#E4DCCF] px-3.5 py-2.5 flex flex-col gap-0.5">
              {subject.label && (
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#92959C]">
                  {subject.label}
                </span>
              )}
              <span className="text-xs sm:text-sm font-bold text-[#29374A] break-words">
                {subject.title}
              </span>
              {subject.subtitle && (
                <span className="text-[11px] text-[#6F7580] break-all">
                  {subject.subtitle}
                </span>
              )}
            </div>
          )}

          {/* Custom Form / Content */}
          {children}

          {/* Warning Callout */}
          {warningText && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed flex items-start gap-2 ${styles.warningBox}`}
            >
              <svg className="w-4 h-4 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
                />
              </svg>
              <span>{warningText}</span>
            </div>
          )}

          {/* Inline Error Message */}
          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
            >
              {errorMessage}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-[#F7F4EE]/80 border-t border-[#ECE5DA] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
          {!hideCancel && (
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={onClose}
              disabled={isLoading}
              className="w-full sm:w-auto px-4 py-2 rounded-lg border border-[#E4DCCF] bg-[#FFFCF6] text-[#29374A] text-xs font-semibold hover:bg-[#F0E9DC] transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {cancelLabel}
            </button>
          )}
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={() => void onConfirm()}
            disabled={isLoading || confirmDisabled}
            className={`w-full sm:w-auto px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 disabled:cursor-not-allowed ${styles.confirmBtn}`}
          >
            {isLoading && (
              <svg className="w-3.5 h-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
            )}
            <span>{isLoading ? loadingLabel : confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

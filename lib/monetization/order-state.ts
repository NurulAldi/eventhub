/**
 * State machine order + keputusan hasil dari status provider.
 * Fungsi murni (tanpa I/O) agar semua aturan dapat diuji.
 */

export const ORDER_STATUSES = [
  "pending",
  "paid",
  "failed",
  "cancelled",
  "expired",
  "paid_late",
  "refund_pending",
  "partially_refunded",
  "refunded",
  "disputed",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending: ["paid", "failed", "cancelled", "expired", "paid_late"],
  // Callback sah yang terlambat boleh mengubah expired → paid (diputuskan dari paid_at provider).
  expired: ["paid", "paid_late"],
  failed: ["paid_late"],
  cancelled: ["paid_late"],
  paid: ["refund_pending", "partially_refunded", "refunded", "disputed"],
  paid_late: ["refund_pending", "refunded", "disputed"],
  refund_pending: ["paid", "partially_refunded", "refunded", "disputed"],
  partially_refunded: ["refund_pending", "refunded", "disputed"],
  disputed: ["paid", "refunded"],
  refunded: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function isOrderStatus(value: string): value is OrderStatus {
  return (ORDER_STATUSES as readonly string[]).includes(value);
}

export interface OutcomeInput {
  currentStatus: OrderStatus;
  /** transaction_status dari Midtrans (hasil Status API). */
  providerStatus: string;
  fraudStatus?: string | null;
  /** Waktu pembayaran otoritatif dari provider; wajib untuk pembayaran sukses. */
  paidAt: Date | null;
  expiresAt: Date;
}

export interface Outcome {
  /** null = tidak ada perubahan status. */
  target: OrderStatus | null;
  /** true = manfaat (entitlement) harus diberikan. */
  grantBenefit: boolean;
  /** Perlu ditinjau manusia (mis. fraud challenge, refund/chargeback). */
  needsReview?: string;
}

const NO_CHANGE: Outcome = { target: null, grantBenefit: false };

export function decideOutcome(input: OutcomeInput): Outcome {
  const { currentStatus: current, providerStatus: status, fraudStatus, paidAt, expiresAt } = input;

  const isSuccess =
    status === "settlement" || (status === "capture" && (!fraudStatus || fraudStatus === "accept"));

  if (isSuccess) {
    if (!paidAt) {
      return { ...NO_CHANGE, needsReview: "Pembayaran sukses tanpa waktu bayar dari provider." };
    }
    if (current === "pending" || current === "expired") {
      return paidAt.getTime() <= expiresAt.getTime()
        ? { target: "paid", grantBenefit: true }
        : { target: "paid_late", grantBenefit: false, needsReview: "Dibayar setelah batas waktu; perlu refund." };
    }
    if (current === "failed" || current === "cancelled") {
      return {
        target: "paid_late",
        grantBenefit: false,
        needsReview: `Pembayaran tiba setelah order ${current}; perlu refund/rekonsiliasi.`,
      };
    }
    return NO_CHANGE; // sudah paid/paid_late/refund*/disputed: duplikat tidak berefek
  }

  switch (status) {
    case "capture": // fraud challenge
      return { ...NO_CHANGE, needsReview: "Transaksi kartu menunggu review fraud (challenge)." };
    case "pending":
      return NO_CHANGE;
    case "deny":
    case "failure":
      return current === "pending" ? { target: "failed", grantBenefit: false } : NO_CHANGE;
    case "cancel":
      return current === "pending" ? { target: "cancelled", grantBenefit: false } : NO_CHANGE;
    case "expire":
      return current === "pending" ? { target: "expired", grantBenefit: false } : NO_CHANGE;
    case "refund":
      return canTransition(current, "refunded")
        ? { target: "refunded", grantBenefit: false, needsReview: "Refund terdeteksi; tinjau sisa manfaat." }
        : NO_CHANGE;
    case "partial_refund":
      if (current === "partially_refunded") {
        return { ...NO_CHANGE, needsReview: "Refund parsial tambahan terdeteksi." };
      }
      return canTransition(current, "partially_refunded")
        ? { target: "partially_refunded", grantBenefit: false, needsReview: "Refund parsial terdeteksi." }
        : NO_CHANGE;
    case "chargeback":
    case "partial_chargeback":
      if (canTransition(current, "disputed")) {
        return { target: "disputed", grantBenefit: false, needsReview: "Chargeback/sengketa terdeteksi." };
      }
      if (current !== "disputed") {
        return { ...NO_CHANGE, needsReview: "Chargeback/sengketa terdeteksi." };
      }
      return NO_CHANGE;
    default:
      return { ...NO_CHANGE, needsReview: `Status provider tidak dikenal: ${status}` };
  }
}

import { canTransition, type OrderStatus } from "@/lib/monetization/order-state";

/** Aturan refund (murni, dapat diuji). Nominal dalam rupiah bulat. */

const REFUNDABLE: readonly OrderStatus[] = [
  "paid",
  "paid_late",
  "refund_pending",
  "partially_refunded",
];

export interface RefundPlanInput {
  orderStatus: OrderStatus;
  orderAmount: number;
  /** Total refund yang sudah dikonfirmasi. */
  alreadyRefunded: number;
  /** Nominal diminta; kosong = sisa penuh. */
  requested?: number | null;
  /** Izinkan pencatatan refund manual saat status order sudah 'refunded' dari webhook provider. */
  allowOutOfBandRefunded?: boolean;
}

export type RefundPlan =
  | { ok: true; amount: number; full: boolean; nextStatus: OrderStatus }
  | { ok: false; error: string };

export function planRefund(input: RefundPlanInput): RefundPlan {
  const { orderStatus, orderAmount, alreadyRefunded, allowOutOfBandRefunded } = input;
  const isOutOfBandRefunded = Boolean(allowOutOfBandRefunded) && orderStatus === "refunded" && alreadyRefunded < orderAmount;
  if (!REFUNDABLE.includes(orderStatus) && !isOutOfBandRefunded) {
    return { ok: false, error: `Order berstatus ${orderStatus} tidak dapat direfund.` };
  }
  const remaining = orderAmount - alreadyRefunded;
  if (remaining <= 0) return { ok: false, error: "Order sudah direfund penuh." };

  const amount = input.requested ?? remaining;
  if (!Number.isInteger(amount) || amount < 1) {
    return { ok: false, error: "Nominal refund harus bilangan bulat positif." };
  }
  if (amount > remaining) {
    return { ok: false, error: `Nominal melebihi sisa yang dapat direfund (${remaining}).` };
  }

  const full = amount === remaining;
  const nextStatus: OrderStatus = isOutOfBandRefunded
    ? "refunded"
    : full
      ? "refunded"
      : "partially_refunded";
  if (isOutOfBandRefunded || (orderStatus === "partially_refunded" && nextStatus === "partially_refunded")) {
    return { ok: true, amount, full, nextStatus };
  }
  if (!canTransition(orderStatus, nextStatus)) {
    return {
      ok: false,
      error:
        orderStatus === "paid_late"
          ? "Pembayaran terlambat hanya dapat direfund penuh."
          : `Transisi ${orderStatus} → ${nextStatus} tidak diizinkan.`,
    };
  }
  return { ok: true, amount, full, nextStatus };
}

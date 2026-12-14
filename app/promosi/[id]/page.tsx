import { Suspense } from "react";
import { connection } from "next/server";
import { isAutomatedPaymentActive } from "@/lib/monetization/config";
import PromosiClient from "./PromosiClient";

async function PromosiLoader({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  const { id } = await params;
  const automatedPaymentActive = isAutomatedPaymentActive();

  return (
    <PromosiClient
      id={id}
      automatedPaymentActive={automatedPaymentActive}
    />
  );
}

export default function PromosiPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<main className="mx-auto max-w-2xl px-4 py-16 text-sm text-[#6F7580]">Memuat…</main>}>
      <PromosiLoader params={params} />
    </Suspense>
  );
}

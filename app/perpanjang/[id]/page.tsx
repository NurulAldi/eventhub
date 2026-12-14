import { Suspense } from "react";
import { connection } from "next/server";
import { isAutomatedPaymentActive } from "@/lib/monetization/config";
import PerpanjangClient from "./PerpanjangClient";

async function PerpanjangLoader({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  const { id } = await params;
  const automatedPaymentActive = isAutomatedPaymentActive();

  return (
    <PerpanjangClient
      id={id}
      automatedPaymentActive={automatedPaymentActive}
    />
  );
}

export default function PerpanjangPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<main className="mx-auto max-w-2xl px-4 py-16 text-sm text-[#6F7580]">Memuat…</main>}>
      <PerpanjangLoader params={params} />
    </Suspense>
  );
}

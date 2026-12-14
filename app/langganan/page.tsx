import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { getPublicSubscriptionCatalog } from "@/lib/monetization/catalog";
import { isAutomatedPaymentActive } from "@/lib/monetization/config";
import LanggananClient from "./LanggananClient";

export const metadata: Metadata = {
  title: "Paket & Langganan",
  description:
    "Daftar lengkap paket langganan hak posting, perpanjangan masa tayang, dan layanan promosi event beserta harga resmi di EventHub Kampus.",
};

function LanggananFallback() {
  return (
    <div className="bg-gray-50 flex-1">
      <div className="max-w-6xl mx-auto px-6 lg:px-8 py-12 space-y-6 animate-pulse">
        <div className="h-8 w-72 rounded bg-gray-200" />
        <div className="h-4 w-full max-w-xl rounded bg-gray-200" />
        <div className="grid gap-5 md:grid-cols-2 pt-4">
          <div className="h-64 rounded-2xl bg-white border border-gray-200" />
          <div className="h-64 rounded-2xl bg-white border border-gray-200" />
        </div>
      </div>
    </div>
  );
}

async function LanggananLoader() {
  await connection();
  const [products, automatedPaymentActive] = await Promise.all([
    getPublicSubscriptionCatalog(),
    Promise.resolve(isAutomatedPaymentActive()),
  ]);

  return (
    <LanggananClient
      products={products}
      automatedPaymentActive={automatedPaymentActive}
    />
  );
}

export default function LanggananPage() {
  return (
    <Suspense fallback={<LanggananFallback />}>
      <LanggananLoader />
    </Suspense>
  );
}

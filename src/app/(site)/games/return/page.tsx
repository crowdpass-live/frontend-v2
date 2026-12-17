import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ReturnFallback } from "./ReturnFallback";

export const metadata: Metadata = {
  title: "Payment",
  robots: { index: false, follow: false },
};

type Search = { reference?: string; trxref?: string; paymentReference?: string };

/**
 * Where the gateway sends a games buyer back. Providers disagree on the
 * parameter (Paystack: `reference`/`trxref`, Monnify: `paymentReference`);
 * with none, the reference remembered before leaving is used.
 */
export default async function GamesReturnPage({ searchParams }: { searchParams: Promise<Search> }) {
  const q = await searchParams;
  const reference = q.reference ?? q.trxref ?? q.paymentReference;
  if (reference) redirect(`/games/orders/${encodeURIComponent(reference)}?paid=1`);
  return <ReturnFallback />;
}

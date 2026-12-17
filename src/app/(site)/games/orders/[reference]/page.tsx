import type { Metadata } from "next";
import { Container } from "@/components/ui";
import { GameOrderView } from "./GameOrderView";

export const metadata: Metadata = {
  title: "Your game passes",
  // The reference is the credential, as for tickets: no index, no referrer.
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

/** The link in the passes email, and where the gateway returns a buyer. */
export default async function GameOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ reference: string }>;
  searchParams: Promise<{ paid?: string }>;
}) {
  const { reference } = await params;
  const { paid } = await searchParams;
  return (
    <main className="flex flex-1 flex-col pb-16">
      <Container className="flex flex-col gap-6 pt-6 lg:pt-12">
        <GameOrderView reference={reference} fromCheckout={paid === "1"} />
      </Container>
    </main>
  );
}

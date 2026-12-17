import type { Metadata } from "next";
import { requireUser } from "@/lib/session";
import { CashierBooth } from "@/components/games/CashierBooth";

export const metadata: Metadata = { title: "Cash booth" };

export default async function Page({ params }: { params: Promise<{ eventId: string }> }) {
  await requireUser();
  const { eventId } = await params;
  return <CashierBooth eventId={eventId} />;
}

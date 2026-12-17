import type { Metadata } from "next";
import { requireUser } from "@/lib/session";
import { AttendantScanner } from "@/components/games/AttendantScanner";

export const metadata: Metadata = { title: "Game scanner" };

export default async function Page({ params }: { params: Promise<{ eventId: string }> }) {
  const user = await requireUser();
  const { eventId } = await params;
  return <AttendantScanner eventId={eventId} userId={user.id} />;
}

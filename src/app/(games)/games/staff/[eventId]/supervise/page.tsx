import type { Metadata } from "next";
import { requireUser } from "@/lib/session";
import { SupervisorDesk } from "@/components/games/SupervisorDesk";

export const metadata: Metadata = { title: "Cash desk" };

export default async function Page({ params }: { params: Promise<{ eventId: string }> }) {
  const user = await requireUser();
  const { eventId } = await params;
  return <SupervisorDesk eventId={eventId} userId={user.id} />;
}

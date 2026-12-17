import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { fetchEventAnalytics, settle } from "@/lib/organizer";
import { GamesManager } from "@/components/games/GamesManager";

export const metadata: Metadata = { title: "Games" };

/**
 * Funfair games (#games): the games on sale and their vendors, the booth and
 * arena staff, and what each vendor is owed. Only for events an admin has
 * switched games on for; the tab isn't shown otherwise.
 */
export default async function HostEventGamesPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const event = await settle(fetchEventAnalytics(id));
  // The layout renders the 404 / not-yours state.
  if (!event.ok) return null;
  if (!event.value.event.gamesEnabled) notFound();

  const status = event.value.event.status;
  return <GamesManager eventId={id} editable={status === "DRAFT" || status === "PUBLISHED"} />;
}

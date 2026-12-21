import type { Metadata } from "next";
import { requireUser } from "@/lib/session";
import { fetchEventAnalytics, isWatchOnly, settle } from "@/lib/organizer";
import { CoOrganizers } from "@/components/host/CoOrganizers";

export const metadata: Metadata = { title: "Co-organizers" };

/**
 * People the organizer lets watch this event's dashboard (read-only):
 * sales, revenue, attendees, referrals, vendors, games. Managed by the
 * organizer alone; a co-organizer never sees this page.
 */
export default async function HostEventCoOrganizersPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const event = await settle(fetchEventAnalytics(id));
  // The layout renders the 404 / not-yours state.
  if (!event.ok) return null;
  if (isWatchOnly(event.value)) {
    return (
      <p className="rounded-card border border-dashed border-border px-5 py-10 text-center text-label text-text-faint">
        Only the organizer can manage co-organizers.
      </p>
    );
  }
  return <CoOrganizers eventId={id} eventName={event.value.event.name} />;
}

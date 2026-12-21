import Link from "next/link";
import { formatDate } from "@/lib/format";
import type { ApiSharedEvent, EventStatus } from "@/types/api";
import { CoverImage } from "@/components/CoverImage";
import { Badge } from "@/components/ui";

const STATUS: Record<EventStatus, { label: string; tone: "ok" | "neutral" | "info" | "danger" }> = {
  PUBLISHED: { label: "Live", tone: "ok" },
  DRAFT: { label: "Draft", tone: "neutral" },
  COMPLETED: { label: "Ended", tone: "info" },
  CANCELLED: { label: "Cancelled", tone: "danger" },
};

/** Events another organizer shared with the caller (watch-only). */
export function SharedEvents({ events, title = "Shared with you" }: { events: ApiSharedEvent[]; title?: string }) {
  if (events.length === 0) return null;
  return (
    <section className="flex flex-col gap-4" aria-labelledby="shared-heading">
      <div className="flex flex-col gap-1">
        <h2 id="shared-heading" className="text-section font-bold text-text">
          {title}
        </h2>
        <p className="text-label text-text-dim">
          Events whose organizer made you a co-organizer. You can see everything; only they can make changes.
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {events.map((e) => {
          const status = STATUS[e.status] ?? { label: e.status, tone: "neutral" as const };
          const by = `${e.organizer.firstName} ${e.organizer.lastName}`.trim();
          return (
            <li key={e.id} className="flex min-w-0">
              <Link
                href={`/host/events/${e.id}`}
                className="group flex w-full flex-row overflow-hidden rounded-card border border-border bg-surface transition-colors hover:border-border-strong sm:flex-col"
              >
                <div className="relative aspect-square w-24 shrink-0 bg-surface-strong sm:aspect-[16/7] sm:w-auto">
                  <CoverImage src={e.coverImage} sizes="(min-width: 1024px) 360px, (min-width: 640px) 50vw, 96px" />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-4">
                  <div className="flex items-center gap-2">
                    <p className="min-w-0 flex-1 truncate text-body font-semibold text-text">{e.name}</p>
                    <Badge tone={status.tone}>{status.label}</Badge>
                  </div>
                  <p className="truncate text-helper text-text-faint">
                    {formatDate(e.startTime)}
                    {by ? ` · by ${by}` : ""}
                  </p>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

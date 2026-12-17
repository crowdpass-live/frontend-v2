import type { Metadata } from "next";
import Link from "next/link";
import { serverFetch } from "@/lib/api-server";
import { formatDateTimeLong } from "@/lib/format";
import { ROLE_LABEL, staffPath } from "@/lib/games";
import { Mascot } from "@/components/Mascot";
import { Badge, ButtonLink, Card, Container } from "@/components/ui";
import { ChevronRightIcon } from "@/components/icons";
import type { ApiGameAssignment } from "@/types/games";

export const metadata: Metadata = { title: "Your games work" };

/**
 * Where a signed-in staff member lands: every event and role an organizer
 * has assigned them — cashier booth, game scanner, or supervisor desk.
 */
export default async function GamesStaffHome() {
  const rows = await serverFetch<ApiGameAssignment[]>("/games/me/assignments");

  if (rows.length === 0) {
    return (
      <Container className="flex flex-col items-center gap-5 py-24 text-center">
        <Mascot pose="no-tickets" height={120} />
        <h1 className="text-title font-bold text-text">No games work yet</h1>
        <p className="text-body text-text-dim">
          When an organizer adds you as a cashier, game attendant or supervisor,
          it shows up here. They add you by the email you signed in with.
        </p>
        <ButtonLink href="/events" variant="secondary" className="w-full sm:w-auto">
          Browse events
        </ButtonLink>
      </Container>
    );
  }

  return (
    <Container className="flex flex-col gap-4 py-8">
      <h1 className="text-title font-bold text-text">Your games work</h1>
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={staffPath(r.event.id, r.role)} className="block">
              <Card className="flex items-center gap-4 p-4 transition-colors hover:bg-surface-strong">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 break-words text-body font-semibold text-text">{r.event.name}</p>
                    <Badge tone="accent">{ROLE_LABEL[r.role]}</Badge>
                  </div>
                  <p className="mt-1 text-helper text-text-faint">
                    {r.role === "ATTENDANT" && r.game ? `${r.game.name} · ` : ""}
                    {formatDateTimeLong(r.event.startTime)}
                  </p>
                </div>
                <ChevronRightIcon className="shrink-0 text-text-faint" />
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </Container>
  );
}

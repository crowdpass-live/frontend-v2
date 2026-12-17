import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ApiError } from "@/lib/api";
import { fetchEventBySlug, fetchFiatProviders } from "@/lib/crowdpass";
import { fetchPublicGames } from "@/lib/games";
import { getCurrentUser } from "@/lib/session";
import { isProvisionalName } from "@/lib/names";
import { ArrowLeftIcon } from "@/components/icons";
import { Container } from "@/components/ui";
import { GamesCheckout } from "./GamesCheckout";

type Params = { slug: string };

export const metadata: Metadata = {
  title: "Game passes",
  robots: { index: false, follow: false },
};

/**
 * Buy plays for an event's games (#games): pick games and how many plays,
 * pay by card or transfer, get one QR per play by email and on the order
 * page. No entry ticket is needed.
 */
export default async function EventGamesPage({ params }: { params: Promise<Params> }) {
  const { slug } = await params;

  let event;
  try {
    event = await fetchEventBySlug(slug);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  if (!event.gamesEnabled) notFound();

  const [games, providers] = await Promise.all([
    fetchPublicGames(event.id),
    fetchFiatProviders(event.id).catch(() => []),
  ]);
  if (!games) notFound();

  const user = await getCurrentUser().catch(() => null);
  const buyer = user
    ? {
        name: isProvisionalName(user) ? "" : [user.firstName, user.lastName].filter(Boolean).join(" "),
        email: user.email,
        phone: user.phone ?? "",
      }
    : null;

  return (
    <main className="flex flex-1 flex-col pb-16">
      <Container className="flex flex-col gap-6 pt-6 lg:pt-12">
        <header className="flex items-center gap-3">
          <Link
            href={`/events/${event.slug}`}
            aria-label="Back to event"
            className="grid size-10 shrink-0 place-items-center rounded-full bg-surface text-text transition-colors hover:bg-surface-strong"
          >
            <ArrowLeftIcon />
          </Link>
          <div className="min-w-0">
            <h1 className="text-title font-bold text-text">Game passes</h1>
            <p className="truncate text-label text-text-dim">{event.name}</p>
          </div>
        </header>
        <GamesCheckout
          eventId={event.id}
          games={games}
          providers={providers.map((p) => p.provider).filter((p) => p === "PAYSTACK" || p === "MONNIFY")}
          buyer={buyer}
        />
      </Container>
    </main>
  );
}

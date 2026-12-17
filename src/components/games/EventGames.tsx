import { money } from "@/lib/format";
import { ButtonLink, Card, SectionTitle } from "@/components/ui";
import type { ApiPublicGames } from "@/types/games";

/**
 * The event page's games section: what's on and what one play costs.
 * No ticket needed — anyone can buy plays, here or with cash at a booth.
 */
export function EventGames({ slug, games }: { slug: string; games: ApiPublicGames }) {
  return (
    <section aria-labelledby="event-games" className="flex flex-col gap-3">
      <SectionTitle>
        <span id="event-games">Games</span>
      </SectionTitle>
      <Card className="flex flex-col divide-y divide-border">
        {games.games.map((g) => (
          <div key={g.id} className="flex items-start justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="break-words text-body font-semibold text-text">{g.name}</p>
              {g.description ? (
                <p className="mt-1 whitespace-pre-line break-words text-label text-text-dim">{g.description}</p>
              ) : null}
            </div>
            <p className="shrink-0 text-body font-bold text-text">
              {money(g.price, games.currency)}
              <span className="text-helper font-normal text-text-faint"> / play</span>
            </p>
          </div>
        ))}
      </Card>
      <ButtonLink href={`/events/${slug}/games`} variant="secondary" className="w-full">
        Buy game passes
      </ButtonLink>
      <p className="text-center text-helper text-text-faint">
        One QR per play, shown at the game. Cash is also taken at the booths.
      </p>
    </section>
  );
}

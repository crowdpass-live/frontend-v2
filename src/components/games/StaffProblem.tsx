import { ApiError } from "@/lib/api";
import { ButtonLink, Container, ErrorNote } from "@/components/ui";

/**
 * A staff screen that can't start: not assigned (403), games off or no such
 * event (404), the pass key not configured (503), or no connection. Says
 * which, because "something went wrong" at a booth queue helps nobody.
 */
export function StaffProblem({ error, role }: { error: unknown; role: string }) {
  const status = error instanceof ApiError ? error.status : -1;
  const title =
    status === 403
      ? `You're not a ${role} here`
      : status === 404
        ? "Games aren't running for this event"
        : status === 503
          ? "Game passes aren't set up yet"
          : "Couldn't load this screen";
  const body =
    status === 403
      ? "Ask the organizer to add you, with the email you signed in with — or check you're signed in to the right account."
      : status === 404
        ? "The event may have ended, or its games were switched off."
        : status === 503
          ? "CrowdPass hasn't finished configuring game passes. Tell the organizer."
          : error instanceof Error
            ? error.message
            : "Check your connection and try again.";
  return (
    <Container className="flex flex-col items-center gap-4 py-20 text-center">
      <h1 className="text-title font-bold text-text">{title}</h1>
      {status === -1 || status === 0 || status >= 500 ? <ErrorNote>{body}</ErrorNote> : <p className="text-body text-text-dim">{body}</p>}
      <ButtonLink href="/games/staff" variant="secondary" className="w-full sm:w-auto">
        Your games work
      </ButtonLink>
    </Container>
  );
}

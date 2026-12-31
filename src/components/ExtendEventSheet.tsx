"use client";

import { useState, type ReactNode } from "react";
import { ApiError } from "@/lib/api";
import { fromLocalInputValue, toLocalInputValue } from "@/lib/datetime-local";
import { formatDateTimeLong } from "@/lib/format";
import { DateTimeField } from "@/components/DateTimeField";
import { Sheet } from "@/components/Sheet";
import { Button, Spinner, cx } from "@/components/ui";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** The backend's `MAX_EXTENSION_MS`: one extension moves the end at most this far. */
const MAX_EXTENSION = 30 * DAY;
/** The backend's `EXTEND_GRACE_MS`: an ended event can be extended this long after its end. */
export const EXTEND_GRACE = DAY;

/**
 * Whether to offer "Extend" at all: published, and not ended, or ended
 * within the grace window. A payout started also blocks it after the end;
 * only the backend knows that, and it says so.
 */
export function canExtendEvent(status: string, endTime: string | null, now: number): boolean {
  return status === "PUBLISHED" && !!endTime && now < new Date(endTime).getTime() + EXTEND_GRACE;
}

/** One tap for the usual "we're running late" asks. */
const QUICK = [
  { label: "+1 hour", ms: HOUR },
  { label: "+2 hours", ms: 2 * HOUR },
  { label: "+3 hours", ms: 3 * HOUR },
  { label: "+1 day", ms: DAY },
];

/**
 * Pick a later end for an event that hasn't ended, and save it with
 * `save` (organizer: `PATCH /organizer/events/:id/end-time`, admin:
 * `PATCH /admin/events/:id/end-time`). The start is unchanged.
 *
 * The backend writes the new end to each ticket type on-chain before the
 * database, so sales and door check-ins stay open until then. Rules mirror
 * the backend's so a bad pick is caught here, not after a chain write:
 * later than the current end and than now, and at most 30 days later.
 *
 * Mount it with `key={now}` when opening, so the pick starts fresh: an
 * hour after the current end, or after now if the event has already ended.
 */
export function ExtendEventSheet({
  open,
  onClose,
  endTime,
  now,
  save,
  onSaved,
  note,
}: {
  open: boolean;
  onClose: () => void;
  /** The current end, ISO. */
  endTime: string;
  /** When the sheet was opened (ms). */
  now: number;
  save: (endTimeIso: string) => Promise<unknown>;
  onSaved: (endTimeIso: string) => void;
  /** Extra context above the save button. */
  note?: ReactNode;
}) {
  const currentEnd = new Date(endTime).getTime();
  const ended = now >= currentEnd;
  // Quick picks and the default count from the end, or from now once it's passed.
  const base = Math.max(currentEnd, now);
  const [end, setEnd] = useState(() => toLocalInputValue(new Date(base + HOUR).toISOString()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const endIso = fromLocalInputValue(end);
  const validation = !endIso
    ? "Pick a new end date and time."
    : new Date(endIso).getTime() <= currentEnd
      ? "The new end must be later than the current one."
      : new Date(endIso).getTime() <= now
        ? "The new end must be in the future."
        : new Date(endIso).getTime() > currentEnd + MAX_EXTENSION
        ? "You can extend by at most 30 days at a time."
        : null;

  function close() {
    if (busy) return;
    onClose();
  }

  async function submit() {
    if (validation || !endIso) {
      setError(validation);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await save(endIso);
      onSaved(endIso);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 0
          ? "No connection, so nothing was changed. Try again when you have signal."
          : err instanceof ApiError
            ? err.message
            : "Couldn't extend the event. Nothing was changed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} title="Extend the event" onClose={close}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="text-label text-text-dim">
          {ended ? "Ended" : "Currently ends"} <span className="text-text">{formatDateTimeLong(endTime)}</span>. The
          start stays the same.
        </p>
        {ended ? (
          <p className="text-helper text-text-faint">
            An event can be reopened up to 24 hours after it ends, as long as no payout has started.
          </p>
        ) : null}

        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label={ended ? "Quick extend, from now" : "Quick extend, from the current end"}
        >
          {QUICK.map((q) => {
            const value = toLocalInputValue(new Date(base + q.ms).toISOString());
            return (
              <button
                key={q.label}
                type="button"
                onClick={() => {
                  setEnd(value);
                  setError(null);
                }}
                aria-pressed={end === value}
                className={cx(
                  "rounded-control border px-3 py-1.5 text-label",
                  end === value ? "border-accent bg-accent/10 text-text" : "border-border text-text-dim",
                )}
              >
                {q.label}
              </button>
            );
          })}
        </div>

        <DateTimeField
          label="New end"
          value={end}
          onChange={(e) => {
            setEnd(e.target.value);
            setError(null);
          }}
          required
        />

        <p className="text-helper text-text-faint">
          Ticket sales and door check-in stay open until the new end. Tickets already sold keep working. Payouts
          become available a little later, as they follow the end time.
        </p>
        {note}

        {error ? (
          <p role="alert" className="text-helper text-danger">
            {error}
          </p>
        ) : null}

        <Button type="submit" disabled={busy} className="w-full">
          {busy ? <Spinner /> : null}
          {busy ? "Writing to the blockchain…" : "Extend event"}
        </Button>
        <p className="text-helper text-text-faint">
          The new end is written to the blockchain, which takes a few seconds.
        </p>
      </form>
    </Sheet>
  );
}

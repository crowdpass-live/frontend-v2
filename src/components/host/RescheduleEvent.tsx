"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, apiFetch } from "@/lib/api";
import { fromLocalInputValue, toLocalInputValue } from "@/lib/datetime-local";
import { formatDateTimeLong } from "@/lib/format";
import { DateTimeField } from "@/components/DateTimeField";
import { ExtendEventSheet, canExtendEvent } from "@/components/ExtendEventSheet";
import { Sheet } from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { Button, Spinner } from "@/components/ui";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** `RescheduleEventDto.reason`. */
const REASON_MAX = 300;

/**
 * Move a live event to new dates: `PATCH /organizer/events/:id/schedule`.
 *
 * The backend rewrites each ticket type's dates on-chain (so check-in and
 * sales follow the new window), then the event, then emails every ticket
 * holder. Tickets keep working; nobody has to rebuy.
 *
 * The end moves with the start by default, keeping the event's length, so
 * the common case ("same event, next Saturday") is one field. Rules mirror
 * the backend's, so a bad pick is caught here, not after a chain write:
 * at least an hour ahead, and the end at least a day after the start.
 *
 * Once the event has started it can't move, but it can run longer: the
 * card swaps to `ExtendEvent` until 24 hours after the event ends.
 */
export function RescheduleEvent({
  eventId,
  startTime,
  endTime,
  ticketsSold,
}: {
  eventId: string;
  startTime: string;
  endTime: string | null;
  ticketsSold: number;
}) {
  const router = useRouter();
  const toast = useToast();
  const lengthMs = endTime
    ? new Date(endTime).getTime() - new Date(startTime).getTime()
    : DAY;

  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(toLocalInputValue(startTime));
  const [end, setEnd] = useState(toLocalInputValue(endTime));
  const [endTouched, setEndTouched] = useState(false);
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Read once, and again each time the sheet opens: render stays pure.
  const [now, setNow] = useState(() => Date.now());

  // Already started: it can't move any more, only run longer.
  if (now >= new Date(startTime).getTime()) {
    // The page only renders this card for PUBLISHED events.
    return endTime && canExtendEvent("PUBLISHED", endTime, now) ? (
      <ExtendEvent eventId={eventId} startTime={startTime} endTime={endTime} />
    ) : null;
  }

  const startIso = fromLocalInputValue(start);
  const endIso = fromLocalInputValue(end);
  const validation = !startIso
    ? "Pick a new start date and time."
    : new Date(startIso).getTime() < now + HOUR
      ? "The new start must be at least an hour from now."
      : !endIso
        ? "Pick an end date and time."
        : new Date(endIso).getTime() < new Date(startIso).getTime() + DAY
          ? "The end must be at least a day after the start."
          : startIso === new Date(startTime).toISOString() &&
              endIso === (endTime ? new Date(endTime).toISOString() : null)
            ? "That's the date it already has."
            : null;

  const holders = `${ticketsSold.toLocaleString("en-NG")} ticket holder${ticketsSold === 1 ? "" : "s"}`;

  function reset() {
    setStart(toLocalInputValue(startTime));
    setEnd(toLocalInputValue(endTime));
    setEndTouched(false);
    setReason("");
    setNotify(true);
    setError(null);
  }

  function changeStart(value: string) {
    setStart(value);
    setError(null);
    // Keep the event's length until the organizer sets an end themselves.
    const iso = fromLocalInputValue(value);
    if (!endTouched && iso) {
      setEnd(toLocalInputValue(new Date(new Date(iso).getTime() + lengthMs).toISOString()));
    }
  }

  async function save() {
    if (validation || !startIso || !endIso) {
      setError(validation);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/organizer/events/${encodeURIComponent(eventId)}/schedule`, {
        method: "PATCH",
        auth: true,
        body: {
          startTime: startIso,
          endTime: endIso,
          reason: reason.trim() || undefined,
          notifyHolders: notify,
        },
        // One on-chain write per ticket type.
        timeout: 120_000,
      });
      setOpen(false);
      toast(
        notify && ticketsSold > 0
          ? `Moved to ${formatDateTimeLong(startIso)}. We're emailing ${holders}.`
          : `Moved to ${formatDateTimeLong(startIso)}.`,
        { tone: "ok" },
      );
      router.refresh();
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 0
          ? "No connection, so nothing was changed. Try again when you have signal."
          : err instanceof ApiError
            ? err.message
            : "Couldn't change the date. Nothing was changed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="event-schedule"
      className="flex flex-col gap-3 rounded-card border border-border bg-surface p-5"
    >
      <h2 id="event-schedule" className="text-section font-bold text-text">
        Date and time
      </h2>
      <div className="text-body text-text">
        <p>{formatDateTimeLong(startTime)}</p>
        {endTime ? <p className="text-label text-text-faint">Ends {formatDateTimeLong(endTime)}</p> : null}
      </div>
      <p className="text-label text-text-dim">
        Need to move it? Tickets already sold stay valid for the new date, and
        ticket holders get an email.
      </p>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="w-full sm:w-fit"
        onClick={() => {
          reset();
          setNow(Date.now());
          setOpen(true);
        }}
      >
        Change date
      </Button>

      <Sheet open={open} title="Change the date" onClose={() => !busy && setOpen(false)}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <DateTimeField label="New start" value={start} onChange={(e) => changeStart(e.target.value)} required />
          <DateTimeField
            label="New end"
            hint={endTouched ? undefined : "keeps the same length"}
            value={end}
            onChange={(e) => {
              setEnd(e.target.value);
              setEndTouched(true);
              setError(null);
            }}
            required
          />

          {ticketsSold > 0 ? (
            <>
              <label className="flex items-start gap-3 text-body text-text">
                <input
                  type="checkbox"
                  checked={notify}
                  onChange={(e) => setNotify(e.target.checked)}
                  className="mt-1 size-4 shrink-0 accent-accent"
                />
                <span>
                  Email {holders} about the new date
                  <span className="block text-helper text-text-faint">
                    Their tickets and QR codes keep working.
                  </span>
                </span>
              </label>
              {notify ? (
                <span className="flex flex-col gap-2">
                  <label htmlFor="reschedule-reason" className="text-label text-text-dim">
                    Note to ticket holders <span className="text-text-faint">· optional</span>
                  </label>
                  <textarea
                    id="reschedule-reason"
                    rows={3}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={REASON_MAX}
                    placeholder="e.g. Heavy rain is forecast, so we're moving a week later."
                    className="resize-y rounded-control border border-border bg-bg px-4 py-3 text-body text-text placeholder:text-text-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                </span>
              ) : null}
            </>
          ) : null}

          {error ? (
            <p role="alert" className="text-helper text-danger">
              {error}
            </p>
          ) : null}

          <Button type="submit" disabled={busy} className="w-full">
            {busy ? <Spinner /> : null}
            {busy ? "Writing to the blockchain…" : "Change date"}
          </Button>
          <p className="text-helper text-text-faint">
            The new date is written to the blockchain, which takes a few seconds.
          </p>
        </form>
      </Sheet>
    </section>
  );
}

/**
 * A running event's end, pushed back: `PATCH /organizer/events/:id/end-time`.
 * Shown in place of "Change date" from the start until 24 hours after
 * the end (the backend also refuses once a payout has started).
 */
function ExtendEvent({ eventId, startTime, endTime }: { eventId: string; startTime: string; endTime: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  // Set on each open; also the sheet's key, so it starts fresh every time.
  const [openedAt, setOpenedAt] = useState(() => Date.now());
  const ended = openedAt >= new Date(endTime).getTime();

  return (
    <section
      aria-labelledby="event-schedule"
      className="flex flex-col gap-3 rounded-card border border-border bg-surface p-5"
    >
      <h2 id="event-schedule" className="text-section font-bold text-text">
        Date and time
      </h2>
      <div className="text-body text-text">
        <p>{formatDateTimeLong(startTime)}</p>
        <p className="text-label text-text-faint">
          {ended ? "Ended" : "Ends"} {formatDateTimeLong(endTime)}
        </p>
      </div>
      <p className="text-label text-text-dim">
        {ended
          ? "Ran over? You can still extend it for 24 hours after it ends, before any payout, to reopen sales and door check-in."
          : "Your event is on. Running longer? Extend it so ticket sales and door check-in stay open."}
      </p>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="w-full sm:w-fit"
        onClick={() => {
          setOpenedAt(Date.now());
          setOpen(true);
        }}
      >
        Extend event
      </Button>

      <ExtendEventSheet
        key={openedAt}
        open={open}
        onClose={() => setOpen(false)}
        endTime={endTime}
        now={openedAt}
        save={(endIso) =>
          apiFetch(`/organizer/events/${encodeURIComponent(eventId)}/end-time`, {
            method: "PATCH",
            auth: true,
            body: { endTime: endIso },
            // One on-chain write per ticket type.
            timeout: 120_000,
          })
        }
        onSaved={(endIso) => {
          setOpen(false);
          toast(`Extended. Now ends ${formatDateTimeLong(endIso)}.`, { tone: "ok" });
          router.refresh();
        }}
      />
    </section>
  );
}

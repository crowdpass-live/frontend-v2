"use client";

import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/lib/api";
import { searchClients, setClientFee, setEventEndTime, setEventGames, setEventTicketingMode } from "@/lib/admin";
import { formatDateTimeLong } from "@/lib/format";
import type { AdminClient, AdminClientEvent } from "@/types/admin";
import { BrandSpinner } from "@/components/BrandSpinner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ExtendEventSheet, canExtendEvent } from "@/components/ExtendEventSheet";
import { TextField } from "@/components/TextField";
import { useToast } from "@/components/Toast";
import { Badge, Button, Card, Container, ErrorNote, cx } from "@/components/ui";

/** 150 → "1.5%". */
function pct(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

interface Pending {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  tone?: "default" | "danger";
  run: () => Promise<unknown>;
  done: string;
}

/**
 * Per-client commercial settings: an organizer's negotiated platform fee,
 * and per event, OFFCHAIN ticketing and funfair games. Every switch is a
 * confirmed, audited admin call (`/admin/organizers/:id/platform-fee`,
 * `/admin/events/:id/ticketing-mode`, `/admin/events/:id/games`,
 * `/admin/events/:id/end-time`); the API
 * enforces the rules, this page explains them before you hit one.
 */
export function ClientSettings() {
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const qc = useQueryClient();
  const toast = useToast();

  const search = useQuery({
    queryKey: ["admin", "clients", q],
    queryFn: () => searchClients(q),
    enabled: q.length >= 2,
  });

  const apply = useMutation({
    mutationFn: (p: Pending) => p.run(),
    onSuccess: (_, p) => {
      toast(p.done, { tone: "ok" });
      setPending(null);
      void qc.invalidateQueries({ queryKey: ["admin", "clients"] });
    },
  });

  function ask(p: Pending) {
    apply.reset();
    setPending(p);
  }

  return (
    <Container size="page" className="flex flex-col gap-6 py-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-title font-bold text-text">Clients</h1>
        <p className="text-label text-text-dim">
          Special terms for one organizer: a negotiated fee, off-chain tickets and funfair games.
          Everything here is off by default and every change is logged.
        </p>
      </header>

      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(input.trim());
        }}
      >
        <TextField
          label="Find an organizer"
          placeholder="Email or name"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          className="flex-1"
          autoComplete="off"
        />
        <Button type="submit" disabled={input.trim().length < 2}>
          Search
        </Button>
      </form>

      {q.length < 2 ? null : search.isPending ? (
        <div className="grid place-items-center py-16">
          <BrandSpinner label="Searching" />
        </div>
      ) : search.isError ? (
        <ErrorNote>{search.error instanceof ApiError ? search.error.message : "Couldn't search. Try again."}</ErrorNote>
      ) : search.data.organizers.length === 0 ? (
        <Card className="p-5 text-label text-text-dim">No organizer matches &ldquo;{q}&rdquo;.</Card>
      ) : (
        <ul className="flex flex-col gap-4">
          {search.data.organizers.map((c) => (
            <li key={c.userId}>
              <ClientCard client={c} standardFeeBps={search.data.standardFeeBps} ask={ask} />
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={pending !== null}
        title={pending?.title ?? ""}
        confirmLabel={pending?.confirmLabel ?? "Confirm"}
        tone={pending?.tone}
        busy={apply.isPending}
        error={apply.error ? (apply.error instanceof ApiError ? apply.error.message : "That didn't work. Try again.") : undefined}
        onConfirm={() => pending && apply.mutate(pending)}
        onCancel={() => setPending(null)}
      >
        {pending?.body}
      </ConfirmDialog>
    </Container>
  );
}

function ClientCard({
  client: c,
  standardFeeBps,
  ask,
}: {
  client: AdminClient;
  standardFeeBps: number;
  ask: (p: Pending) => void;
}) {
  const name = `${c.firstName} ${c.lastName}`.trim() || c.email || "Organizer";
  const [fee, setFee] = useState("");
  const parsed = fee.trim() === "" ? NaN : Number(fee.replace("%", "").trim());
  const bps = Math.round(parsed * 100);
  const feeValid = Number.isFinite(parsed) && bps >= 0 && bps <= standardFeeBps;

  return (
    <Card className="flex flex-col gap-5 p-5">
      <div className="flex flex-col gap-0.5">
        <p className="text-body font-bold text-text">{name}</p>
        <p className="text-label text-text-dim">{c.email ?? "No email"}</p>
      </div>

      {/* --- fee --- */}
      <section className="flex flex-col gap-3 rounded-control border border-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-label font-bold text-text">Platform fee</h2>
          <Badge tone={c.platformFeeBps === null ? "neutral" : "accent"}>
            {pct(c.effectiveFeeBps)} {c.platformFeeBps === null ? "standard" : "negotiated"}
          </Badge>
        </div>
        {!c.hasProfile ? (
          <p className="text-helper text-text-faint">
            They haven&apos;t finished organizer setup yet, so there&apos;s no fee to set.
          </p>
        ) : (
          <>
            <div className="flex items-end gap-2">
              <TextField
                label={`New fee, % (0 to ${pct(standardFeeBps)})`}
                inputMode="decimal"
                placeholder="e.g. 1.5"
                value={fee}
                onChange={(e) => setFee(e.target.value)}
                error={fee.trim() && !feeValid ? `Enter a number from 0 to ${standardFeeBps / 100}` : undefined}
                className="flex-1"
              />
              <Button
                type="button"
                size="md"
                disabled={!feeValid}
                onClick={() =>
                  ask({
                    title: `Set ${name}'s fee to ${pct(bps)}?`,
                    body: `Applies to every checkout they start from now on, on all their events. Sales already in progress keep the fee they were quoted.`,
                    confirmLabel: `Set ${pct(bps)}`,
                    run: () => setClientFee(c.userId, bps),
                    done: `Fee set to ${pct(bps)}`,
                  })
                }
              >
                Save
              </Button>
            </div>
            {c.platformFeeBps !== null ? (
              <button
                type="button"
                className="self-start text-helper font-bold text-text-dim underline underline-offset-2 hover:text-text"
                onClick={() =>
                  ask({
                    title: `Put ${name} back on the standard ${pct(standardFeeBps)}?`,
                    body: "Their negotiated fee stops applying to new checkouts.",
                    confirmLabel: "Use standard fee",
                    run: () => setClientFee(c.userId, null),
                    done: "Back on the standard fee",
                  })
                }
              >
                Reset to standard
              </button>
            ) : null}
          </>
        )}
      </section>

      {/* --- events --- */}
      <section className="flex flex-col gap-3">
        <h2 className="text-label font-bold text-text">Events</h2>
        {c.events.length === 0 ? (
          <p className="text-helper text-text-faint">No events yet. Ask them to create one as a draft.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {c.events.map((e) => (
              <li key={e.id}>
                <EventRow event={e} ask={ask} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </Card>
  );
}

const STATUS_TONE = { DRAFT: "warn", PUBLISHED: "ok", CANCELLED: "danger", COMPLETED: "neutral" } as const;

function EventRow({ event: e, ask }: { event: AdminClientEvent; ask: (p: Pending) => void }) {
  const offchain = e.ticketingMode === "OFFCHAIN";
  // Only going off-chain locks once tickets sell. An off-chain event can go
  // back to minting at any point; what it already sold stays off-chain.
  const modeLocked = !offchain && e.liveTickets > 0;
  const sold = `${e.liveTickets} ticket${e.liveTickets === 1 ? "" : "s"}`;
  const refundBlock = !offchain && e.isRefundable;
  const closed = e.status === "CANCELLED" || e.status === "COMPLETED";
  const qc = useQueryClient();
  const toast = useToast();
  const [extending, setExtending] = useState(false);
  // Read via state so render stays pure; refreshed on each open, and the
  // sheet's key, so it starts fresh every time.
  const [now, setNow] = useState(() => Date.now());
  const canExtend = canExtendEvent(e.status, e.endTime, now);
  const ended = now >= new Date(e.endTime).getTime();

  let modeNote: string;
  if (modeLocked) modeNote = `Locked: ${sold} already sold.`;
  else if (refundBlock) modeNote = "Refunds are on for this event. The organizer must turn them off first.";
  else if (offchain) modeNote = "Tickets get their QR the moment payment lands. No minting, no USDC checkout.";
  else modeNote = "Standard: tickets are minted on-chain after payment.";

  return (
    <div className="flex flex-col gap-3 rounded-control border border-border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-body font-semibold text-text">{e.name}</p>
        <Badge tone={STATUS_TONE[e.status]}>{e.status.toLowerCase()}</Badge>
      </div>
      <p className="text-helper text-text-faint">
        {formatDateTimeLong(e.startTime)} · {e.liveTickets} ticket{e.liveTickets === 1 ? "" : "s"} · /{e.slug}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-label text-text-dim">
          {ended ? "Ended" : "Ends"} <span className="text-text">{formatDateTimeLong(e.endTime)}</span>
        </p>
        {canExtend ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setNow(Date.now());
              setExtending(true);
            }}
          >
            Extend
          </Button>
        ) : null}
      </div>
      {canExtend ? (
        <ExtendEventSheet
          key={now}
          open={extending}
          onClose={() => setExtending(false)}
          endTime={e.endTime}
          now={now}
          save={(endIso) => setEventEndTime(e.id, endIso)}
          onSaved={(endIso) => {
            setExtending(false);
            toast(`${e.name} now ends ${formatDateTimeLong(endIso)}`, { tone: "ok" });
            void qc.invalidateQueries({ queryKey: ["admin", "clients"] });
          }}
          note={
            <p className="text-helper text-text-faint">
              Signed by the organizer&rsquo;s wallet on their behalf, and logged. Get their go-ahead first.
            </p>
          }
        />
      ) : null}

      <Setting
        label="Off-chain tickets"
        on={offchain}
        note={modeNote}
        disabled={closed || modeLocked || refundBlock}
        onToggle={() =>
          ask(
            offchain
              ? {
                  title: `Switch ${e.name} back to on-chain tickets?`,
                  body:
                    e.liveTickets > 0
                      ? `Tickets sold from now on are minted after payment. The ${sold} already sold stay off-chain and still scan at the door. USDC checkout stays off; that's a separate decision.`
                      : "Tickets will be minted after payment again. USDC checkout stays off; that's a separate decision.",
                  confirmLabel: "Use on-chain",
                  run: () => setEventTicketingMode(e.id, "ONCHAIN"),
                  done: "On-chain tickets",
                }
              : {
                  title: `Use off-chain tickets for ${e.name}?`,
                  body: "Each ticket gets its QR as soon as payment lands, with no on-chain mint. USDC checkout is turned off for this event. This can't be changed once the first ticket sells.",
                  confirmLabel: "Use off-chain",
                  run: () => setEventTicketingMode(e.id, "OFFCHAIN"),
                  done: "Off-chain tickets on",
                },
          )
        }
      />

      <Setting
        label="Funfair games"
        on={e.gamesEnabled}
        note={
          e.gamesEnabled
            ? "The organizer has a Games tab to add games, prices and staff."
            : "Off. Turning it on gives the organizer a Games tab."
        }
        disabled={closed}
        onToggle={() =>
          ask(
            e.gamesEnabled
              ? {
                  title: `Turn games off for ${e.name}?`,
                  body: "Game sales, booths and scanning stop for this event. Nothing is deleted; turning it back on restores everything.",
                  confirmLabel: "Turn games off",
                  tone: "danger",
                  run: () => setEventGames(e.id, false),
                  done: "Games off",
                }
              : {
                  title: `Turn games on for ${e.name}?`,
                  body: "The organizer gets a Games tab to add games, set prices and vendor shares, and assign booth staff.",
                  confirmLabel: "Turn games on",
                  run: () => setEventGames(e.id, true),
                  done: "Games on",
                },
          )
        }
      />
    </div>
  );
}

function Setting({
  label,
  on,
  note,
  disabled,
  onToggle,
}: {
  label: string;
  on: boolean;
  note: string;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-t border-border pt-3">
      <div className="min-w-0">
        <p className="text-label font-bold text-text">{label}</p>
        <p className="text-helper text-text-dim">{note}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
        onClick={onToggle}
        className={cx(
          "relative h-7 w-12 shrink-0 rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-45",
          on ? "border-accent bg-accent" : "border-border bg-surface-strong",
        )}
      >
        <span
          className={cx(
            "absolute top-0.5 size-5 rounded-full bg-text transition-transform",
            on ? "translate-x-6 bg-ink" : "translate-x-0.5",
          )}
        />
      </button>
    </div>
  );
}

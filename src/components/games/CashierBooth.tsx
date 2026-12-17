"use client";

import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiFetch } from "@/lib/api";
import { formatDateTimeLong, formatTime, normalizePhone } from "@/lib/format";
import {
  MAX_PLAYS_PER_ORDER,
  cartItems,
  cartPlays,
  cartTotal,
  cashSale,
  naira,
  reprintSlips,
  uuid,
  type Cart,
} from "@/lib/games";
import { BrandSpinner } from "@/components/BrandSpinner";
import { Sheet } from "@/components/Sheet";
import { Stepper } from "@/components/Stepper";
import { useToast } from "@/components/Toast";
import { Badge, Button, Card, Container, ErrorNote, Field, SectionTitle, Spinner, cx } from "@/components/ui";
import { SlipPrinter, type PrintJob, type SlipWidth } from "./SlipPrinter";
import { StaffProblem } from "./StaffProblem";
import {
  isSummary,
  type ApiCashSale,
  type ApiPublicGames,
  type ApiShiftBlind,
  type ApiShiftSummary,
  type RemittanceMethod,
} from "@/types/games";

const WIDTH_KEY = "cp-games-slip-width";
const recentKey = (eventId: string, shiftId: string) => `cp-games-recent:${eventId}:${shiftId}`;
type Recent = { reference: string; amount: number; plays: number; at: string };

function readWidth(): SlipWidth {
  try {
    const w = Number(localStorage.getItem(WIDTH_KEY));
    return w === 80 ? 80 : 58;
  } catch {
    return 58;
  }
}

function readRecent(eventId: string, shiftId: string): Recent[] {
  try {
    const r = localStorage.getItem(recentKey(eventId, shiftId));
    return r ? (JSON.parse(r) as Recent[]) : [];
  } catch {
    return [];
  }
}

const isMoney = (v: string) => /^\d+(\.\d{1,2})?$/.test(v.trim());

/**
 * A cash booth (#games). Open a shift → sell → print a slip per play →
 * close with a blind count → record the hand-over for a supervisor to
 * confirm.
 *
 * Blind: while the shift is open the API only gives this screen a sales
 * COUNT, never the money total, so the cashier counts the drawer honestly.
 * Expected cash and the variance appear only after the count is in.
 *
 * Sales are retry-safe: each cart carries a `clientSaleId` made before the
 * first attempt and kept until a sale succeeds, so a retry after a dropped
 * connection returns the original sale instead of selling (and printing)
 * twice.
 */
export function CashierBooth({ eventId }: { eventId: string }) {
  const qc = useQueryClient();
  const games = useQuery({
    queryKey: ["games-public", eventId],
    queryFn: () => apiFetch<ApiPublicGames>(`/games/events/${encodeURIComponent(eventId)}`, { cache: "no-store" }),
  });
  const shifts = useQuery({
    queryKey: ["games-my-shifts", eventId],
    queryFn: () =>
      apiFetch<(ApiShiftBlind | ApiShiftSummary)[]>(
        `/games/cashier/shifts?eventId=${encodeURIComponent(eventId)}`,
        { auth: true },
      ),
  });

  if (shifts.isError) return <StaffProblem error={shifts.error} role="cashier" />;
  if (games.isError) return <StaffProblem error={games.error} role="cashier" />;
  if (shifts.isPending || games.isPending) {
    return (
      <div className="grid place-items-center py-24">
        <BrandSpinner label="Opening the booth" />
      </div>
    );
  }

  const open = shifts.data.find((s) => s.status === "OPEN") ?? null;
  const closed = shifts.data.filter(isSummary);
  const refresh = () => qc.invalidateQueries({ queryKey: ["games-my-shifts", eventId] });

  return (
    <Container size="page" className="flex flex-col gap-6 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-title font-bold text-text">Cash booth</h1>
          <p className="text-label text-text-dim">
            {open ? `Shift open since ${formatTime(open.openedAt)} · ${open.salesCount} sale${open.salesCount === 1 ? "" : "s"}` : "No open shift"}
          </p>
        </div>
        {open ? <Badge tone="ok">On shift</Badge> : null}
      </header>

      {open ? (
        <Selling key={open.id} eventId={eventId} shift={open} games={games.data} onChanged={refresh} />
      ) : (
        <OpenShift eventId={eventId} onOpened={refresh} />
      )}

      {closed.length ? <ClosedShifts shifts={closed} onChanged={refresh} /> : null}
    </Container>
  );
}

// ---------------------------------------------------------------------------

function OpenShift({ eventId, onOpened }: { eventId: string; onOpened: () => void }) {
  const [float, setFloat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: () =>
      apiFetch("/games/cashier/shifts", {
        method: "POST",
        auth: true,
        body: { eventId, ...(float.trim() ? { openingFloat: Number(float) } : {}) },
      }),
    onSuccess: onOpened,
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't open the shift."),
  });

  return (
    <Card className="flex max-w-[560px] flex-col gap-4 p-5">
      <SectionTitle>Start your shift</SectionTitle>
      <p className="text-label text-text-dim">
        Count the change you&apos;re starting with. It&apos;s added to what you should hand in at the end.
      </p>
      <Field
        label="Opening float (₦)"
        inputMode="decimal"
        placeholder="0"
        value={float}
        onChange={(e) => setFloat(e.target.value)}
        error={float.trim() && !isMoney(float) ? "Naira, e.g. 5000" : undefined}
      />
      <ErrorNote>{error}</ErrorNote>
      <Button
        onClick={() => open.mutate()}
        disabled={open.isPending || (!!float.trim() && !isMoney(float))}
        className="w-full sm:w-auto"
      >
        {open.isPending ? <Spinner /> : null} Open shift
      </Button>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function Selling({
  eventId,
  shift,
  games,
  onChanged,
}: {
  eventId: string;
  shift: ApiShiftBlind;
  games: ApiPublicGames;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [cart, setCart] = useState<Cart>({});
  const [tendered, setTendered] = useState("");
  const [buyerName, setBuyerName] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [showBuyer, setShowBuyer] = useState(false);
  const [error, setError] = useState<{ message: string; retry: boolean } | null>(null);
  const [job, setJob] = useState<PrintJob | null>(null);
  // Mounted only on the client, after the booth's queries: storage is readable.
  const [width, setWidth] = useState<SlipWidth>(readWidth);
  const [recent, setRecent] = useState<Recent[]>(() => readRecent(eventId, shift.id));
  const [closing, setClosing] = useState(false);
  // Made before the first attempt; reused by every retry of this cart.
  const saleId = useRef<string | null>(null);

  const prices = useMemo(() => new Map(games.games.map((g) => [g.id, g.price])), [games]);
  const names = useMemo(() => new Map(games.games.map((g) => [g.id, g.name])), [games]);
  const plays = cartPlays(cart);
  const total = cartTotal(cart, prices);
  const tenderedN = isMoney(tendered) ? Number(tendered) : null;
  const change = tenderedN !== null ? Math.round((tenderedN - total) * 100) / 100 : null;

  function edit(next: Cart) {
    // A changed cart is a different sale: a new id. A retry of the same cart keeps it.
    saleId.current = null;
    setError(null);
    setCart(next);
  }
  const add = (id: string) => plays < MAX_PLAYS_PER_ORDER && edit({ ...cart, [id]: (cart[id] ?? 0) + 1 });

  function remember(sale: ApiCashSale) {
    const next = [
      { reference: sale.reference, amount: sale.amount, plays: sale.slips.length, at: sale.paidAt ?? new Date().toISOString() },
      ...recent.filter((r) => r.reference !== sale.reference),
    ].slice(0, 30);
    setRecent(next);
    try {
      localStorage.setItem(recentKey(eventId, shift.id), JSON.stringify(next));
    } catch {
      // Reprint by reference still works from the supervisor.
    }
  }

  const sell = useMutation({
    mutationFn: () => {
      saleId.current ??= uuid();
      const phone = normalizePhone(buyerPhone);
      return cashSale({
        eventId,
        items: cartItems(cart),
        clientSaleId: saleId.current,
        ...(buyerName.trim() ? { buyerName: buyerName.trim() } : {}),
        ...(phone ? { buyerPhone: phone } : {}),
      });
    },
    onSuccess: (sale) => {
      saleId.current = null;
      setCart({});
      setTendered("");
      setBuyerName("");
      setBuyerPhone("");
      setShowBuyer(false);
      setError(null);
      remember(sale);
      setJob({ sale, nonce: Date.now() });
      onChanged();
    },
    onError: (e) => {
      const lost = e instanceof ApiError && e.isRetryable;
      setError({
        message: lost
          ? "No answer from CrowdPass. Tap Retry — the same sale is sent again and can't be sold twice."
          : e instanceof Error
            ? e.message
            : "The sale didn't go through.",
        retry: lost,
      });
    },
  });

  const reprint = useMutation({
    mutationFn: (reference: string) => reprintSlips(reference),
    onSuccess: (sale) => setJob({ sale, nonce: Date.now() }),
    onError: (e) => toast(e instanceof Error ? e.message : "Couldn't reprint.", { tone: "danger" }),
  });

  function pickWidth(w: SlipWidth) {
    setWidth(w);
    try {
      localStorage.setItem(WIDTH_KEY, String(w));
    } catch {
      // Session only.
    }
  }

  return (
    <>
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <section aria-label="Games" className="grid grid-cols-2 content-start gap-3 sm:grid-cols-3">
          {games.games.map((g) => {
            const q = cart[g.id] ?? 0;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => add(g.id)}
                disabled={sell.isPending}
                className={cx(
                  "relative flex min-h-28 flex-col justify-between rounded-card border p-4 text-left transition-colors",
                  q > 0 ? "border-accent bg-accent-tint" : "border-border bg-surface hover:bg-surface-strong",
                )}
              >
                <span className="break-words text-body font-semibold text-text">{g.name}</span>
                <span className="text-label text-text-dim">{naira(g.price)}</span>
                {q > 0 ? (
                  <span className="absolute right-3 top-3 grid size-8 place-items-center rounded-full bg-accent text-label font-bold text-ink">
                    {q}
                  </span>
                ) : null}
              </button>
            );
          })}
        </section>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="flex flex-col gap-4 p-4">
            {plays === 0 ? (
              <p className="text-label text-text-faint">Tap a game to add a play.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {cartItems(cart).map(({ gameId, quantity }) => (
                  <li key={gameId} className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-label font-semibold text-text">{names.get(gameId)}</p>
                      <p className="text-helper text-text-faint">{naira((prices.get(gameId) ?? 0) * quantity)}</p>
                    </div>
                    <Stepper
                      value={quantity}
                      min={0}
                      max={quantity + MAX_PLAYS_PER_ORDER - plays}
                      onChange={(n) => edit({ ...cart, [gameId]: n })}
                      label={`plays of ${names.get(gameId)}`}
                      disabled={sell.isPending}
                    />
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-end justify-between border-t border-border pt-3">
              <span className="text-label text-text-dim">
                {plays} play{plays === 1 ? "" : "s"}
              </span>
              <span className="text-title font-bold text-text">{naira(total)}</span>
            </div>
            <Field
              label="Cash received"
              hint="optional, for change"
              inputMode="decimal"
              value={tendered}
              onChange={(e) => setTendered(e.target.value)}
            />
            {change !== null && plays > 0 ? (
              <p className={cx("text-body font-bold", change < 0 ? "text-danger" : "text-ok")}>
                {change < 0 ? `Short by ${naira(-change)}` : `Change: ${naira(change)}`}
              </p>
            ) : null}
            {showBuyer ? (
              <>
                <Field label="Buyer name" hint="optional" value={buyerName} onChange={(e) => setBuyerName(e.target.value)} maxLength={120} />
                <Field label="Buyer phone" hint="optional" type="tel" inputMode="tel" value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} />
              </>
            ) : (
              <button type="button" onClick={() => setShowBuyer(true)} className="w-fit text-label font-bold text-accent">
                Add buyer details
              </button>
            )}
            {error ? <ErrorNote>{error.message}</ErrorNote> : null}
            <Button
              onClick={() => sell.mutate()}
              disabled={plays === 0 || sell.isPending || (change !== null && change < 0)}
              className="w-full"
            >
              {sell.isPending ? <Spinner /> : null}
              {error?.retry ? "Retry sale" : plays ? `Cash ${naira(total)} · print ${plays}` : "Cash sale"}
            </Button>
            {plays > 0 && !sell.isPending ? (
              <Button variant="ghost" size="sm" onClick={() => edit({})} className="w-full">
                Clear
              </Button>
            ) : null}
          </Card>

          <Card className="flex items-center justify-between gap-3 p-4">
            <span className="text-label text-text-dim">Slip printer</span>
            <div className="flex gap-2">
              {([58, 80] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={width === w}
                  onClick={() => pickWidth(w)}
                  className={cx(
                    "h-9 rounded-control border px-3 text-label font-bold",
                    width === w ? "border-accent bg-accent text-ink" : "border-border bg-surface text-text",
                  )}
                >
                  {w}mm
                </button>
              ))}
            </div>
          </Card>

          <Button variant="secondary" onClick={() => setClosing(true)} className="w-full">
            Close shift
          </Button>
        </aside>
      </div>

      {recent.length ? (
        <section className="flex flex-col gap-3">
          <SectionTitle>This shift&apos;s sales</SectionTitle>
          <Card className="divide-y divide-border">
            {recent.map((r) => (
              <div key={r.reference} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate font-mono text-label text-text">{r.reference}</p>
                  <p className="text-helper text-text-faint">
                    {formatTime(r.at)} · {r.plays} play{r.plays === 1 ? "" : "s"} · {naira(r.amount)}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={reprint.isPending}
                  onClick={() => reprint.mutate(r.reference)}
                  className="shrink-0"
                >
                  Reprint
                </Button>
              </div>
            ))}
          </Card>
          <p className="text-helper text-text-faint">
            A mistaken sale can be cancelled by a supervisor while your shift is open, as long as none of its passes has been played.
          </p>
        </section>
      ) : null}

      <CloseShiftSheet open={closing} shiftId={shift.id} onClose={() => setClosing(false)} onClosed={onChanged} />
      <SlipPrinter job={job} width={width} onDone={() => setJob(null)} />
    </>
  );
}

// ---------------------------------------------------------------------------

function CloseShiftSheet({
  open,
  shiftId,
  onClose,
  onClosed,
}: {
  open: boolean;
  shiftId: string;
  onClose: () => void;
  onClosed: () => void;
}) {
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = useMutation({
    mutationFn: () =>
      apiFetch<ApiShiftSummary>(`/games/cashier/shifts/${encodeURIComponent(shiftId)}/close`, {
        method: "POST",
        auth: true,
        body: { countedCash: Number(counted), ...(note.trim() ? { note: note.trim() } : {}) },
      }),
    onSuccess: () => {
      onClose();
      onClosed();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't close the shift."),
  });

  return (
    <Sheet open={open} title="Close your shift" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-label text-text-dim">
          Count all the cash in your drawer, float included, and enter it. You&apos;ll see what was expected after you
          submit — the count can&apos;t be changed afterwards. Stop selling first.
        </p>
        <Field
          label="Cash counted (₦)"
          inputMode="decimal"
          value={counted}
          onChange={(e) => setCounted(e.target.value)}
          error={counted.trim() && !isMoney(counted) ? "Naira, e.g. 48500" : undefined}
        />
        <Field label="Note" hint="optional" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        <ErrorNote>{error}</ErrorNote>
        <Button onClick={() => close.mutate()} disabled={!isMoney(counted) || close.isPending} className="w-full">
          {close.isPending ? <Spinner /> : null} Submit count and close
        </Button>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------

const REMIT_STATUS = {
  PENDING_CONFIRMATION: { label: "Awaiting confirmation", tone: "warn" },
  CONFIRMED: { label: "Confirmed", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "danger" },
} as const;

function ClosedShifts({ shifts, onChanged }: { shifts: ApiShiftSummary[]; onChanged: () => void }) {
  return (
    <section className="flex flex-col gap-3">
      <SectionTitle>Closed shifts</SectionTitle>
      {shifts.map((s) => (
        <ClosedShift key={s.id} shift={s} onChanged={onChanged} />
      ))}
    </section>
  );
}

function ClosedShift({ shift, onChanged }: { shift: ApiShiftSummary; onChanged: () => void }) {
  const owed = Math.max(0, (shift.countedCash ?? 0) - shift.remittedConfirmed - shift.remittedPending);
  const [remitting, setRemitting] = useState(false);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<RemittanceMethod>("HANDOVER");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);
  const remit = useMutation({
    mutationFn: () =>
      apiFetch(`/games/cashier/shifts/${encodeURIComponent(shift.id)}/remittances`, {
        method: "POST",
        auth: true,
        body: { amount: Number(amount), method, ...(reference.trim() ? { reference: reference.trim() } : {}) },
      }),
    onSuccess: () => {
      setRemitting(false);
      onChanged();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't record it."),
  });

  const variance = shift.variance ?? 0;
  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-label text-text-dim">
          {formatDateTimeLong(shift.openedAt)} – {shift.closedAt ? formatTime(shift.closedAt) : ""}
        </p>
        <Badge tone={variance === 0 ? "ok" : variance < 0 ? "danger" : "warn"}>
          {variance === 0 ? "Balanced" : variance < 0 ? `Short ${naira(-variance)}` : `Over ${naira(variance)}`}
        </Badge>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Fig label="Expected" value={naira(shift.expectedCash)} />
        <Fig label="You counted" value={naira(shift.countedCash)} />
        <Fig label="Sales" value={`${shift.salesCount}`} />
        <Fig label="Still to hand in" value={naira(owed)} />
      </dl>
      {shift.remittances.length ? (
        <ul className="flex flex-col gap-2">
          {shift.remittances.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-label">
              <span className="text-text">
                {naira(r.amount)} · {r.method === "HANDOVER" ? "Handed over" : "Banked"}
                {r.reference ? ` · ${r.reference}` : ""}
              </span>
              <Badge tone={REMIT_STATUS[r.status].tone}>{REMIT_STATUS[r.status].label}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {remitting ? (
        <div className="flex flex-col gap-3">
          <Field label="Amount (₦)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <div className="flex gap-2" role="group" aria-label="How">
            {(["HANDOVER", "BANK_DEPOSIT"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={method === m}
                onClick={() => setMethod(m)}
                className={cx(
                  "h-10 rounded-control border px-3 text-label font-bold",
                  method === m ? "border-accent bg-accent text-ink" : "border-border bg-surface text-text",
                )}
              >
                {m === "HANDOVER" ? "Handed to a supervisor" : "Bank deposit"}
              </button>
            ))}
          </div>
          <Field
            label={method === "HANDOVER" ? "Received by" : "Deposit / transfer reference"}
            hint="optional"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            maxLength={120}
          />
          <ErrorNote>{error}</ErrorNote>
          <div className="flex gap-2">
            <Button onClick={() => remit.mutate()} disabled={!isMoney(amount) || Number(amount) <= 0 || remit.isPending} className="flex-1">
              {remit.isPending ? <Spinner /> : null} Record
            </Button>
            <Button variant="secondary" onClick={() => setRemitting(false)} className="flex-1">
              Cancel
            </Button>
          </div>
        </div>
      ) : owed > 0 ? (
        <Button
          variant="secondary"
          onClick={() => {
            setAmount(String(owed));
            setRemitting(true);
          }}
          className="w-full sm:w-auto"
        >
          Record cash handed in
        </Button>
      ) : null}
    </Card>
  );
}

function Fig({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-helper text-text-faint">{label}</dt>
      <dd className="text-body font-bold tabular-nums text-text">{value}</dd>
    </div>
  );
}

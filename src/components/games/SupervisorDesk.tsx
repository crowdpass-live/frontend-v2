"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { formatDateTimeLong, formatTime } from "@/lib/format";
import { naira } from "@/lib/games";
import { BrandSpinner } from "@/components/BrandSpinner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toast";
import { Badge, Button, Card, Container, ErrorNote, Field, SectionTitle } from "@/components/ui";
import { StaffProblem } from "./StaffProblem";
import type { ApiRemittance, ApiShiftSummary } from "@/types/games";

type SupervisedShift = ApiShiftSummary & {
  cashier: { id: string; firstName?: string | null; lastName?: string | null; email?: string };
};

const REMIT = {
  PENDING_CONFIRMATION: { label: "To confirm", tone: "warn" },
  CONFIRMED: { label: "Confirmed", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "danger" },
} as const;

function cashierName(c: SupervisedShift["cashier"]): string {
  const n = [c.firstName, c.lastName].filter(Boolean).join(" ");
  return n || c.email || "Cashier";
}

/**
 * The supervisor's desk (#games): every cash shift with what it should hold,
 * what was counted, and what's been handed in; confirming hand-ins (never
 * your own — the API refuses); and cancelling a mistaken sale.
 *
 * Organizers reach it from the host Games tab; supervisors from their
 * games work list. Live figures of open shifts are for this screen only —
 * the cashier never sees them until they've counted.
 */
export function SupervisorDesk({ eventId, userId }: { eventId: string; userId: string }) {
  const shifts = useQuery({
    queryKey: ["games-shifts", eventId],
    queryFn: () =>
      apiFetch<SupervisedShift[]>(`/games/events/${encodeURIComponent(eventId)}/shifts`, { auth: true }),
    refetchInterval: 30_000,
  });

  if (shifts.isError) return <StaffProblem error={shifts.error} role="supervisor" />;
  if (shifts.isPending) {
    return (
      <div className="grid place-items-center py-24">
        <BrandSpinner label="Loading shifts" />
      </div>
    );
  }

  const rows = shifts.data;
  const toConfirm = rows.flatMap((s) => s.remittances.filter((r) => r.status === "PENDING_CONFIRMATION")).length;
  const outstanding = rows.reduce((sum, s) => sum + (s.outstanding ?? 0), 0);
  const openCount = rows.filter((s) => s.status === "OPEN").length;

  return (
    <Container size="page" className="flex flex-col gap-6 py-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-title font-bold text-text">Cash desk</h1>
        <p className="text-label text-text-dim">
          {openCount} open shift{openCount === 1 ? "" : "s"} · {toConfirm} hand-in{toConfirm === 1 ? "" : "s"} to confirm ·{" "}
          {naira(outstanding)} counted but not yet confirmed
        </p>
      </header>

      <VoidSale onDone={() => shifts.refetch()} />

      <section className="flex flex-col gap-3">
        <SectionTitle>Shifts</SectionTitle>
        {rows.length === 0 ? (
          <Card className="p-4 text-body text-text-dim">No cash shifts yet.</Card>
        ) : (
          rows.map((s) => <ShiftCard key={s.id} shift={s} userId={userId} eventId={eventId} />)
        )}
      </section>
    </Container>
  );
}

function ShiftCard({ shift, userId, eventId }: { shift: SupervisedShift; userId: string; eventId: string }) {
  const v = shift.variance;
  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words text-body font-semibold text-text">{cashierName(shift.cashier)}</p>
          <p className="text-helper text-text-faint">
            {formatDateTimeLong(shift.openedAt)}
            {shift.closedAt ? ` – ${formatTime(shift.closedAt)}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {shift.status === "OPEN" ? <Badge tone="ok">Open</Badge> : <Badge>Closed</Badge>}
          {v !== null ? (
            <Badge tone={v === 0 ? "ok" : v < 0 ? "danger" : "warn"}>
              {v === 0 ? "Balanced" : v < 0 ? `Short ${naira(-v)}` : `Over ${naira(v)}`}
            </Badge>
          ) : null}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Fig label="Float" value={naira(shift.openingFloat)} />
        <Fig label={`Sales (${shift.salesCount})`} value={naira(shift.salesTotal)} />
        <Fig label={shift.status === "OPEN" ? "Should hold now" : "Expected"} value={naira(shift.expectedCash)} />
        <Fig label="Counted" value={naira(shift.countedCash)} />
        <Fig label="Not yet confirmed" value={naira(shift.outstanding)} />
      </dl>
      {shift.voidedCount ? (
        <p className="text-helper text-text-faint">{shift.voidedCount} sale(s) cancelled in this shift.</p>
      ) : null}
      {shift.closeNote ? <p className="text-label text-text-dim">“{shift.closeNote}”</p> : null}
      {shift.remittances.length ? (
        <ul className="flex flex-col gap-3 border-t border-border pt-3">
          {shift.remittances.map((r) => (
            <RemittanceRow key={r.id} r={r} mine={r.recordedById === userId} eventId={eventId} />
          ))}
        </ul>
      ) : shift.status === "CLOSED" ? (
        <p className="text-helper text-text-faint">Nothing handed in yet.</p>
      ) : null}
    </Card>
  );
}

function RemittanceRow({ r, mine, eventId }: { r: ApiRemittance; mine: boolean; eventId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const review = useMutation({
    mutationFn: (approve: boolean) =>
      apiFetch(`/games/remittances/${encodeURIComponent(r.id)}/confirm`, {
        method: "POST",
        auth: true,
        body: { approve },
      }),
    onSuccess: (_, approve) => {
      toast(approve ? "Hand-in confirmed" : "Hand-in rejected");
      void qc.invalidateQueries({ queryKey: ["games-shifts", eventId] });
    },
    onError: (e) => toast(e instanceof Error ? e.message : "Couldn't save that.", { tone: "danger" }),
  });
  const s = REMIT[r.status];
  return (
    <li className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-label font-semibold text-text">
          {naira(r.amount)} · {r.method === "HANDOVER" ? "Hand-over" : "Bank deposit"}
        </p>
        <p className="text-helper text-text-faint">
          {formatDateTimeLong(r.createdAt)}
          {r.reference ? ` · ${r.reference}` : ""}
        </p>
      </div>
      {r.status === "PENDING_CONFIRMATION" && !mine ? (
        <div className="flex gap-2">
          <Button size="sm" disabled={review.isPending} onClick={() => review.mutate(true)}>
            Confirm received
          </Button>
          <Button size="sm" variant="secondary" disabled={review.isPending} onClick={() => review.mutate(false)}>
            Reject
          </Button>
        </div>
      ) : (
        <Badge tone={s.tone}>{r.status === "PENDING_CONFIRMATION" && mine ? "Someone else must confirm" : s.label}</Badge>
      )}
    </li>
  );
}

function VoidSale({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = useMutation({
    mutationFn: () =>
      apiFetch(`/games/orders/${encodeURIComponent(reference.trim())}/void`, {
        method: "POST",
        auth: true,
        body: { reason: reason.trim() },
      }),
    onSuccess: () => {
      setAsking(false);
      setReference("");
      setReason("");
      setError(null);
      toast("Sale cancelled — its passes no longer work");
      onDone();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't cancel the sale."),
  });

  return (
    <Card className="flex flex-col gap-3 p-4">
      <SectionTitle>Cancel a sale</SectionTitle>
      <p className="text-label text-text-dim">
        For a sale made by mistake. Only possible before any of its passes is played — and for cash, while the
        cashier&apos;s shift is still open. Online orders are flagged for a refund.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Order reference" placeholder="CROWDPASS_TXN_…" value={reference} onChange={(e) => setReference(e.target.value)} />
        <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
      </div>
      <Button
        variant="secondary"
        disabled={!reference.trim() || !reason.trim()}
        onClick={() => {
          setError(null);
          setAsking(true);
        }}
        className="w-full sm:w-auto"
      >
        Cancel sale…
      </Button>
      <ConfirmDialog
        open={asking}
        title="Cancel this sale?"
        confirmLabel="Cancel sale"
        cancelLabel="Keep it"
        tone="danger"
        busy={cancel.isPending}
        error={error}
        onConfirm={() => cancel.mutate()}
        onCancel={() => setAsking(false)}
      >
        Every pass on {reference.trim()} stops working. This can&apos;t be undone.
      </ConfirmDialog>
      {!asking ? <ErrorNote>{error}</ErrorNote> : null}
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

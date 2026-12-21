"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiFetch } from "@/lib/api";
import { formatDate } from "@/lib/format";
import type { ApiCoOrganizer, ApiCoOrganizerList } from "@/types/api";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { TextField } from "@/components/TextField";
import { useToast } from "@/components/Toast";
import { Button, Card, ErrorNote, Spinner } from "@/components/ui";

const path = (eventId: string) => `/organizer/events/${encodeURIComponent(eventId)}/co-organizers`;

function nameOf(p: ApiCoOrganizer): string {
  return `${p.firstName} ${p.lastName}`.trim() || p.email || "CrowdPass user";
}

/**
 * Add and remove co-organizers: people who can WATCH this event's
 * dashboard but change nothing.
 */
export function CoOrganizers({ eventId, eventName }: { eventId: string; eventName: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ApiCoOrganizer | null>(null);

  const list = useQuery({
    queryKey: ["co-organizers", eventId],
    queryFn: () => apiFetch<ApiCoOrganizerList>(path(eventId), { auth: true }),
  });

  const add = useMutation({
    mutationFn: () => apiFetch<ApiCoOrganizer>(path(eventId), { method: "POST", auth: true, body: { email: email.trim() } }),
    onSuccess: (p) => {
      setEmail("");
      setError(null);
      toast(`${nameOf(p)} can now see this event's dashboard.`, { tone: "ok" });
      void qc.invalidateQueries({ queryKey: ["co-organizers", eventId] });
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Couldn't add them. Try again."),
  });

  const remove = useMutation({
    mutationFn: (p: ApiCoOrganizer) =>
      apiFetch(`${path(eventId)}/${encodeURIComponent(p.id)}`, { method: "DELETE", auth: true }),
    onSuccess: () => {
      setRemoving(null);
      void qc.invalidateQueries({ queryKey: ["co-organizers", eventId] });
    },
  });

  const people = list.data?.coOrganizers ?? [];
  const full = !!list.data && people.length >= list.data.max;
  const validEmail = /^\S+@\S+\.\S+$/.test(email.trim());

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-section font-bold text-text">Co-organizers</h2>
        <p className="max-w-2xl text-label text-text-dim">
          People who can watch {eventName}&apos;s dashboard with you: sales, revenue, attendees,
          referrals, vendors and games. They can&apos;t change anything, request payouts or see
          your bank details. Each needs a CrowdPass account; they&apos;ll find the event in their
          host dashboard under &ldquo;Shared with you&rdquo;.
        </p>
      </div>

      <Card className="flex flex-col gap-3 p-4">
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (validEmail && !full) add.mutate();
          }}
        >
          <TextField
            label="Their email"
            type="email"
            autoComplete="off"
            placeholder="partner@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="flex-1"
          />
          <Button type="submit" disabled={!validEmail || full || add.isPending} className="w-full sm:w-auto">
            {add.isPending ? <Spinner /> : null} Add co-organizer
          </Button>
        </form>
        {full ? (
          <p className="text-helper text-text-faint">You&apos;ve reached the limit of {list.data?.max}.</p>
        ) : null}
        <ErrorNote>{error}</ErrorNote>
      </Card>

      {list.isPending ? (
        <div className="grid place-items-center py-8">
          <Spinner />
        </div>
      ) : list.isError ? (
        <ErrorNote>{list.error instanceof ApiError ? list.error.message : "Couldn't load co-organizers."}</ErrorNote>
      ) : people.length === 0 ? (
        <Card className="p-5 text-label text-text-faint">No co-organizers yet. Only you can see this dashboard.</Card>
      ) : (
        <Card className="flex flex-col divide-y divide-border">
          {people.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="break-words text-label font-semibold text-text">{nameOf(p)}</p>
                <p className="text-helper text-text-faint">
                  {p.email ? `${p.email} · ` : ""}added {formatDate(p.addedAt)}
                </p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setRemoving(p)}>
                Remove
              </Button>
            </div>
          ))}
        </Card>
      )}

      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing ? nameOf(removing) : ""}?`}
        confirmLabel="Remove"
        tone="danger"
        busy={remove.isPending}
        error={remove.error ? (remove.error instanceof ApiError ? remove.error.message : "Couldn't remove them.") : undefined}
        onConfirm={() => removing && remove.mutate(removing)}
        onCancel={() => setRemoving(null)}
      >
        They lose access to this event&apos;s dashboard straight away.
      </ConfirmDialog>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDownload, apiFetch } from "@/lib/api";
import { ROLE_LABEL, bpsPercent, naira } from "@/lib/games";
import { normalizePhone } from "@/lib/format";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Select } from "@/components/Select";
import { Sheet } from "@/components/Sheet";
import { StatTile } from "@/components/StatTile";
import { useToast } from "@/components/Toast";
import { Badge, Button, Card, ErrorNote, Field, SectionTitle, Spinner } from "@/components/ui";
import type { ApiGame, ApiGameStaff, ApiGamesReport, GameStaffRole } from "@/types/games";

const base = (eventId: string) => `/organizer/events/${encodeURIComponent(eventId)}/games`;
const isMoney = (v: string) => /^\d+(\.\d{1,2})?$/.test(v.trim());
const isPercent = (v: string) => /^\d+(\.\d{1,2})?$/.test(v.trim()) && Number(v) <= 100;

/**
 * The organizer's games page: catalog, staff, and the vendor report.
 *
 * Vendor shares are a percentage of each game's own takings (card and
 * cash), locked into every play when it's sold — editing a share only
 * changes later sales. CrowdPass takes nothing on games.
 */
/**
 * `readOnly`: a co-organizer watching. They see the report, the catalog and
 * who is on staff, with every action (edit, add, remove, the cash desk)
 * hidden; the API refuses those to them anyway.
 */
export function GamesManager({
  eventId,
  editable,
  readOnly = false,
}: {
  eventId: string;
  editable: boolean;
  readOnly?: boolean;
}) {
  return (
    <div className="flex flex-col gap-10">
      <Report eventId={eventId} readOnly={readOnly} />
      <Catalog eventId={eventId} editable={editable && !readOnly} />
      <Staff eventId={eventId} readOnly={readOnly} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

/** A Lagos calendar day as the API's ISO bounds. */
function dayBounds(day: string): { from: string; to: string } {
  return { from: `${day}T00:00:00+01:00`, to: `${day}T23:59:59.999+01:00` };
}

function Report({ eventId, readOnly }: { eventId: string; readOnly: boolean }) {
  const toast = useToast();
  const [day, setDay] = useState("");
  const qs = day ? `?${new URLSearchParams(dayBounds(day))}` : "";
  const report = useQuery({
    queryKey: ["games-report", eventId, day],
    queryFn: () => apiFetch<ApiGamesReport>(`${base(eventId)}/report${qs}`, { auth: true }),
    refetchInterval: 60_000,
  });
  const [downloading, setDownloading] = useState(false);

  async function exportCsv() {
    setDownloading(true);
    try {
      await apiDownload(`${base(eventId)}/report/export${qs}`, "games-report.csv");
    } catch (e) {
      toast(e instanceof Error ? e.message : "The download failed.", { tone: "danger" });
    } finally {
      setDownloading(false);
    }
  }

  const r = report.data;
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionTitle>Sales and vendor shares</SectionTitle>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-helper text-text-faint">Day</span>
            <input
              type="date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className="h-10 rounded-control border border-border bg-surface px-3 text-label text-text"
            />
          </label>
          {day ? (
            <Button size="sm" variant="ghost" onClick={() => setDay("")}>
              All days
            </Button>
          ) : null}
          <Button size="sm" variant="secondary" onClick={exportCsv} disabled={downloading}>
            {downloading ? <Spinner /> : null} Export CSV
          </Button>
          {readOnly ? null : (
            <Link
              href={`/games/staff/${encodeURIComponent(eventId)}/supervise`}
              className="inline-flex h-10 items-center rounded-control border border-border bg-surface px-4 text-label font-bold text-text hover:bg-surface-strong"
            >
              Cash desk
            </Link>
          )}
        </div>
      </div>

      {report.isError ? (
        <ErrorNote>{report.error instanceof Error ? report.error.message : "Couldn't load the report."}</ErrorNote>
      ) : !r ? (
        <Card className="p-6 text-label text-text-faint">Loading…</Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Game revenue" value={naira(r.totals.revenue)} hint={`${r.totals.playsSold} plays sold`} tone="accent" />
            <StatTile label="Card / transfer" value={naira(r.totals.onlineRevenue)} />
            <StatTile label="Cash" value={naira(r.totals.cashRevenue)} />
            <StatTile label="Owed to vendors" value={naira(r.totals.vendorShare)} hint={`Yours: ${naira(r.totals.organizerShare)}`} />
          </div>

          <div className="overflow-x-auto rounded-card border border-border">
            <table className="w-full min-w-[720px] text-left text-label">
              <thead className="bg-surface text-helper text-text-faint">
                <tr>
                  <th className="px-4 py-3 font-medium">Game</th>
                  <th className="px-4 py-3 font-medium">Vendor</th>
                  <th className="px-4 py-3 text-right font-medium">Card plays</th>
                  <th className="px-4 py-3 text-right font-medium">Cash plays</th>
                  <th className="px-4 py-3 text-right font-medium">Played</th>
                  <th className="px-4 py-3 text-right font-medium">Revenue</th>
                  <th className="px-4 py-3 text-right font-medium">Vendor share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {r.games.map((g) => (
                  <tr key={g.gameId}>
                    <td className="px-4 py-3 text-text">{g.gameName}</td>
                    <td className="px-4 py-3 text-text-dim">{g.vendorName}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-text-dim">{g.online.plays}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-text-dim">{g.cash.plays}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-text-dim">{g.playsUsed}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-text">{naira(g.revenue)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-text">{naira(g.vendorShare)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {r.vendors.length ? (
            <Card className="flex flex-col divide-y divide-border">
              <p className="px-4 py-3 text-label font-bold text-text">To pay each vendor</p>
              {r.vendors.map((v) => (
                <div key={v.vendorName} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-label font-semibold text-text">{v.vendorName}</p>
                    <p className="text-helper text-text-faint">
                      {v.games.join(", ")}
                      {v.vendorPhone ? ` · ${v.vendorPhone}` : ""}
                    </p>
                  </div>
                  <p className="text-body font-bold tabular-nums text-text">{naira(v.vendorShare)}</p>
                </div>
              ))}
            </Card>
          ) : null}
          <p className="text-helper text-text-faint">
            Shares are worked out per play at the price and percentage in force when it was sold. Cancelled sales are
            left out. CrowdPass charges no fee on games.
          </p>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

interface Draft {
  name: string;
  description: string;
  price: string;
  vendorName: string;
  vendorPhone: string;
  share: string;
}

const emptyDraft: Draft = { name: "", description: "", price: "", vendorName: "", vendorPhone: "", share: "" };

function draftOf(g: ApiGame): Draft {
  return {
    name: g.name,
    description: g.description ?? "",
    price: String(g.price),
    vendorName: g.vendorName,
    vendorPhone: g.vendorPhone ?? "",
    share: String(g.vendorShareBps / 100),
  };
}

function validate(d: Draft): Partial<Record<keyof Draft, string>> {
  const e: Partial<Record<keyof Draft, string>> = {};
  if (!d.name.trim()) e.name = "Name the game";
  if (!isMoney(d.price) || Number(d.price) <= 0) e.price = "Price of one play, in naira";
  if (!d.vendorName.trim()) e.vendorName = "Who runs it";
  if (d.vendorPhone.trim() && !normalizePhone(d.vendorPhone)) e.vendorPhone = "A Nigerian number";
  if (!isPercent(d.share)) e.share = "0 to 100";
  return e;
}

function Catalog({ eventId, editable }: { eventId: string; editable: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const games = useQuery({
    queryKey: ["games-catalog", eventId],
    queryFn: () => apiFetch<ApiGame[]>(base(eventId), { auth: true }),
  });
  const [editing, setEditing] = useState<ApiGame | "new" | null>(null);

  const toggle = useMutation({
    mutationFn: (g: ApiGame) =>
      apiFetch(`${base(eventId)}/${encodeURIComponent(g.id)}`, { method: "PATCH", auth: true, body: { active: !g.active } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["games-catalog", eventId] });
      void qc.invalidateQueries({ queryKey: ["games-report", eventId] });
    },
    onError: (e) => toast(e instanceof Error ? e.message : "Couldn't update the game.", { tone: "danger" }),
  });

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionTitle>Games</SectionTitle>
        {editable ? (
          <Button size="sm" onClick={() => setEditing("new")}>
            Add a game
          </Button>
        ) : null}
      </div>
      {games.isError ? (
        <ErrorNote>{games.error instanceof Error ? games.error.message : "Couldn't load the games."}</ErrorNote>
      ) : !games.data ? (
        <Card className="p-6 text-label text-text-faint">Loading…</Card>
      ) : games.data.length === 0 ? (
        <Card className="p-6 text-label text-text-dim">
          No games yet. Add each game with its price per play, the vendor who runs it, and their share.
        </Card>
      ) : (
        <Card className="flex flex-col divide-y divide-border">
          {games.data.map((g) => (
            <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="break-words text-body font-semibold text-text">{g.name}</p>
                  {g.active ? <Badge tone="ok">On sale</Badge> : <Badge>Off</Badge>}
                </div>
                <p className="mt-0.5 text-helper text-text-faint">
                  {naira(g.price)} a play · {g.vendorName} gets {bpsPercent(g.vendorShareBps)}
                </p>
              </div>
              {editable ? (
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setEditing(g)}>
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" disabled={toggle.isPending} onClick={() => toggle.mutate(g)}>
                    {g.active ? "Stop selling" : "Sell again"}
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
        </Card>
      )}
      <GameSheet
        eventId={eventId}
        game={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          void qc.invalidateQueries({ queryKey: ["games-catalog", eventId] });
          void qc.invalidateQueries({ queryKey: ["games-report", eventId] });
        }}
      />
    </section>
  );
}

function GameSheet({
  eventId,
  game,
  onClose,
  onSaved,
}: {
  eventId: string;
  game: ApiGame | "new" | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const key = game === null ? "closed" : game === "new" ? "new" : game.id;
  return (
    <Sheet open={game !== null} title={game === "new" ? "Add a game" : "Edit game"} onClose={onClose}>
      {game !== null ? <GameForm key={key} eventId={eventId} game={game === "new" ? null : game} onSaved={onSaved} /> : null}
    </Sheet>
  );
}

function GameForm({ eventId, game, onSaved }: { eventId: string; game: ApiGame | null; onSaved: () => void }) {
  const [d, setD] = useState<Draft>(game ? draftOf(game) : emptyDraft);
  const [errors, setErrors] = useState<Partial<Record<keyof Draft, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) => setD({ ...d, [k]: e.target.value });

  const save = useMutation({
    mutationFn: () => {
      const phone = normalizePhone(d.vendorPhone);
      const description = d.description.trim();
      const body = {
        name: d.name.trim(),
        price: Number(d.price),
        vendorName: d.vendorName.trim(),
        vendorShareBps: Math.round(Number(d.share) * 100),
        // A cleared description/phone is sent as "" on edit (the API stores null); omitted on create.
        ...(description || game ? { description } : {}),
        ...(phone ? { vendorPhone: phone } : game && !d.vendorPhone.trim() ? { vendorPhone: "" } : {}),
      };
      return game
        ? apiFetch(`${base(eventId)}/${encodeURIComponent(game.id)}`, { method: "PATCH", auth: true, body })
        : apiFetch(base(eventId), { method: "POST", auth: true, body });
    },
    onSuccess: onSaved,
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't save the game."),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = validate(d);
    setErrors(v);
    if (Object.keys(v).length === 0) save.mutate();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Field label="Game" value={d.name} onChange={set("name")} error={errors.name} maxLength={80} placeholder="Bouncy castle" />
      <Field label="Description" hint="optional" value={d.description} onChange={set("description")} maxLength={500} />
      <Field label="Price per play (₦)" inputMode="decimal" value={d.price} onChange={set("price")} error={errors.price} />
      <Field label="Vendor" value={d.vendorName} onChange={set("vendorName")} error={errors.vendorName} maxLength={120} />
      <Field label="Vendor phone" hint="optional" type="tel" value={d.vendorPhone} onChange={set("vendorPhone")} error={errors.vendorPhone} />
      <Field
        label="Vendor's share (%)"
        hint="of this game's takings"
        inputMode="decimal"
        value={d.share}
        onChange={set("share")}
        error={errors.share}
      />
      {game ? (
        <p className="text-helper text-text-faint">Price and share changes apply to plays sold from now on.</p>
      ) : null}
      <ErrorNote>{error}</ErrorNote>
      <Button type="submit" disabled={save.isPending} className="w-full">
        {save.isPending ? <Spinner /> : null} {game ? "Save" : "Add game"}
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

const ROLE_HELP: Record<GameStaffRole, string> = {
  CASHIER: "Sells plays for cash at a booth and prints slips.",
  ATTENDANT: "Scans passes at one game. Works offline.",
  SUPERVISOR: "Confirms cash handed in and cancels mistaken sales.",
};

function Staff({ eventId, readOnly }: { eventId: string; readOnly: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const staff = useQuery({
    queryKey: ["games-staff", eventId],
    queryFn: () => apiFetch<ApiGameStaff[]>(`${base(eventId)}/staff`, { auth: true }),
  });
  const games = useQuery({
    queryKey: ["games-catalog", eventId],
    queryFn: () => apiFetch<ApiGame[]>(base(eventId), { auth: true }),
  });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<GameStaffRole>("CASHIER");
  const [gameId, setGameId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiGameStaff | null>(null);

  const assign = useMutation({
    mutationFn: () =>
      apiFetch(`${base(eventId)}/staff`, {
        method: "POST",
        auth: true,
        body: { email: email.trim(), role, ...(role === "ATTENDANT" ? { gameId } : {}) },
      }),
    onSuccess: () => {
      setEmail("");
      setError(null);
      toast("Added. They'll find it at /games/staff when signed in.");
      void qc.invalidateQueries({ queryKey: ["games-staff", eventId] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't add them."),
  });
  const revoke = useMutation({
    mutationFn: (s: ApiGameStaff) =>
      apiFetch(`${base(eventId)}/staff/${encodeURIComponent(s.id)}`, { method: "DELETE", auth: true }),
    onSuccess: () => {
      setRevoking(null);
      void qc.invalidateQueries({ queryKey: ["games-staff", eventId] });
    },
  });

  const active = (staff.data ?? []).filter((s) => s.status === "ACTIVE");
  const canAssign = /^\S+@\S+\.\S+$/.test(email.trim()) && (role !== "ATTENDANT" || !!gameId);

  return (
    <section className="flex flex-col gap-4">
      <SectionTitle>Staff</SectionTitle>
      <p className="text-label text-text-dim">
        Anyone with a CrowdPass account. They sign in on their phone or booth device and open{" "}
        <span className="font-mono text-text">/games/staff</span>.
      </p>
      {readOnly ? null : (
      <Card className="flex flex-col gap-4 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Select
            label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value as GameStaffRole)}
            options={(["CASHIER", "ATTENDANT", "SUPERVISOR"] as const).map((r) => ({ value: r, label: ROLE_LABEL[r] }))}
            hint={ROLE_HELP[role]}
          />
          {role === "ATTENDANT" ? (
            <Select
              label="Game"
              value={gameId}
              placeholder="Pick a game"
              onChange={(e) => setGameId(e.target.value)}
              options={(games.data ?? []).map((g) => ({ value: g.id, label: g.name }))}
            />
          ) : null}
        </div>
        <ErrorNote>{error}</ErrorNote>
        <Button onClick={() => assign.mutate()} disabled={!canAssign || assign.isPending} className="w-full sm:w-auto">
          {assign.isPending ? <Spinner /> : null} Add to staff
        </Button>
      </Card>
      )}

      {staff.isError ? (
        <ErrorNote>{staff.error instanceof Error ? staff.error.message : "Couldn't load staff."}</ErrorNote>
      ) : active.length ? (
        <Card className="flex flex-col divide-y divide-border">
          {active.map((s) => {
            const name = [s.user.firstName, s.user.lastName].filter(Boolean).join(" ");
            return (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <p className="break-words text-label font-semibold text-text">{name || s.user.email}</p>
                  <p className="text-helper text-text-faint">
                    {ROLE_LABEL[s.role]}
                    {s.game ? ` · ${s.game.name}` : ""}
                    {name && s.user.email ? ` · ${s.user.email}` : ""}
                  </p>
                </div>
                {readOnly ? null : (
                  <Button size="sm" variant="ghost" onClick={() => setRevoking(s)}>
                    Remove
                  </Button>
                )}
              </div>
            );
          })}
        </Card>
      ) : staff.data ? (
        <Card className="p-4 text-label text-text-faint">No staff yet.</Card>
      ) : null}

      <ConfirmDialog
        open={!!revoking}
        title="Remove from staff?"
        confirmLabel="Remove"
        tone="danger"
        busy={revoke.isPending}
        error={revoke.error instanceof Error ? revoke.error.message : null}
        onConfirm={() => revoking && revoke.mutate(revoking)}
        onCancel={() => setRevoking(null)}
      >
        They lose access straight away. Scans their phone made offline still upload, so those passes can&apos;t be
        played again.
      </ConfirmDialog>
    </section>
  );
}

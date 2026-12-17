"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiFetch } from "@/lib/api";
import { formatTime } from "@/lib/format";
import { uuid } from "@/lib/games";
import { useHydrated } from "@/lib/use-hydrated";
import { fromB64, isGamePassToken, verifyPass } from "@/lib/game-pass";
import {
  deviceId as getDeviceId,
  loadPack,
  loadQueue,
  loadSeen,
  mergeManifest,
  saveQueue,
  saveSeen,
  type QueuedScan,
  type ScanPack,
} from "@/lib/game-scan-store";
import { BrandSpinner } from "@/components/BrandSpinner";
import { QrScanner } from "@/components/door/QrScanner";
import { Badge, Button, Card, Container, cx } from "@/components/ui";
import { StaffProblem } from "./StaffProblem";
import type { ApiManifest, ApiScanOutcome, ApiSyncResult, GameScanResult } from "@/types/games";

const SYNC_EVERY_MS = 10_000;
const MANIFEST_EVERY_MS = 60_000;
const RESULT_HOLD_MS = 1_800;
/** The API's SyncScansDto cap. */
const SYNC_BATCH = 500;

type Verdict = {
  result: GameScanResult;
  reference?: string;
  /** When it was first played, for a duplicate. */
  usedAt?: string | null;
  offline: boolean;
};

const VERDICT: Record<GameScanResult, { title: string; tone: "ok" | "danger" | "warn" }> = {
  ACCEPTED: { title: "Let them play", tone: "ok" },
  DUPLICATE: { title: "Already played", tone: "danger" },
  VOID: { title: "Cancelled pass", tone: "danger" },
  WRONG_GAME: { title: "Wrong game", tone: "warn" },
  INVALID: { title: "Not a valid pass", tone: "danger" },
};

const TONE_BG = { ok: "border-ok/40 bg-ok/15 text-ok", danger: "border-danger/40 bg-danger/15 text-danger", warn: "border-warn/40 bg-warn/15 text-warn" } as const;

/**
 * The scanner at one game (#games). Works with or without signal:
 *
 * - Every pass is checked on the phone first: Ed25519 signature (public key
 *   only), right game, not voided, not already played (per the last
 *   manifest and this phone's own scans). A wrong-game pass is never sent,
 *   so it is never used up.
 * - Online, the API then decides (`redeem`) — it's the only judge of a pass
 *   played on another phone a moment ago.
 * - Offline (or if the API can't be reached), the phone admits on its own
 *   check and queues the scan; queued scans upload as soon as there's
 *   signal. A pass played on two offline phones comes back as "already
 *   played elsewhere" — shown here for the record.
 *
 * Keep this tab open while offline: the page itself needs signal to load.
 */
export function AttendantScanner({ eventId, userId }: { eventId: string; userId: string }) {
  // The phone's stored pack and queue are the starting state; read them
  // only once in the browser.
  if (!useHydrated()) return <Loading />;
  return <Scanner eventId={eventId} userId={userId} />;
}

function Loading() {
  return (
    <div className="grid place-items-center py-24">
      <BrandSpinner label="Loading the scanner" />
    </div>
  );
}

function Scanner({ eventId, userId }: { eventId: string; userId: string }) {
  const [stored] = useState(() => loadPack(eventId, userId));
  const [pack, setPack] = useState<ScanPack | null>(stored);
  // With a stored pack the phone can scan straight away, signal or not.
  const [boot, setBoot] = useState<"loading" | "ready" | { error: unknown }>(stored ? "ready" : "loading");
  const [seen, setSeen] = useState<Record<string, string>>(() => loadSeen(eventId));
  const [queue, setQueue] = useState<QueuedScan[]>(() => loadQueue(eventId));
  const [online, setOnline] = useState(() => navigator.onLine);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [busy, setBusy] = useState(false);
  const [admitted, setAdmitted] = useState(0);
  const [conflicts, setConflicts] = useState<ApiScanOutcome[]>([]);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [deviceId] = useState(getDeviceId);
  const device = useRef(deviceId);
  const syncing = useRef(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const packRef = useRef<ScanPack | null>(null);
  useEffect(() => {
    packRef.current = pack;
  }, [pack]);

  const publicKey = useMemo(() => (pack ? fromB64(pack.publicKeyRaw) : null), [pack]);
  const usedSet = useMemo(() => new Set(pack?.used ?? []), [pack]);
  const voidSet = useMemo(() => new Set(pack?.void ?? []), [pack]);

  // Persist on every change: a dead battery must not lose a queued scan.
  const putQueue = useCallback(
    (fn: (q: QueuedScan[]) => QueuedScan[]) =>
      setQueue((q) => {
        const next = fn(q);
        saveQueue(eventId, next);
        return next;
      }),
    [eventId],
  );
  const putSeen = useCallback(
    (playId: string, at: string) =>
      setSeen((s) => {
        const next = { ...s, [playId]: at };
        saveSeen(eventId, next);
        return next;
      }),
    [eventId],
  );

  const fetchManifest = useCallback(
    async (prev: ScanPack | null) => {
      const since = prev ? `&since=${encodeURIComponent(prev.syncedAt)}` : "";
      const m = await apiFetch<ApiManifest>(
        `/games/attendant/manifest?eventId=${encodeURIComponent(eventId)}${since}`,
        { auth: true },
      );
      return mergeManifest(prev, m, userId);
    },
    [eventId, userId],
  );

  // Boot: refresh the stored pack (or fetch the first) from the network.
  useEffect(() => {
    fetchManifest(stored)
      .then((next) => {
        setPack(next);
        setBoot("ready");
      })
      .catch((error) => {
        // With a stored pack the phone keeps working offline; without one it can't verify anything.
        if (!stored) setBoot({ error });
      });
  }, [stored, fetchManifest]);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  // Upload queued offline scans.
  const sync = useCallback(async () => {
    if (syncing.current || !navigator.onLine) return;
    const batch = loadQueue(eventId).slice(0, SYNC_BATCH);
    if (!batch.length) return;
    syncing.current = true;
    try {
      const res = await apiFetch<ApiSyncResult>("/games/attendant/sync", {
        method: "POST",
        auth: true,
        body: { eventId, deviceId: device.current, scans: batch },
      });
      const done = new Set(res.results.map((r) => r.clientScanId));
      putQueue((q) => q.filter((s) => !done.has(s.clientScanId)));
      const dupes = res.results.filter((r) => r.result === "DUPLICATE");
      if (dupes.length) setConflicts((c) => [...dupes, ...c].slice(0, 50));
      setSyncError(null);
    } catch (e) {
      // Kept in the queue; the next tick tries again.
      setSyncError(e instanceof ApiError && e.isRetryable ? null : e instanceof Error ? e.message : "Upload failed");
    } finally {
      syncing.current = false;
    }
  }, [eventId, putQueue]);

  useEffect(() => {
    if (boot !== "ready") return;
    void sync();
    const t = setInterval(() => void sync(), SYNC_EVERY_MS);
    return () => clearInterval(t);
  }, [boot, online, sync]);

  useEffect(() => {
    if (boot !== "ready" || !online) return;
    const t = setInterval(() => {
      // A failed refresh keeps the last pack; the next tick tries again.
      if (packRef.current) fetchManifest(packRef.current).then(setPack, () => undefined);
    }, MANIFEST_EVERY_MS);
    return () => clearInterval(t);
  }, [boot, online, fetchManifest]);

  useEffect(() => () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
  }, []);

  function show(v: Verdict) {
    setVerdict(v);
    if (v.result === "ACCEPTED") setAdmitted((n) => n + 1);
    try {
      navigator.vibrate?.(v.result === "ACCEPTED" ? 80 : [200, 100, 200]);
    } catch {
      // No vibration motor.
    }
    if (holdTimer.current) clearTimeout(holdTimer.current);
    // A good scan clears itself; a refusal waits for a tap, so it's not missed.
    if (v.result === "ACCEPTED") holdTimer.current = setTimeout(() => setVerdict(null), RESULT_HOLD_MS);
  }

  async function onCode(raw: string) {
    if (busy || verdict || !pack || !publicKey) return;
    setBusy(true);
    try {
      const token = raw.trim();
      const claims = isGamePassToken(token) ? await verifyPass(token, publicKey) : null;
      if (!claims) return show({ result: "INVALID", offline: true });
      if (claims.gameId !== pack.game.id) return show({ result: "WRONG_GAME", offline: true });
      if (voidSet.has(claims.playId)) return show({ result: "VOID", offline: true });
      if (usedSet.has(claims.playId) || seen[claims.playId]) {
        return show({ result: "DUPLICATE", usedAt: seen[claims.playId] ?? null, offline: true });
      }

      const clientScanId = uuid();
      const scannedAt = new Date().toISOString();
      if (navigator.onLine) {
        try {
          const out = await apiFetch<ApiScanOutcome>("/games/attendant/redeem", {
            method: "POST",
            auth: true,
            timeout: 6_000,
            body: { eventId, token, deviceId: device.current, clientScanId },
          });
          if (out.result === "ACCEPTED") putSeen(claims.playId, out.usedAt ?? scannedAt);
          if (out.result === "ACCEPTED" || out.result === "DUPLICATE") {
            setPack((p) => (p ? { ...p, used: [...p.used, claims.playId] } : p));
          }
          if (out.result === "VOID") setPack((p) => (p ? { ...p, void: [...p.void, claims.playId] } : p));
          return show({ result: out.result, reference: out.play?.reference, usedAt: out.usedAt, offline: false });
        } catch (e) {
          // Only a lost connection falls through to offline admission. A real
          // refusal (403 etc.) is shown as-is.
          if (!(e instanceof ApiError && e.isRetryable)) throw e;
        }
      }
      // Offline: admit on the phone's own check; upload later with the same id.
      putSeen(claims.playId, scannedAt);
      putQueue((q) => [...q, { clientScanId, token, scannedAt }]);
      show({ result: "ACCEPTED", offline: true });
    } catch (e) {
      setSyncError(e instanceof Error ? e.message : "Scan failed");
    } finally {
      setBusy(false);
    }
  }

  if (boot === "loading") return <Loading />;
  if (typeof boot === "object") return <StaffProblem error={boot.error} role="game attendant" />;
  if (!pack) return null;

  const v = verdict ? VERDICT[verdict.result] : null;
  return (
    <Container className="flex flex-col gap-4 py-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-label text-text-dim">{pack.eventName}</p>
          <h1 className="break-words text-title font-bold text-text">{pack.game.name}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone={online ? "ok" : "warn"}>{online ? "Online" : "Offline"}</Badge>
          {queue.length ? <Badge tone="warn">{queue.length} to upload</Badge> : null}
        </div>
      </header>

      {!pack.game.active ? (
        <Card className="border-warn/40 bg-warn/10 p-4 text-label text-warn">
          The organizer has closed this game. Check with them before letting anyone play.
        </Card>
      ) : null}

      <QrScanner paused={busy || !!verdict} onCode={(c) => void onCode(c)} />

      {verdict && v ? (
        <button
          type="button"
          onClick={() => setVerdict(null)}
          aria-live="assertive"
          className={cx("flex flex-col gap-1 rounded-card border p-5 text-left", TONE_BG[v.tone])}
        >
          <span className="text-title font-bold">{v.title}</span>
          <span className="text-label">
            {verdict.result === "DUPLICATE" && verdict.usedAt
              ? `First played at ${formatTime(verdict.usedAt)}. `
              : verdict.result === "WRONG_GAME"
                ? `This pass is for another game, not ${pack.game.name}. `
                : verdict.result === "INVALID"
                  ? "Not a CrowdPass game pass, or it's been altered. "
                  : ""}
            {verdict.reference ? `${verdict.reference}. ` : ""}
            {verdict.offline && verdict.result === "ACCEPTED" ? "Checked offline — will upload. " : ""}
            {verdict.result === "ACCEPTED" ? "" : "Tap to scan the next one."}
          </span>
        </button>
      ) : (
        <p className="text-center text-label text-text-dim">
          {busy ? "Checking…" : "Scan the QR on the slip or phone."} {admitted ? `${admitted} admitted this session.` : ""}
        </p>
      )}

      {syncError ? <p className="text-helper text-danger">{syncError}</p> : null}

      {!online ? (
        <p className="text-helper text-text-faint">
          No signal: passes are checked on this phone and uploaded when you&apos;re back online. Keep this page open —
          it can&apos;t reload without signal.
        </p>
      ) : null}

      {conflicts.length ? (
        <Card className="flex flex-col gap-2 p-4">
          <p className="text-label font-bold text-text">Played elsewhere first</p>
          <p className="text-helper text-text-faint">
            Passes this phone admitted offline that another scanner had already taken. Recorded for the organizer.
          </p>
          <ul className="flex flex-col gap-1">
            {conflicts.map((c) => (
              <li key={c.clientScanId} className="font-mono text-helper text-text-dim">
                {c.play?.reference ?? "Unknown pass"}
                {c.usedAt ? ` · first played ${formatTime(c.usedAt)}` : ""}
              </li>
            ))}
          </ul>
          <Button variant="ghost" size="sm" onClick={() => setConflicts([])} className="w-fit">
            Clear
          </Button>
        </Card>
      ) : null}
    </Container>
  );
}

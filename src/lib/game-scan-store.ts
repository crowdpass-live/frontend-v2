import { uuid } from "./games";
import type { ApiManifest } from "@/types/games";

/**
 * What an attendant's phone keeps so it can keep admitting players with no
 * signal, in localStorage (small, synchronous, survives a reload):
 *
 *   pack   — the game, the public key, and the passes already USED/VOID as
 *            of the last manifest (refreshed by delta while online);
 *   seen   — passes this phone has admitted, so the same slip can't play
 *            twice here while offline;
 *   queue  — scans admitted offline, waiting to be uploaded. Removed only
 *            once the API has recorded them, so nothing is lost to a dead
 *            battery or a closed tab.
 *
 * Keyed by event so one phone can work several events' arenas.
 */

const DEVICE_KEY = "cp-games-device";
const key = (kind: "pack" | "seen" | "queue", eventId: string) => `cp-games-${kind}:${eventId}`;

export interface ScanPack {
  eventId: string;
  eventName: string;
  /** For whom it was fetched: a pack never carries over to another account. */
  userId: string;
  game: { id: string; name: string; active: boolean };
  publicKeyRaw: string;
  used: string[];
  void: string[];
  /** The last manifest's `generatedAt`: the `since` of the next delta. */
  syncedAt: string;
}

export interface QueuedScan {
  clientScanId: string;
  token: string;
  scannedAt: string;
}

function read<T>(k: string): T | null {
  try {
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(k: string, v: unknown): void {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    // Storage full or blocked: the in-memory state still works for this
    // session; the scanner warns that offline scans won't survive a reload.
  }
}

/** Stable per browser: the API keys offline scans by (deviceId, clientScanId). */
export function deviceId(): string {
  let id = read<string>(DEVICE_KEY);
  if (!id) {
    id = uuid();
    write(DEVICE_KEY, id);
  }
  return id;
}

export function loadPack(eventId: string, userId: string): ScanPack | null {
  const pack = read<ScanPack>(key("pack", eventId));
  return pack && pack.userId === userId ? pack : null;
}

/** A full manifest replaces the lists; a delta (`since`) adds to them. */
export function mergeManifest(prev: ScanPack | null, m: ApiManifest, userId: string): ScanPack {
  const keep = prev && !m.full && prev.game.id === m.game.id;
  const used = new Set(keep ? prev.used : []);
  const voided = new Set(keep ? prev.void : []);
  for (const id of m.usedPlayIds) used.add(id);
  for (const id of m.voidPlayIds) voided.add(id);
  const pack: ScanPack = {
    eventId: m.event.id,
    eventName: m.event.name,
    userId,
    game: m.game,
    publicKeyRaw: m.publicKey.raw,
    used: [...used],
    void: [...voided],
    syncedAt: m.generatedAt,
  };
  write(key("pack", m.event.id), pack);
  return pack;
}

/** playId → when this phone admitted it. */
export function loadSeen(eventId: string): Record<string, string> {
  return read<Record<string, string>>(key("seen", eventId)) ?? {};
}

export function saveSeen(eventId: string, seen: Record<string, string>): void {
  write(key("seen", eventId), seen);
}

export function loadQueue(eventId: string): QueuedScan[] {
  return read<QueuedScan[]>(key("queue", eventId)) ?? [];
}

export function saveQueue(eventId: string, queue: QueuedScan[]): void {
  write(key("queue", eventId), queue);
}

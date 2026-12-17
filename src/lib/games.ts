import { apiFetch } from "./api";
import type {
  ApiCashSale,
  ApiGameCheckout,
  ApiGameOrder,
  ApiPublicGames,
  GameStaffRole,
} from "@/types/games";

/**
 * Funfair games (#games). Browser- and server-safe helpers; the staff
 * screens' own calls live beside them in their components.
 *
 * Only events an admin has switched games on for have any of this — every
 * games endpoint 404s for the rest, and nothing here is shown without it.
 */

/** Plays one order may carry (`MAX_PLAYS_PER_ORDER` in the API). */
export const MAX_PLAYS_PER_ORDER = 50;

/** `gameId → quantity`; zero-quantity lines are dropped, never sent. */
export type Cart = Record<string, number>;

export function cartItems(cart: Cart): { gameId: string; quantity: number }[] {
  return Object.entries(cart)
    .filter(([, q]) => q > 0)
    .map(([gameId, quantity]) => ({ gameId, quantity }));
}

export function cartPlays(cart: Cart): number {
  return Object.values(cart).reduce((n, q) => n + Math.max(0, q), 0);
}

/** Kobo-exact: summed in kobo so ₦333.33 × 3 never reads ₦999.9899. */
export function cartTotal(cart: Cart, prices: Map<string, number>): number {
  const kobo = Object.entries(cart).reduce(
    (sum, [id, q]) => sum + Math.round((prices.get(id) ?? 0) * 100) * Math.max(0, q),
    0,
  );
  return kobo / 100;
}

/**
 * Naira for cash work, where ₦0 is a real figure (no sales yet, a balanced
 * till) — `money()` would print "Free". `signed` shows +/− for a variance.
 */
export function naira(n: number | null | undefined, { signed = false } = {}): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (!signed || n === 0) return `${n < 0 ? "−" : ""}₦${abs}`;
  return `${n > 0 ? "+" : "−"}₦${abs}`;
}

/** Basis points as a percentage, e.g. 1250 → "12.5%". */
export function bpsPercent(bps: number): string {
  return `${(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
}

export const ROLE_LABEL: Record<GameStaffRole, string> = {
  CASHIER: "Cashier",
  ATTENDANT: "Attendant",
  SUPERVISOR: "Supervisor",
};

/** Where each role works. */
export function staffPath(eventId: string, role: GameStaffRole): string {
  const base = `/games/staff/${encodeURIComponent(eventId)}`;
  return role === "CASHIER" ? `${base}/booth` : role === "ATTENDANT" ? `${base}/scan` : `${base}/supervise`;
}

/**
 * A random UUID, also on the http:// LAN address a booth may be tested on
 * (where `crypto.randomUUID` is missing: it needs a secure context).
 */
export function uuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ---------------------------------------------------------------------------
// Public (no account)
// ---------------------------------------------------------------------------

/** Null when the event has no games (switched off, or none on sale). */
export async function fetchPublicGames(eventId: string): Promise<ApiPublicGames | null> {
  try {
    const res = await apiFetch<ApiPublicGames>(`/games/events/${encodeURIComponent(eventId)}`, {
      cache: "no-store",
    });
    return res.games.length ? res : null;
  } catch {
    // A games strip is extra; its failure must never break the event page.
    return null;
  }
}

export interface GameCheckoutPayload {
  eventId: string;
  items: { gameId: string; quantity: number }[];
  buyerName: string;
  buyerEmail: string;
  buyerPhone?: string;
  paymentProvider: "PAYSTACK" | "MONNIFY";
  returnUrl: string;
}

/**
 * `POST /games/checkout`. Never retried: a timeout may still have created
 * the order (the caller says so instead). Games reserve nothing, so an
 * abandoned order costs nobody anything.
 */
export function startGameCheckout(payload: GameCheckoutPayload): Promise<ApiGameCheckout> {
  return apiFetch<ApiGameCheckout>("/games/checkout", {
    method: "POST",
    body: payload,
    timeout: 60_000,
  });
}

/** The reference is the credential, as for tickets. */
export function fetchGameOrder(reference: string): Promise<ApiGameOrder> {
  return apiFetch<ApiGameOrder>(`/games/orders/${encodeURIComponent(reference)}`, {
    cache: "no-store",
  });
}

// ---------------------------------------------------------------------------
// Cashier
// ---------------------------------------------------------------------------

export function cashSale(body: {
  eventId: string;
  items: { gameId: string; quantity: number }[];
  clientSaleId: string;
  buyerName?: string;
  buyerPhone?: string;
}): Promise<ApiCashSale> {
  return apiFetch<ApiCashSale>("/games/cashier/sales", {
    method: "POST",
    body,
    auth: true,
    timeout: 30_000,
  });
}

export function reprintSlips(reference: string): Promise<ApiCashSale> {
  return apiFetch<ApiCashSale>(`/games/cashier/sales/${encodeURIComponent(reference)}/slips`, {
    auth: true,
  });
}

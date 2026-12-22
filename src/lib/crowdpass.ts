import { ApiError, apiFetch } from "./api";
import type {
  ApiClaimResult,
  ApiClaimVerifyResult,
  ApiEvent,
  ApiEventList,
  EventCategory,
  ApiFiatMethod,
  ApiCryptoMethod,
  ApiPaymentMethods,
  ApiPublicStats,
  ApiPublicStalls,
  ApiPurchaseResult,
  ApiTicket,
  ApiVerifyResult,
  DeliveryChannel,
  PaymentProvider,
} from "@/types/api";

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export interface EventQuery {
  page?: number;
  limit?: number;
  search?: string;
  category?: EventCategory;
  location?: string;
  /** ISO date. Events starting before this are excluded. */
  startDate?: string;
  /** ISO date. Events that end before this are excluded. */
  endsAfter?: string;
}

/**
 * `GET /events` — the public browse/search list.
 *
 * Note what the caller has to supply: the endpoint does NOT exclude events
 * that have already happened, and it sorts by `startTime` ascending, so an
 * unfiltered first page is the *oldest* events in the database — the ones
 * whose sales closed months ago. Callers wanting a browse experience must
 * pass `endsAfter` or `startDate` (see `fetchUpcomingEvents`).
 */
export function fetchEvents(query: EventQuery = {}): Promise<ApiEventList> {
  const params = new URLSearchParams();
  params.set("page", String(query.page ?? 1));
  params.set("limit", String(query.limit ?? 12));
  if (query.search) params.set("search", query.search);
  if (query.category) params.set("category", query.category);
  if (query.location) params.set("location", query.location);
  if (query.startDate) params.set("startDate", query.startDate);
  if (query.endsAfter) params.set("endsAfter", query.endsAfter);

  return apiFetch<ApiEventList>(`/events?${params.toString()}`, {
    // Short revalidate: the list carries `totalAvailable`, and a long cache
    // would advertise a sold-out event as having seats. `no-store` would cost
    // a round trip on every flyer-driven visit for no real gain.
    next: { revalidate: 30 },
  });
}

/**
 * Events that haven't finished yet, soonest start first: the ones already
 * running come first, then the ones still to come.
 *
 * It filters on `endTime` because sales run until `endTime`, so an event that
 * started an hour ago is still buyable and belongs on Discover. Filtering on
 * `startTime` hid it the moment the doors opened.
 *
 * `endsAfter` is newer than some deployed APIs, and under
 * `forbidNonWhitelisted` an older one 400s on it. Then this falls back to
 * `startDate`, the old not-started-yet list, rather than breaking the page.
 * Drop the fallback once every API has `endsAfter`.
 */
export async function fetchUpcomingEvents(
  query: Omit<EventQuery, "startDate" | "endsAfter"> = {},
): Promise<ApiEventList> {
  const now = new Date().toISOString();
  try {
    return await fetchEvents({ ...query, endsAfter: now });
  } catch (err) {
    if (err instanceof ApiError && err.status === 400) {
      return fetchEvents({ ...query, startDate: now });
    }
    throw err;
  }
}

/**
 * Whether an event has started, so it is running now. Only meaningful for
 * events from `fetchUpcomingEvents`, which have not ended.
 */
export function hasStarted(
  event: { startTime: string },
  now: number = Date.now(),
): boolean {
  return new Date(event.startTime).getTime() <= now;
}

/**
 * `GET /events/:slug` — public, published events only.
 *
 * Revalidated rather than cached forever: `available` and `isOnSale` are
 * computed per-request server-side, so a fully static page would advertise a
 * sold-out tier as available. 30s is short enough that the tier list is
 * honest and long enough to absorb a flyer-driven traffic spike, and the
 * checkout page re-reads the live figures before taking money regardless.
 */
export function fetchEventBySlug(slug: string): Promise<ApiEvent> {
  return apiFetch<ApiEvent>(`/events/${encodeURIComponent(slug)}`, {
    next: { revalidate: 30, tags: [`event:${slug}`] },
  });
}

/**
 * `GET /stats/public` — the landing page's "by the numbers". The backend
 * caches it for five minutes, so revalidating faster would only re-fetch the
 * same figures.
 */
export function fetchPublicStats(): Promise<ApiPublicStats> {
  return apiFetch<ApiPublicStats>("/stats/public", {
    next: { revalidate: 300 },
  });
}

/**
 * `GET /events/:slug/stall-types` — the vendor section of the event page.
 * Short-lived cache: `remaining` moves as the organizer approves vendors.
 */
export function fetchPublicStalls(slug: string): Promise<ApiPublicStalls> {
  return apiFetch<ApiPublicStalls>(`/events/${encodeURIComponent(slug)}/stall-types`, {
    next: { revalidate: 30, tags: [`event:${slug}`] },
  });
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export interface PaymentOptions {
  currency: string | null;
  fiat: ApiFiatMethod | null;
  crypto: ApiCryptoMethod | null;
}

/**
 * `GET /payments/methods?eventId=` — which rails this event can actually
 * take money on.
 *
 * The backend only lists a fiat provider when the organizer has a *real*
 * subaccount (placeholder codes from the dev enable flow are filtered out),
 * so anything returned here is safe to offer. Never hardcode PAYSTACK as a
 * fallback: offering a provider the organizer hasn't enabled hands the buyer
 * a button that always fails at gateway init.
 */
export async function fetchPaymentMethods(
  eventId: string,
): Promise<PaymentOptions> {
  const data = await apiFetch<ApiPaymentMethods>(
    `/payments/methods?eventId=${encodeURIComponent(eventId)}`,
  );
  const methods = data?.methods ?? [];
  return {
    currency: data?.currency ?? null,
    fiat: (methods.find((m) => m.type === "fiat") as ApiFiatMethod) ?? null,
    crypto:
      (methods.find((m) => m.type === "crypto") as ApiCryptoMethod) ?? null,
  };
}

/**
 * Every card/transfer provider this event can take money on — what a vendor
 * may pay a stall fee with. Stall fees are fiat-only: crypto can't carry
 * them, so the crypto entry is dropped rather than offered.
 */
export async function fetchFiatProviders(eventId: string): Promise<ApiFiatMethod[]> {
  const data = await apiFetch<ApiPaymentMethods>(
    `/payments/methods?eventId=${encodeURIComponent(eventId)}`,
    { cache: "no-store" },
  );
  return (data?.methods ?? []).filter((m): m is ApiFiatMethod => m.type === "fiat");
}

/**
 * `GET /payments/verify?reference=` — idempotent settlement check.
 *
 * This is not merely a read: it settles the transaction if the provider
 * webhook hasn't arrived, which is the whole reason the buyer's return trip
 * polls it. `PENDING` is a normal steady state, never a failure — bank
 * transfer and USSD legitimately take minutes.
 */
export function verifyPayment(reference: string): Promise<ApiVerifyResult> {
  return apiFetch<ApiVerifyResult>(
    `/payments/verify?reference=${encodeURIComponent(reference)}`,
    { timeout: 60_000, cache: "no-store" },
  );
}

// ---------------------------------------------------------------------------
// Tickets
// ---------------------------------------------------------------------------

export interface PurchaseItem {
  ticketTypeId: string;
  quantity: number;
}

/**
 * One ticket type is `ticketTypeId` + `quantity`; several (a family's
 * Adult + Kids) is `items`, never both. The single shape is kept for
 * one type so a one-type order works against an API that predates
 * `items`.
 */
export type PurchasePayload = PurchaseFields &
  (
    | { ticketTypeId: string; quantity: number; items?: never }
    | { items: PurchaseItem[]; ticketTypeId?: never; quantity?: never }
  );

interface PurchaseFields {
  eventId: string;
  buyerEmail: string;
  buyerName: string;
  buyerPhone?: string;
  deliveryChannel: DeliveryChannel;
  paymentProvider: PaymentProvider;
  returnUrl?: string;
  /** The last `/r/:code` opened for this event (#50); see `lib/referral`. */
  referralCode?: string;
  /** The buyer agreed to hear from the organizer (NDPA). Omitted unless ticked. */
  marketingOptIn?: boolean;
}

/**
 * Optional fields newer than some deployed API. Under
 * `forbidNonWhitelisted` an API that predates one rejects the whole
 * purchase, so each is dropped and the purchase retried instead.
 */
const DROPPABLE: (keyof PurchaseFields)[] = ["returnUrl", "referralCode", "marketingOptIn"];

/**
 * `POST /tickets/purchase` — the guest purchase endpoint.
 *
 * Public (`@Public() + OptionalJwtAuthGuard`): no account, no token. With
 * `auth` (a signed-in buyer, #28) the bearer rides along through
 * `/api/backend`, binding the ticket to that account so it appears in My
 * tickets instead of on an account upserted from the email. Without it, the
 * backend upserts a User row by email so the mint worker has a wallet to mint
 * into, which is why `buyerEmail` is the identity here and has to be right —
 * it is also where the ticket is delivered.
 *
 * Long timeout: this call initializes the transaction with Paystack or
 * Monnify, so it waits on a third party before it can answer. A timeout does
 * NOT mean the purchase failed — see `CheckoutForm` for the recovery.
 *
 * The `DROPPABLE` fields (`returnUrl`, `referralCode`, `marketingOptIn`) are
 * retried away rather than feature-flagged. The backend runs
 * `ValidationPipe({ forbidNonWhitelisted: true })`, so a deployment that
 * predates the `returnUrl` DTO field rejects the whole purchase with
 * `"property returnUrl should not exist"` — which would break every sale on
 * this site the moment it went live ahead of the API. Feature-detecting it
 * here means the frontend can ship first and starts using the field the
 * moment the API supports it, with no flag for anyone to remember to flip.
 *
 * Retrying is safe in this one case and only this one: validation runs before
 * the controller, so the rejected attempt provably created no transaction and
 * reserved no seat. Never retry a purchase on any other error. Losing the
 * referral code there only leaves the sale unattributed.
 */
export async function purchaseTicket(
  payload: PurchasePayload,
  { auth = false }: { auth?: boolean } = {},
): Promise<ApiPurchaseResult> {
  const post = async (body: PurchasePayload) => {
    try {
      return await apiFetch<ApiPurchaseResult>("/tickets/purchase", {
        method: "POST",
        body,
        timeout: 60_000,
        auth,
      });
    } catch (err) {
      // Signed in, the call goes through `/api/backend`, which answers its
      // own upstream timeout with a 504. That is the same unknown outcome as
      // a browser timeout — the transaction may exist — so it must take the
      // same "go and check" path (status 0), never invite a second attempt.
      if (auth && err instanceof ApiError && err.status === 504) {
        throw new ApiError(0, err.message, err.body);
      }
      throw err;
    }
  };

  let body = payload;
  // One retry per droppable field at most; anything else is thrown as-is.
  for (let attempt = 0; ; attempt++) {
    try {
      return await post(body);
    } catch (err) {
      const rejected =
        err instanceof ApiError
          ? DROPPABLE.filter((f) => body[f] !== undefined && err.rejectedProperty(f))
          : [];
      if (!rejected.length || attempt >= DROPPABLE.length) throw err;
      // A returnUrl fallback lands the buyer on the API's own result page
      // until it catches up; they still pay and still settle.
      const next = { ...body };
      for (const f of rejected) delete next[f];
      body = next;
    }
  }
}

export interface ClaimPayload {
  eventId: string;
  ticketTypeId: string;
  fullName: string;
  matNo: string;
  buyerEmail: string;
  buyerPhone?: string;
  deliveryChannel: DeliveryChannel;
}

/**
 * `POST /tickets/claim` — public, no auth, tighter-throttled than every
 * other endpoint (8 requests/minute per IP). Redeems a matNo + full name the
 * organizer has pre-imported for a `claimOnly` tier into a `CONFIRMED`
 * ticket in one write — no gateway, no polling.
 *
 * Never auto-retry this on failure: a wrong name increments a per-entry
 * failed-attempt counter and locks the matric number after 3, and the IP
 * throttle is tight enough that a naive retry loop burns the buyer's whole
 * budget for the minute.
 */
export function claimTicket(payload: ClaimPayload): Promise<ApiClaimResult> {
  return apiFetch<ApiClaimResult>("/tickets/claim", {
    method: "POST",
    body: payload,
  });
}

export interface VerifyClaimPayload {
  eventId: string;
  ticketTypeId: string;
  fullName: string;
  matNo: string;
}

/**
 * `POST /tickets/claim/verify` — step one of the two-step claim form.
 * Checks a matNo + full name against the imported claim list without
 * creating anything, so the buyer can see a green check before being
 * asked for contact details.
 *
 * Same throttle tier as `claimTicket` (8/min) and the same per-entry
 * lockout underneath — a wrong name here counts toward the entry's
 * 3-strike lockout exactly like a wrong name in the real claim would.
 * Never auto-retry, for the same reason `claimTicket` never does.
 */
export function verifyClaim(
  payload: VerifyClaimPayload,
): Promise<ApiClaimVerifyResult> {
  return apiFetch<ApiClaimVerifyResult>("/tickets/claim/verify", {
    method: "POST",
    body: payload,
  });
}

/**
 * `GET /tickets/:reference` — public single-ticket lookup.
 *
 * Public by design: a guest buyer has no account, so the reference in their
 * confirmation email is the only key they hold. That makes the reference
 * bearer-grade — treat the ticket URL as the ticket.
 */
export function fetchTicketByReference(reference: string): Promise<ApiTicket> {
  return apiFetch<ApiTicket>(`/tickets/${encodeURIComponent(reference)}`, {
    cache: "no-store",
  });
}

/**
 * Answers a ticket's post-purchase form (merch size and colour). One shot:
 * the backend refuses a second submission. Returns the updated ticket.
 */
export function submitTicketForm(
  reference: string,
  answers: Record<string, string>,
): Promise<ApiTicket> {
  return apiFetch<ApiTicket>(`/tickets/${encodeURIComponent(reference)}/form`, {
    method: "POST",
    body: { answers },
  });
}

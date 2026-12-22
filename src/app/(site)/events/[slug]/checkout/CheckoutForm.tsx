"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError } from "@/lib/api";
import { fetchPaymentMethods, purchaseTicket, type PurchasePayload } from "@/lib/crowdpass";
import { referralCodeFor } from "@/lib/referral";
import { money, normalizePhone } from "@/lib/format";
import { normalizeCryptoDeposit } from "@/lib/crypto-deposit";
import { rememberPendingPurchase } from "@/lib/pending";
import { CardIcon, CoinIcon } from "@/components/icons";
import { Stepper } from "@/components/Stepper";
import { Button, Card, ErrorNote, Field, SectionTitle, Container, Spinner, cx } from "@/components/ui";
import type { ApiEvent, ApiTicketType, PaymentProvider } from "@/types/api";

/**
 * Guest checkout: no account, no password.
 *
 * The email is the identity — `POST /tickets/purchase` upserts a User row
 * from it so the mint worker has a wallet to mint into, and it is where the
 * ticket lands. Everything else on this form is either the order or the rail
 * it settles on.
 */
const schema = z.object({
  buyerName: z
    .string()
    .trim()
    .min(2, "Enter the name that should appear on the ticket")
    .max(120, "That name is too long"),
  buyerEmail: z
    .string()
    .trim()
    .min(1, "We need an email to send your ticket to")
    .email("That doesn't look like a valid email"),
  // Optional, but if given it must survive normalization — the backend DTO
  // rejects anything that isn't E.164 and fails the entire purchase on it.
  buyerPhone: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || normalizePhone(v) !== null, {
      message: "Enter a valid Nigerian number, e.g. 0801 234 5678",
    }),
});

type FormValues = z.infer<typeof schema>;

/** The backend's cap on one order, across every ticket type in it. */
const MAX_PER_ORDER = 10;

/** How many of this tier one buyer may take, respecting its own limits. */
function maxQuantityFor(tier: ApiTicketType): number {
  if (!tier.isOnSale) return 0;
  const caps = [tier.available, tier.maxPerUser || Infinity, MAX_PER_ORDER].filter(
    (n) => Number.isFinite(n),
  );
  return Math.max(0, Math.min(...caps));
}

/**
 * One tier with its own counter. A family picks 2 Adult and 3 Kids here and
 * pays once — every tier is counted independently, up to the order cap.
 */
function TierRow({
  tier,
  currency,
  count,
  max,
  onChange,
}: {
  tier: ApiTicketType;
  currency: string;
  count: number;
  max: number;
  onChange: (next: number) => void;
}) {
  const disabled = !tier.isOnSale || tier.available <= 0;
  return (
    <div
      className={cx(
        "flex flex-wrap items-center gap-x-4 gap-y-3 py-4",
        disabled && "opacity-45",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-semibold text-text">
          {tier.name}
        </span>
        <span className="block text-helper text-text-faint">
          {money(tier.price, currency)}
          {" · "}
          {tier.available <= 0
            ? "Sold out"
            : `${tier.available} left${tier.maxPerUser ? ` · max ${tier.maxPerUser}/person` : ""}`}
        </span>
      </span>
      <Stepper
        label={`${tier.name} tickets`}
        value={count}
        min={0}
        max={max}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}

function MethodOption({
  icon,
  title,
  subtitle,
  selected,
  onSelect,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-4 rounded-control py-4 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent">
      <input
        type="radio"
        name="method"
        className="sr-only"
        checked={selected}
        onChange={onSelect}
      />
      <span className="grid size-12 shrink-0 place-items-center rounded-control bg-surface text-text-dim">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-semibold text-text">
          {title}
        </span>
        <span className="block text-helper text-text-faint">{subtitle}</span>
      </span>
      <span
        aria-hidden
        className={cx(
          "grid size-8 shrink-0 place-items-center rounded-lg border-2 transition-colors",
          selected ? "border-accent" : "border-border-strong",
        )}
      >
        {selected ? <span className="size-3 rounded-full bg-accent" /> : null}
      </span>
    </label>
  );
}

/** The signed-in buyer, for prefill (#28). Null is a guest. */
export interface CheckoutBuyer {
  name: string;
  email: string;
  phone: string;
}

export function CheckoutForm({
  event,
  buyer = null,
}: {
  event: ApiEvent;
  buyer?: CheckoutBuyer | null;
}) {
  const router = useRouter();
  const currency = event.currency || "NGN";
  // Claim-only tiers are never buyable through this form — the backend
  // rejects them outright regardless of price or provider. The event page
  // routes those to the claim dialog instead; excluding them here means a
  // buyer can never select one and get a checkout-time rejection.
  const tiers = useMemo(
    () => (event.ticketTypes ?? []).filter((t) => !t.claimOnly),
    [event.ticketTypes],
  );

  // How many of each tier the buyer wants, by tier id. Starts at one of the
  // first tier on sale, as the single-tier form did.
  const [requested, setRequested] = useState<Record<string, number>>(() => {
    const first = tiers.find((t) => maxQuantityFor(t) > 0);
    return first ? { [first.id]: 1 } : {};
  });
  const [chosenLane, setChosenLane] = useState<"fiat" | "crypto" | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // NDPA: the organizer may market only to buyers who ticked this themselves.
  const [marketingOptIn, setMarketingOptIn] = useState(false);

  // Which rails this organizer can actually take money on. Deliberately not
  // defaulted to PAYSTACK — the backend only lists a provider once the
  // organizer has a real subaccount, and offering one they haven't enabled
  // hands the buyer a button that always fails at gateway init.
  const methods = useQuery({
    queryKey: ["payment-methods", event.id],
    queryFn: () => fetchPaymentMethods(event.id),
  });

  // Both of the values below are DERIVED, not synced through an effect.
  //
  // The effect version had a window of one render where the state disagreed
  // with the props that determine it — a buyer who tapped Pay in that window
  // submitted the stale value. Deriving closes the window and drops two
  // effects.

  // Defaults to the only rail on offer until the buyer picks one.
  const lane =
    chosenLane ??
    (methods.data?.fiat ? "fiat" : methods.data?.crypto ? "crypto" : null);

  // The order: each tier with a count, clamped to that tier's own limits (a
  // tier can sell down between renders), in the order the tiers are listed.
  const lines = tiers
    .map((tier) => ({
      tier,
      quantity: Math.min(requested[tier.id] ?? 0, maxQuantityFor(tier)),
    }))
    .filter((l) => l.quantity > 0);
  const ticketCount = lines.reduce((n, l) => n + l.quantity, 0);
  // A tier's counter stops where it would push the order past the cap.
  const maxFor = (tier: ApiTicketType) =>
    Math.min(
      maxQuantityFor(tier),
      MAX_PER_ORDER - ticketCount + (requested[tier.id] ?? 0),
    );

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    mode: "onBlur",
    defaultValues: {
      buyerName: buyer?.name ?? "",
      buyerEmail: buyer?.email ?? "",
      buyerPhone: buyer?.phone ?? "",
    },
  });

  // Signed in with complete, valid details: show them as one summary line
  // with an Edit button instead of three fields to retype. Editable, not
  // hidden — they may be buying for someone else. Anything missing or
  // invalid (no real name yet, a phone the DTO would reject) opens the
  // fields from the start.
  const [editingBuyer, setEditingBuyer] = useState(
    () =>
      !buyer ||
      !schema.safeParse({
        buyerName: buyer.name,
        buyerEmail: buyer.email,
        buyerPhone: buyer.phone,
      }).success,
  );

  const total = lines.reduce((sum, l) => sum + Number(l.tier.price) * l.quantity, 0);

  const purchase = useMutation({
    mutationFn: (payload: PurchasePayload) =>
      purchaseTicket(payload, { auth: !!buyer }),
    onSuccess: (result, payload) => {
      // A crypto purchase that needs a deposit carries where-to-send-what.
      // Null for every other lane, and for an instruction we can't read.
      const deposit =
        payload.paymentProvider === "CRYPTO" ? normalizeCryptoDeposit(result.crypto) : null;

      // Remember the reference before navigating away. The gateway redirect
      // comes back with a reference in the query string, but a buyer who
      // closes the tab mid-payment and reopens the site has nothing else to
      // reconnect them to their pending order.
      rememberPendingPurchase({
        reference: result.reference,
        eventSlug: event.slug,
        eventName: event.name,
        amount: result.amount,
        currency: result.currency,
        ticketReference: result.tickets?.[0]?.reference ?? null,
        crypto: deposit,
      });

      const first = result.tickets?.[0]?.reference;

      // Free events settle in the same write — no gateway round trip.
      if (result.free && first) {
        router.push(`/tickets/${first}?celebrate=1`);
        return;
      }

      // Crypto, covered by the buyer's custodial USDC: already settled, so
      // straight to the ticket — never a deposit screen for money already
      // paid. The ticket page owns the mint wait.
      if (result.paidFromBalance && first) {
        router.push(`/tickets/${first}?celebrate=1`);
        return;
      }

      // Crypto, short: send the buyer to deposit USDC (#30). `checkoutUrl`
      // is null on this lane — there is no gateway to redirect to.
      if (deposit) {
        router.push(`/checkout/crypto/${encodeURIComponent(result.reference)}`);
        return;
      }

      if (result.checkoutUrl) {
        // The one navigation that is NOT router.push: the gateway is a
        // different origin and must own the tab, so its 3-D Secure step and
        // its redirect back to us both work.
        window.location.assign(result.checkoutUrl);
        return;
      }

      // A crypto response with no readable deposit, or a fiat init that
      // returned no URL. The callback page polls settlement and knows how to
      // render every terminal state.
      router.push(
        `/checkout/callback?reference=${encodeURIComponent(result.reference)}`,
      );
    },
    onError: (err) => {
      // A timeout says nothing about whether the purchase happened — the call
      // waits on Paystack, so the transaction may exist. Send the buyer to
      // the callback page to find out rather than inviting a second attempt
      // that would take a second seat.
      if (err instanceof ApiError && err.status === 0) {
        setSubmitError(
          "We lost the connection while setting up your payment. Checking whether it went through…",
        );
        window.setTimeout(() => router.push("/checkout/callback"), 1200);
        return;
      }
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Something went wrong setting up your payment. Please try again.",
      );
    },
  });

  const provider: PaymentProvider | null =
    lane === "crypto"
      ? "CRYPTO"
      : lane === "fiat"
        ? (methods.data?.fiat?.provider ?? null)
        : null;

  const onSubmit = form.handleSubmit((values) => {
    setSubmitError(null);
    if (!lines.length || !provider) {
      setSubmitError("Pick a ticket and a payment method to continue.");
      return;
    }

    const phone = normalizePhone(values.buyerPhone);
    // The last referral link opened for this event, if still live.
    const referralCode = referralCodeFor(event.id);

    purchase.mutate({
      eventId: event.id,
      // One tier goes as the single-type shape every API version accepts;
      // only a mixed order needs `items`.
      ...(lines.length === 1
        ? { ticketTypeId: lines[0].tier.id, quantity: lines[0].quantity }
        : {
            items: lines.map((l) => ({
              ticketTypeId: l.tier.id,
              quantity: l.quantity,
            })),
          }),
      buyerEmail: values.buyerEmail.trim(),
      buyerName: values.buyerName.trim(),
      // Omitted entirely when absent — sending null fails the DTO's
      // `forbidNonWhitelisted`-adjacent validation on a malformed string.
      ...(phone ? { buyerPhone: phone } : null),
      deliveryChannel: "EMAIL",
      paymentProvider: provider,
      // Honoured only if this origin is on the backend's allowlist
      // (CORS_ORIGINS / APP_URL); otherwise the backend keeps its own
      // callback page and the buyer still settles, just on the API's page.
      returnUrl: `${window.location.origin}/checkout/callback`,
      ...(referralCode ? { referralCode } : null),
      ...(marketingOptIn ? { marketingOptIn: true } : null),
    });
  });

  const busy = purchase.isPending;
  const noRails =
    methods.isSuccess && !methods.data.fiat && !methods.data.crypto;

  return (
    <form
      onSubmit={onSubmit}
      className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start lg:gap-12"
    >
      <div className="flex flex-col gap-8">
      {/* Ticket */}
      <section className="flex flex-col gap-1">
        <SectionTitle>{tiers.length > 1 ? "Select tickets" : "Select ticket"}</SectionTitle>
        {tiers.length > 1 ? (
          <p className="text-helper text-text-faint">
            Mix ticket types in one order — up to {MAX_PER_ORDER} tickets.
          </p>
        ) : null}
        {tiers.length === 0 ? (
          <p className="py-4 text-body text-text-dim">
            No tickets are available for purchase on this event.
          </p>
        ) : null}
        <div className="divide-y divide-border">
          {tiers.map((t) => (
            <TierRow
              key={t.id}
              tier={t}
              currency={currency}
              count={Math.min(requested[t.id] ?? 0, maxQuantityFor(t))}
              max={maxFor(t)}
              onChange={(next) =>
                setRequested((prev) => ({ ...prev, [t.id]: next }))
              }
            />
          ))}
        </div>
      </section>

      {/* Buyer — the piece the mobile design has no equivalent for, because
       * mobile always has a session to read name and email from. */}
      <section className="flex flex-col gap-4 border-t border-border pt-6">
        <div>
          <SectionTitle>Your details</SectionTitle>
          <p className="mt-1 text-helper text-text-faint">
            {buyer
              ? ticketCount > 1
                ? "Your tickets go to My tickets and are emailed to you."
                : "Your ticket goes to My tickets and is emailed to you."
              : ticketCount > 1
                ? "No account needed. Your tickets are emailed to you."
                : "No account needed. Your ticket is emailed to you."}
          </p>
        </div>
        {editingBuyer ? (
          <>
            <Field
              label="Full name"
              autoComplete="name"
              placeholder="Ada Okeke"
              error={form.formState.errors.buyerName?.message}
              {...form.register("buyerName")}
            />
            <Field
              label="Email"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="ada@example.com"
              error={form.formState.errors.buyerEmail?.message}
              {...form.register("buyerEmail")}
            />
            <Field
              label="Phone"
              hint="optional"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="0801 234 5678"
              error={form.formState.errors.buyerPhone?.message}
              {...form.register("buyerPhone")}
            />
          </>
        ) : (
          <Card className="flex items-center justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="truncate text-body font-semibold text-text">
                {form.getValues("buyerName")}
              </p>
              <p className="truncate text-helper text-text-dim">
                {[form.getValues("buyerEmail"), form.getValues("buyerPhone")]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="w-auto shrink-0"
              onClick={() => setEditingBuyer(true)}
            >
              Edit
            </Button>
          </Card>
        )}
        <label className="flex cursor-pointer items-start gap-3 py-1 text-label text-text-dim">
          <input
            type="checkbox"
            checked={marketingOptIn}
            onChange={(e) => setMarketingOptIn(e.target.checked)}
            className="mt-0.5 size-5 shrink-0 accent-accent"
          />
          Tell me about future events from this organizer.
        </label>
      </section>

      {/* Payment */}
      <section className="flex flex-col gap-1 border-t border-border pt-6">
        <SectionTitle>Payment</SectionTitle>
        {methods.isPending ? (
          <p className="py-4 text-body text-text-faint">
            <Spinner className="mr-2 align-[-2px]" />
            Loading payment options…
          </p>
        ) : noRails ? (
          <Card className="mt-3 p-4 text-body text-text-dim">
            This organizer hasn&apos;t finished setting up payments yet, so
            tickets can&apos;t be sold right now.
          </Card>
        ) : methods.isError ? (
          <div className="mt-3 flex flex-col gap-3">
            <ErrorNote>Could not load payment options.</ErrorNote>
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              onClick={() => methods.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {methods.data?.fiat ? (
              <MethodOption
                icon={<CardIcon />}
                title="Pay with card or transfer"
                subtitle={
                  methods.data.fiat.methods.length
                    ? methods.data.fiat.methods
                        .map((m) => FIAT_LABELS[m] ?? m)
                        .join(" · ")
                    : "Card · Transfer · USSD"
                }
                selected={lane === "fiat"}
                onSelect={() => setChosenLane("fiat")}
              />
            ) : null}
            {methods.data?.crypto ? (
              <MethodOption
                icon={<CoinIcon />}
                title="Pay with crypto"
                subtitle={
                  methods.data.crypto.tokens.length
                    ? methods.data.crypto.tokens.join(" · ")
                    : "USDC"
                }
                selected={lane === "crypto"}
                onSelect={() => setChosenLane("crypto")}
              />
            ) : null}
          </div>
        )}
      </section>

      {submitError ? <ErrorNote>{submitError}</ErrorNote> : null}
      </div>

      {/* Order summary + pay.
       *
       * ONE element in two positions, not two elements: a fixed bottom bar on
       * a phone, a sticky sidebar card from `lg`. Rendering it twice would put
       * two submit buttons in one form, and the browser would treat the first
       * as the implicit submit on Enter — so the visible button and the one
       * that actually fires could differ by breakpoint.
       *
       * No fee row: the buyer pays the advertised price and nothing more — the
       * 5% platform fee is organizer-side and deducted at settlement. This
       * resolves open issue #2 in the design doc the same way the mobile app
       * resolved it. */}
      <aside className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-bg/95 backdrop-blur lg:sticky lg:top-24 lg:z-auto lg:rounded-card lg:border lg:bg-surface lg:backdrop-blur-none">
        <Container className="flex flex-col gap-3 py-4 lg:max-w-none lg:gap-5 lg:px-6 lg:py-6">
          <p className="hidden text-section font-bold text-text lg:block">
            Order summary
          </p>

          {lines.length ? (
            <ul className="flex flex-col gap-1">
              {lines.map((l) => (
                <li
                  key={l.tier.id}
                  className="flex items-baseline justify-between gap-4"
                >
                  <span className="truncate text-label text-text-faint">
                    {`${l.quantity} × ${l.tier.name}`}
                  </span>
                  <span className="shrink-0 text-body font-bold text-text">
                    {money(Number(l.tier.price) * l.quantity, currency)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-label text-text-faint">No ticket selected</p>
          )}

          {/* Only on the sidebar — the mobile bar has no room, and the total
           * is already the line above it. */}
          <div className="hidden border-t border-border pt-4 lg:flex lg:items-baseline lg:justify-between lg:gap-4">
            <span className="text-body text-text-dim">Total</span>
            <span className="text-title font-bold text-text">
              {money(total, currency)}
            </span>
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={!lines.length || !provider || busy}
          >
            {busy ? (
              <>
                <Spinner />
                Setting up payment…
              </>
            ) : total === 0 ? (
              ticketCount > 1 ? "Get tickets" : "Get ticket"
            ) : (
              `Pay ${money(total, currency)}`
            )}
          </Button>

          <p className="hidden text-center text-helper text-text-faint lg:block">
            You&apos;ll be redirected to a secure checkout.
          </p>
        </Container>
      </aside>
    </form>
  );
}

const FIAT_LABELS: Record<string, string> = {
  CARD: "Card",
  BANK_TRANSFER: "Transfer",
  USSD: "USSD",
  APPLE_PAY: "Apple Pay",
};

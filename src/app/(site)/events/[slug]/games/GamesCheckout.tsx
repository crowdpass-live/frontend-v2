"use client";

import { useMemo, useState } from "react";
import { ApiError } from "@/lib/api";
import { money, normalizePhone } from "@/lib/format";
import {
  MAX_PLAYS_PER_ORDER,
  cartItems,
  cartPlays,
  cartTotal,
  startGameCheckout,
  type Cart,
} from "@/lib/games";
import { Stepper } from "@/components/Stepper";
import { Button, Card, ErrorNote, Field, Spinner, cx } from "@/components/ui";
import type { ApiPublicGames } from "@/types/games";

/** Read back by the return page when a gateway drops the reference param. */
export const PENDING_GAME_ORDER_KEY = "cp-games-pending";

const PROVIDER_LABEL = { PAYSTACK: "Paystack", MONNIFY: "Monnify" } as const;
type Provider = keyof typeof PROVIDER_LABEL;

export function GamesCheckout({
  eventId,
  games,
  providers,
  buyer,
}: {
  eventId: string;
  games: ApiPublicGames;
  providers: Provider[];
  buyer: { name: string; email: string; phone: string } | null;
}) {
  const [cart, setCart] = useState<Cart>({});
  const [name, setName] = useState(buyer?.name ?? "");
  const [email, setEmail] = useState(buyer?.email ?? "");
  const [phone, setPhone] = useState(buyer?.phone ?? "");
  const [provider, setProvider] = useState<Provider | null>(providers[0] ?? null);
  const [errors, setErrors] = useState<Partial<Record<"name" | "email" | "phone", string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const prices = useMemo(() => new Map(games.games.map((g) => [g.id, g.price])), [games]);
  const plays = cartPlays(cart);
  const total = cartTotal(cart, prices);
  const room = MAX_PLAYS_PER_ORDER - plays;

  function setQty(gameId: string, q: number) {
    setCart((c) => ({ ...c, [gameId]: q }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !provider || plays === 0) return;
    const next: typeof errors = {};
    if (!name.trim()) next.name = "Your name, for the receipt";
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) next.email = "Your passes are emailed here";
    const e164 = normalizePhone(phone);
    if (phone.trim() && !e164) next.phone = "A Nigerian number, e.g. 0801 234 5678";
    setErrors(next);
    if (Object.keys(next).length) return;

    setBusy(true);
    setSubmitError(null);
    try {
      const res = await startGameCheckout({
        eventId,
        items: cartItems(cart),
        buyerName: name.trim(),
        buyerEmail: email.trim(),
        ...(e164 ? { buyerPhone: e164 } : {}),
        paymentProvider: provider,
        returnUrl: `${window.location.origin}/games/return`,
      });
      try {
        sessionStorage.setItem(PENDING_GAME_ORDER_KEY, res.reference);
      } catch {
        // Private mode: the gateway's own reference param still brings them back.
      }
      // The gateway is another origin and must own the tab (3-D Secure).
      window.location.assign(res.checkoutUrl);
    } catch (err) {
      setBusy(false);
      // Never retried: a timeout may have created the order. Nothing is
      // reserved, so the honest advice is to check email before paying again.
      if (err instanceof ApiError && err.status === 0) {
        setSubmitError(
          "We lost the connection while setting up your payment. If you were charged, your passes will arrive by email — check before trying again.",
        );
        return;
      }
      setSubmitError(err instanceof Error ? err.message : "Couldn't start the payment. Please try again.");
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6" noValidate>
      <section className="flex flex-col gap-3" aria-label="Games">
        {games.games.map((g) => {
          const q = cart[g.id] ?? 0;
          return (
            <Card key={g.id} className={cx("flex flex-col gap-3 p-4", q > 0 && "border-accent-tint-border")}>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="break-words text-body font-semibold text-text">{g.name}</p>
                  {g.description ? (
                    <p className="mt-1 whitespace-pre-line break-words text-label text-text-dim">{g.description}</p>
                  ) : null}
                </div>
                <p className="shrink-0 text-body font-bold text-text">{money(g.price, games.currency)}</p>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-helper text-text-faint">Plays</span>
                <Stepper
                  value={q}
                  min={0}
                  max={q + room}
                  onChange={(n) => setQty(g.id, n)}
                  label={`plays of ${g.name}`}
                  disabled={busy}
                />
              </div>
            </Card>
          );
        })}
        {room === 0 ? (
          <p className="text-helper text-text-faint">
            {MAX_PLAYS_PER_ORDER} plays is the most for one order — buy again for more.
          </p>
        ) : null}
      </section>

      <section className="flex flex-col gap-4" aria-label="Your details">
        <Field label="Full name" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} autoComplete="name" maxLength={120} />
        <Field
          label="Email"
          type="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
          autoComplete="email"
          hint="passes are sent here"
        />
        <Field
          label="Phone"
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          error={errors.phone}
          autoComplete="tel"
          hint="optional"
        />
      </section>

      {providers.length > 1 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-label text-text-dim">Pay with</legend>
          <div className="flex gap-2">
            {providers.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={provider === p}
                onClick={() => setProvider(p)}
                className={cx(
                  "h-11 rounded-control border px-4 text-label font-bold",
                  provider === p ? "border-accent bg-accent text-ink" : "border-border bg-surface text-text",
                )}
              >
                {PROVIDER_LABEL[p]}
              </button>
            ))}
          </div>
        </fieldset>
      ) : null}

      {!provider ? (
        <ErrorNote>Online payment isn&apos;t available for this event yet — pay with cash at a games booth.</ErrorNote>
      ) : null}
      <ErrorNote>{submitError}</ErrorNote>

      <Card className="flex items-center justify-between gap-4 p-4">
        <div>
          <p className="text-helper text-text-faint">
            {plays} play{plays === 1 ? "" : "s"}
          </p>
          <p className="text-title font-bold text-text">{plays ? money(total, games.currency) : "—"}</p>
        </div>
        <Button type="submit" disabled={busy || plays === 0 || !provider} className="min-w-[150px]">
          {busy ? <Spinner /> : null}
          {busy ? "Starting…" : "Pay"}
        </Button>
      </Card>
      <p className="text-center text-helper text-text-faint">
        Each play is its own QR code. Show it at that game; it works once.
      </p>
    </form>
  );
}

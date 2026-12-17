"use client";

import Link from "next/link";
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@/lib/api";
import { verifyPayment } from "@/lib/crowdpass";
import { fetchGameOrder } from "@/lib/games";
import { formatDateTimeLong, money } from "@/lib/format";
import { BrandSpinner } from "@/components/BrandSpinner";
import { TicketQr } from "@/components/TicketQr";
import { PrintSlipsButton } from "@/components/PrintSlipsButton";
import { passSlips } from "@/components/games/SlipPrinter";
import { Badge, ButtonLink, Card, ErrorNote } from "@/components/ui";
import type { ApiGameOrder, GamePlayStatus } from "@/types/games";

const PLAY: Record<GamePlayStatus, { label: string; tone: "ok" | "info" | "danger" }> = {
  VALID: { label: "Ready to play", tone: "ok" },
  USED: { label: "Played", tone: "info" },
  VOID: { label: "Cancelled", tone: "danger" },
};

/** Poll quickly for this long, then back off. */
const FAST_POLL_MS = 3 * 60_000;

type OrderState = ApiGameOrder & { failed?: boolean };

/**
 * An order's passes. While unpaid it settles the payment itself
 * (`/payments/verify` settles a missed webhook), then shows one QR per play.
 * Bank transfer and USSD can take minutes: PENDING is not a failure.
 */
export function GameOrderView({ reference, fromCheckout }: { reference: string; fromCheckout: boolean }) {
  const startedRef = useRef<number | null>(null);
  const order = useQuery({
    queryKey: ["game-order", reference],
    queryFn: async (): Promise<OrderState> => {
      const first = await fetchGameOrder(reference);
      if (first.status !== "PENDING") return first;
      const settle = await verifyPayment(reference).catch(() => null);
      if (settle?.status === "SUCCESS") return fetchGameOrder(reference);
      return { ...first, failed: settle?.status === "FAILED" };
    },
    refetchInterval: (q) => {
      const d = q.state.data;
      if (!d || d.status !== "PENDING" || d.failed) return false;
      const now = Date.now();
      startedRef.current ??= now;
      return now - startedRef.current > FAST_POLL_MS ? 15_000 : 4_000;
    },
    retry: (n, err) => !(err instanceof ApiError && err.status === 404) && n < 3,
  });

  if (order.isPending) {
    return (
      <div className="grid place-items-center py-24">
        <BrandSpinner label="Loading your passes" />
      </div>
    );
  }
  if (order.isError) {
    const notFound = order.error instanceof ApiError && order.error.status === 404;
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <h1 className="text-title font-bold text-text">{notFound ? "Order not found" : "Couldn't load your passes"}</h1>
        <p className="text-body text-text-dim">
          {notFound
            ? "Check the link in your passes email."
            : "Check your connection and reload. Your passes are also in your email."}
        </p>
      </div>
    );
  }

  const o = order.data;
  if (o.status === "PENDING") {
    return (
      <div className="flex flex-col items-center gap-5 py-16 text-center">
        {o.failed ? null : <BrandSpinner label="Confirming your payment" />}
        <h1 className="text-title font-bold text-text">
          {o.failed ? "The payment didn't go through" : "Confirming your payment…"}
        </h1>
        <p className="text-body text-text-dim">
          {o.failed
            ? "You weren't charged for these passes. Go back to the event to try again."
            : fromCheckout
              ? "Transfers and USSD can take a few minutes. Your passes appear here, and in your email, as soon as it lands."
              : "This order hasn't been paid yet."}
        </p>
        <ButtonLink href={`/events/${o.event.slug}`} variant="secondary" className="w-full sm:w-auto">
          Back to {o.event.name}
        </ButtonLink>
      </div>
    );
  }

  const valid = o.passes.filter((p) => p.status === "VALID");
  const ready = valid.length;
  const slipOpts = { orderReference: o.reference, paidAt: o.paidAt, channel: o.channel };
  return (
    <>
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-title font-bold text-text">Your game passes</h1>
          {o.status === "VOIDED" ? <Badge tone="danger">Cancelled</Badge> : null}
        </div>
        <p className="text-label text-text-dim">
          <Link href={`/events/${o.event.slug}`} className="hover:text-text">
            {o.event.name}
          </Link>
          {" · "}
          {money(o.amount, o.currency)}
          {o.paidAt ? ` · ${formatDateTimeLong(o.paidAt)}` : ""}
        </p>
        <p className="font-mono text-helper text-text-faint">{o.reference}</p>
      </header>

      {o.status === "VOIDED" ? (
        <ErrorNote>This order was cancelled; its passes no longer work.</ErrorNote>
      ) : (
        <Card className="p-4 text-label text-text-dim">
          {ready} of {o.passes.length} ready to play. Show one QR at its game —
          each works once. Keep the email or bookmark this page.
        </Card>
      )}

      {o.status !== "VOIDED" && ready > 0 ? (
        <PrintSlipsButton
          label={ready === 1 ? "Print pass" : `Print all ${ready} passes`}
          slips={passSlips(o.event.name, valid, slipOpts)}
        />
      ) : null}

      <ul className="grid gap-4 sm:grid-cols-2">
        {o.passes.map((p) => {
          const s = PLAY[p.status];
          return (
            <li key={p.reference}>
              <Card className="flex flex-col items-center gap-3 p-5 text-center">
                <div className="flex w-full items-center justify-between gap-2">
                  <p className="min-w-0 truncate text-left text-body font-semibold text-text">{p.gameName}</p>
                  <Badge tone={s.tone}>{s.label}</Badge>
                </div>
                {p.status === "VALID" ? (
                  // A light quiet zone: phone scanners struggle with a QR on near-black.
                  <div className="rounded-control bg-text p-3">
                    <TicketQr token={p.token} size={200} alt={`Pass for ${p.gameName}`} />
                  </div>
                ) : null}
                <p className="font-mono text-label text-text-dim">{p.reference}</p>
                {p.status === "VALID" && o.status !== "VOIDED" && ready > 1 ? (
                  <PrintSlipsButton
                    size="sm"
                    showWidth={false}
                    className="w-full"
                    label="Print this pass"
                    slips={passSlips(o.event.name, [p], slipOpts)}
                  />
                ) : null}
              </Card>
            </li>
          );
        })}
      </ul>
    </>
  );
}

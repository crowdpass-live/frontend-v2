"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { PENDING_GAME_ORDER_KEY } from "@/app/(site)/events/[slug]/games/GamesCheckout";
import { useHydrated } from "@/lib/use-hydrated";
import { BrandSpinner } from "@/components/BrandSpinner";
import { ButtonLink, Container } from "@/components/ui";

function pendingReference(): string | null {
  try {
    return sessionStorage.getItem(PENDING_GAME_ORDER_KEY);
  } catch {
    return null;
  }
}

/** No reference from the gateway: use the one remembered before leaving. */
export function ReturnFallback() {
  const router = useRouter();
  const hydrated = useHydrated();
  const ref = hydrated ? pendingReference() : null;

  useEffect(() => {
    if (ref) router.replace(`/games/orders/${encodeURIComponent(ref)}?paid=1`);
  }, [ref, router]);

  if (!hydrated || ref) {
    return (
      <Container className="grid place-items-center py-24">
        <BrandSpinner />
      </Container>
    );
  }
  return (
    <Container className="flex flex-col items-center gap-4 py-24 text-center">
      <h1 className="text-title font-bold text-text">We couldn&apos;t find your order</h1>
      <p className="text-body text-text-dim">
        If you paid, your game passes are on their way to your email. The email
        also has a link back to them.
      </p>
      <ButtonLink href="/events" variant="secondary" className="w-full sm:w-auto">
        Browse events
      </ButtonLink>
    </Container>
  );
}

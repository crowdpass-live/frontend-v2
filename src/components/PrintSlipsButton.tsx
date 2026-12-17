"use client";

import { useState } from "react";
import { useHydrated } from "@/lib/use-hydrated";
import { Button, cx } from "./ui";
import {
  ThermalPrinter,
  readSlipWidth,
  saveSlipWidth,
  type SlipWidth,
  type ThermalJob,
  type ThermalSlip,
} from "./games/SlipPrinter";

function PrinterIcon() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <path d="M6 14h12v7H6z" />
    </svg>
  );
}

/**
 * Print slips on a thermal roll — a ticket, or game passes — with the roll
 * width beside it (58 mm handhelds, 80 mm desk printers). The width is
 * remembered per device, and shared with the cash booth.
 *
 * It opens the system print dialog: a Bluetooth printer must be reachable
 * from there (on Android, pair it and install its print service app).
 */
export function PrintSlipsButton({
  slips,
  label = "Print",
  showWidth = true,
  size = "md",
  className,
}: {
  slips: ThermalSlip[];
  label?: string;
  /** Hide the roll-width toggle, e.g. beside a second button on the page. */
  showWidth?: boolean;
  size?: "md" | "sm";
  className?: string;
}) {
  const hydrated = useHydrated();
  const [picked, setPicked] = useState<SlipWidth | null>(null);
  const [job, setJob] = useState<ThermalJob | null>(null);
  const width: SlipWidth = picked ?? (hydrated ? readSlipWidth() : 58);

  function pick(w: SlipWidth) {
    setPicked(w);
    saveSlipWidth(w);
  }

  return (
    <div className={cx("flex items-center gap-2", className)}>
      <Button
        type="button"
        variant="secondary"
        size={size}
        className="flex-1"
        disabled={slips.length === 0 || job !== null}
        onClick={() => setJob({ slips, nonce: Date.now() })}
      >
        <PrinterIcon />
        {label}
      </Button>
      {showWidth ? (
        <div className="flex gap-1" role="group" aria-label="Paper width">
          {([58, 80] as const).map((w) => (
            <button
              key={w}
              type="button"
              aria-pressed={width === w}
              onClick={() => pick(w)}
              className={cx(
                "rounded-control border px-2 text-helper font-bold",
                size === "sm" ? "h-10" : "h-14",
                width === w ? "border-accent bg-accent text-ink" : "border-border bg-surface text-text-dim",
              )}
            >
              {w}mm
            </button>
          ))}
        </div>
      ) : null}
      <ThermalPrinter job={job} width={width} onDone={() => setJob(null)} />
    </div>
  );
}


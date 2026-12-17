"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import { formatDateTimeLong } from "@/lib/format";
import { naira } from "@/lib/games";
import type { ApiCashSale, ApiGamePass } from "@/types/games";

/** Thermal roll widths, in mm. 58 is the common handheld; 80 the desk printer. */
export type SlipWidth = 58 | 80;

/** One cut slip: a heading, an optional QR, its reference and a few lines. */
export interface ThermalSlip {
  key: string;
  /** Small line on top, usually the event. */
  title: string;
  /** The big line: the game, or the ticket tier. */
  heading: string;
  /** Token to encode, or null for a slip without a QR. */
  qr: string | null;
  reference: string;
  lines: string[];
  /** Small print at the bottom. */
  footer?: string[];
}

export interface ThermalJob {
  slips: ThermalSlip[];
  /** Changes per request, so printing the same slips again prints again. */
  nonce: number;
}

/** A cash sale to print, as the booth hands it over. */
export interface PrintJob {
  sale: ApiCashSale;
  nonce: number;
}

/** Shared by the booth and every print button, so a device remembers its roll. */
const WIDTH_KEY = "cp-games-slip-width";

export function readSlipWidth(): SlipWidth {
  try {
    return Number(localStorage.getItem(WIDTH_KEY)) === 80 ? 80 : 58;
  } catch {
    return 58;
  }
}

export function saveSlipWidth(w: SlipWidth) {
  try {
    localStorage.setItem(WIDTH_KEY, String(w));
  } catch {
    // Remembered for this page only.
  }
}

/** One slip per game pass. */
export function passSlips(
  eventName: string,
  passes: ApiGamePass[],
  opts: { orderReference: string; paidAt: string | null; channel: "CASH" | "ONLINE" },
): ThermalSlip[] {
  return passes.map((p, i) => ({
    key: p.reference,
    title: eventName,
    heading: p.gameName,
    qr: p.token,
    reference: p.reference,
    lines: [
      `ONE PLAY · ${naira(p.price)}${opts.channel === "CASH" ? " · CASH" : ""}`,
      "Valid once. Show at this game.",
    ],
    footer: [
      `${opts.orderReference} · ${i + 1}/${passes.length}`,
      opts.paidAt ? formatDateTimeLong(opts.paidAt) : "",
    ],
  }));
}

/**
 * Prints slips on a thermal roll, then reports back. The QR images are
 * drawn and decoded BEFORE the print dialog opens; printing straight after
 * render can catch them blank.
 *
 * Renders nothing on screen: the sheet is portalled into <body> and shown
 * by the print stylesheet only (`.cp-print-area` in globals.css). Printing
 * goes through the system dialog, so a Bluetooth printer works wherever
 * the phone can print to it (on Android, through a print service app).
 */
export function ThermalPrinter({
  job,
  width,
  onDone,
}: {
  job: ThermalJob | null;
  width: SlipWidth;
  onDone: () => void;
}) {
  const [qrs, setQrs] = useState<{ nonce: number; urls: (string | null)[] } | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  // 1. Draw every QR.
  useEffect(() => {
    if (!job) return;
    let alive = true;
    Promise.all(
      job.slips.map((s) =>
        s.qr
          ? QRCode.toDataURL(s.qr, { width: 320, margin: 1, errorCorrectionLevel: "M" }).catch(() => null)
          : Promise.resolve(null),
      ),
    ).then((urls) => alive && setQrs({ nonce: job.nonce, urls }));
    return () => {
      alive = false;
    };
  }, [job]);

  // 2. Once they're in the DOM and decoded, print.
  useEffect(() => {
    if (!job || qrs?.nonce !== job.nonce) return;
    let alive = true;
    const imgs = [...(areaRef.current?.querySelectorAll("img") ?? [])];
    Promise.all(imgs.map((i) => i.decode().catch(() => undefined))).then(() => {
      if (!alive) return;
      window.print();
      onDoneRef.current();
    });
    return () => {
      alive = false;
    };
  }, [job, qrs]);

  if (!job || typeof document === "undefined") return null;
  const urls = qrs?.nonce === job.nonce ? qrs.urls : [];
  const mm = (n: number) => `${n}mm`;
  const narrow = width === 58;
  const qrSize = narrow ? 40 : 52;

  return createPortal(
    <div
      ref={areaRef}
      className="cp-print-area"
      style={{ width: mm(width), fontFamily: "ui-monospace, Menlo, monospace" }}
    >
      {job.slips.map((slip, i) => (
        <section
          key={slip.key}
          className="cp-slip"
          style={{ padding: `${mm(3)} ${mm(3)} ${mm(6)}`, textAlign: "center", fontSize: narrow ? 11 : 13 }}
        >
          <p style={{ fontWeight: 700, margin: 0 }}>{slip.title}</p>
          <p style={{ fontSize: narrow ? 16 : 20, fontWeight: 800, margin: `${mm(2)} 0` }}>{slip.heading}</p>
          {urls[i] ? (
            // eslint-disable-next-line @next/next/no-img-element -- a data URL for print; next/image adds nothing
            <img src={urls[i]} alt="" style={{ width: mm(qrSize), height: mm(qrSize), margin: "0 auto", display: "block" }} />
          ) : null}
          <p style={{ fontSize: narrow ? 14 : 16, fontWeight: 700, margin: `${mm(1.5)} 0 0`, letterSpacing: 1 }}>
            {slip.reference}
          </p>
          {slip.lines.map((l, j) => (
            <p key={j} style={{ margin: `${mm(1)} 0 0` }}>
              {l}
            </p>
          ))}
          {slip.footer?.some(Boolean) ? (
            <p style={{ margin: `${mm(2)} 0 0`, fontSize: narrow ? 9 : 10 }}>
              {slip.footer
                .filter(Boolean)
                .flatMap((f, j) => (j ? [<br key={`b${j}`} />, f] : [f]))}
            </p>
          ) : null}
        </section>
      ))}
    </div>,
    document.body,
  );
}

/** The booth's cash slips: one per play. */
export function SlipPrinter({
  job,
  width,
  onDone,
}: {
  job: PrintJob | null;
  width: SlipWidth;
  onDone: () => void;
}) {
  // Same object while the sale is the same, so it prints once per request.
  const current = useMemo<ThermalJob | null>(
    () =>
      job
        ? {
            nonce: job.nonce,
            slips: passSlips(job.sale.eventName, job.sale.slips, {
              orderReference: job.sale.reference,
              paidAt: job.sale.paidAt,
              channel: "CASH",
            }),
          }
        : null,
    [job],
  );
  return <ThermalPrinter job={current} width={width} onDone={onDone} />;
}

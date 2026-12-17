"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import { formatDateTimeLong } from "@/lib/format";
import { naira } from "@/lib/games";
import type { ApiCashSale } from "@/types/games";

/** Thermal roll widths, in mm. 58 is the common handheld; 80 the desk printer. */
export type SlipWidth = 58 | 80;

export interface PrintJob {
  sale: ApiCashSale;
  /** Changes per request, so reprinting the same sale prints again. */
  nonce: number;
}

/**
 * Prints one slip per play for a cash sale, then reports back. The QR
 * images are drawn and decoded BEFORE the print dialog opens; printing
 * straight after render can catch them blank.
 *
 * Renders nothing on screen: the sheet is portalled into <body> and shown
 * by the print stylesheet only (`.cp-print-area` in globals.css).
 */
export function SlipPrinter({
  job,
  width,
  onDone,
}: {
  job: PrintJob | null;
  width: SlipWidth;
  onDone: () => void;
}) {
  const [qrs, setQrs] = useState<{ nonce: number; urls: string[] } | null>(null);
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
      job.sale.slips.map((s) =>
        QRCode.toDataURL(s.token, { width: 320, margin: 1, errorCorrectionLevel: "M" }),
      ),
    )
      .then((urls) => alive && setQrs({ nonce: job.nonce, urls }))
      .catch(() => alive && setQrs({ nonce: job.nonce, urls: [] }));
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
  const { sale } = job;
  const urls = qrs?.nonce === job.nonce ? qrs.urls : [];
  const mm = (n: number) => `${n}mm`;
  const qrSize = width === 58 ? 40 : 52;

  return createPortal(
    <div
      ref={areaRef}
      className="cp-print-area"
      style={{ width: mm(width), fontFamily: "ui-monospace, Menlo, monospace" }}
    >
      {sale.slips.map((slip, i) => (
        <section
          key={slip.reference}
          className="cp-slip"
          style={{ padding: `${mm(3)} ${mm(3)} ${mm(6)}`, textAlign: "center", fontSize: width === 58 ? 11 : 13 }}
        >
          <p style={{ fontWeight: 700, margin: 0 }}>{sale.eventName}</p>
          <p style={{ fontSize: width === 58 ? 16 : 20, fontWeight: 800, margin: `${mm(2)} 0` }}>{slip.gameName}</p>
          {urls[i] ? (
            // eslint-disable-next-line @next/next/no-img-element -- a data URL for print; next/image adds nothing
            <img src={urls[i]} alt="" style={{ width: mm(qrSize), height: mm(qrSize), margin: "0 auto", display: "block" }} />
          ) : null}
          <p style={{ fontSize: width === 58 ? 14 : 16, fontWeight: 700, margin: `${mm(1.5)} 0 0`, letterSpacing: 1 }}>
            {slip.reference}
          </p>
          <p style={{ margin: `${mm(1)} 0 0` }}>ONE PLAY · {naira(slip.price)} · CASH</p>
          <p style={{ margin: `${mm(1)} 0 0` }}>Valid once. Show at this game.</p>
          <p style={{ margin: `${mm(2)} 0 0`, fontSize: width === 58 ? 9 : 10 }}>
            {sale.reference} · {i + 1}/{sale.slips.length}
            <br />
            {sale.paidAt ? formatDateTimeLong(sale.paidAt) : ""}
          </p>
        </section>
      ))}
    </div>,
    document.body,
  );
}

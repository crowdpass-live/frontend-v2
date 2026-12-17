"use client";

import { useState } from "react";
import QRCode from "qrcode";
import { TicketQr } from "@/components/TicketQr";
import { Button, Spinner } from "@/components/ui";

/**
 * The public site, not `window.location.origin`: this QR goes on printed
 * flyers, so it must never point at localhost or a staging host.
 */
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.crowdpazz.com").replace(/\/$/, "");

export function eventPublicUrl(slug: string): string {
  return `${SITE_URL}/events/${encodeURIComponent(slug)}`;
}

/** QR colours: plain black on white prints and scans everywhere. */
const DARK = "#000000FF";
const LIGHT = "#FFFFFFFF";

function save(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser a moment to start the download before revoking.
  window.setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** Wrap `text` to lines no wider than `max` px at the context's font. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > max && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
}

/**
 * A share-ready PNG: the QR, the event name under it and the link, on
 * white, at 1200 px wide — sharp enough for a flyer and small enough for
 * WhatsApp.
 */
async function renderPng(url: string, eventName: string): Promise<Blob> {
  const W = 1200;
  const QR = 1000;
  const pad = (W - QR) / 2;
  const qr = document.createElement("canvas");
  await QRCode.toCanvas(qr, url, {
    width: QR,
    margin: 2,
    errorCorrectionLevel: "Q",
    color: { dark: DARK, light: LIGHT },
  });

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  const font = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  ctx.font = `700 60px ${font}`;
  const titleLines = wrap(ctx, eventName, W - pad * 2);
  canvas.width = W;
  canvas.height = pad + QR + 40 + titleLines.length * 72 + 20 + 44 + pad;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(qr, pad, pad, QR, QR);

  ctx.fillStyle = "#000000";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  let y = pad + QR + 40;
  ctx.font = `700 60px ${font}`;
  for (const l of titleLines) {
    ctx.fillText(l, W / 2, y);
    y += 72;
  }
  y += 20;
  ctx.font = `400 36px ${font}`;
  ctx.fillStyle = "#444444";
  ctx.fillText(url.replace(/^https?:\/\//, ""), W / 2, y, W - pad * 2);

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png"),
  );
}

/**
 * The event's link as a QR code, to download and share or print on
 * flyers: a PNG with the event name for phones and WhatsApp, and an SVG
 * that stays sharp at any print size.
 */
export function EventQrCode({ slug, eventName }: { slug: string; eventName: string }) {
  const url = eventPublicUrl(slug);
  const [busy, setBusy] = useState<"png" | "svg" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function download(kind: "png" | "svg") {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "png") {
        save(await renderPng(url, eventName), `${slug}-qr.png`);
      } else {
        const svg = await QRCode.toString(url, {
          type: "svg",
          margin: 2,
          errorCorrectionLevel: "Q",
          color: { dark: DARK, light: LIGHT },
        });
        save(new Blob([svg], { type: "image/svg+xml" }), `${slug}-qr.svg`);
      }
    } catch {
      setError("Couldn't create the QR file. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      {/* White behind the code: scanners need the light quiet zone. */}
      <div className="shrink-0 rounded-control bg-white p-2">
        <TicketQr token={url} size={140} alt={`QR code for ${eventName}`} failedNote="Couldn't draw the QR code." />
      </div>
      <div className="flex w-full min-w-0 flex-col gap-2">
        <p className="text-label text-text-dim">
          Scanning it opens your event page. Share it, or put it on flyers and posters.
        </p>
        <p className="truncate font-mono text-helper text-text-faint">{url}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="w-full sm:w-auto"
            disabled={busy !== null}
            onClick={() => void download("png")}
          >
            {busy === "png" ? <Spinner /> : null}
            Download QR (PNG)
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="w-full sm:w-auto"
            disabled={busy !== null}
            onClick={() => void download("svg")}
          >
            {busy === "svg" ? <Spinner /> : null}
            SVG for print
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-helper text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

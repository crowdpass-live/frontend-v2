import { verifyAsync } from "@noble/ed25519";

/**
 * Offline check of a game pass QR (`G1.<ids>.<sig>`), mirroring the API's
 * `GamePassSignerService.verify`.
 *
 * `<ids>` is base64url of playId (16 bytes) ‖ gameId (16 bytes); `<sig>` is
 * the Ed25519 signature over the ASCII text `G1.<ids>`. The scanner holds
 * only the public key, so a lost phone cannot print a pass.
 *
 * `@noble/ed25519` rather than WebCrypto's Ed25519, which the cheaper
 * Android phones at a gate may not have yet; noble needs only SHA-512,
 * which every browser's WebCrypto has.
 */

const PREFIX = "G1";

export interface PassClaims {
  playId: string;
  gameId: string;
}

function fromB64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function fromB64(s: string): Uint8Array | null {
  return fromB64url(s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
}

function uuidFrom(bytes: Uint8Array): string {
  const h = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** Looks like a game pass at all — before the (slower) signature check. */
export function isGamePassToken(text: string): boolean {
  return text.trim().startsWith(`${PREFIX}.`);
}

/** The claims, or null for anything malformed, tampered or signed by another key. */
export async function verifyPass(token: string, publicKey: Uint8Array): Promise<PassClaims | null> {
  const parts = token.trim().split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX) return null;
  const ids = fromB64url(parts[1]);
  const sig = fromB64url(parts[2]);
  if (!ids || !sig || ids.length !== 32 || sig.length !== 64 || publicKey.length !== 32) return null;
  try {
    const ok = await verifyAsync(sig, new TextEncoder().encode(`${PREFIX}.${parts[1]}`), publicKey);
    if (!ok) return null;
  } catch {
    return null;
  }
  return { playId: uuidFrom(ids.subarray(0, 16)), gameId: uuidFrom(ids.subarray(16, 32)) };
}

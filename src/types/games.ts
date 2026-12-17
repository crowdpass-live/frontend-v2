/**
 * Funfair games (backend `src/games`). Money arrives as a number of naira;
 * ids as UUID strings. Shapes mirror the services' return values.
 */

export type GameStaffRole = "CASHIER" | "ATTENDANT" | "SUPERVISOR";
export type GameStaffStatus = "ACTIVE" | "REVOKED";
export type GameOrderStatus = "PENDING" | "PAID" | "VOIDED";
export type GamePlayStatus = "VALID" | "USED" | "VOID";
export type GameScanResult = "ACCEPTED" | "DUPLICATE" | "VOID" | "WRONG_GAME" | "INVALID";
export type CashShiftStatus = "OPEN" | "CLOSED";
export type RemittanceStatus = "PENDING_CONFIRMATION" | "CONFIRMED" | "REJECTED";
export type RemittanceMethod = "HANDOVER" | "BANK_DEPOSIT";

/** `GET /games/events/:eventId` — public, active games only. */
export interface ApiPublicGames {
  eventId: string;
  currency: string;
  games: { id: string; name: string; description: string | null; price: number }[];
}

/** One game as the organizer sees it. */
export interface ApiGame {
  id: string;
  name: string;
  description: string | null;
  price: number;
  vendorName: string;
  vendorPhone: string | null;
  /** Vendor's share of the game's gross, basis points (1000 = 10%). */
  vendorShareBps: number;
  active: boolean;
  sortOrder: number;
}

export interface ApiGameStaff {
  id: string;
  role: GameStaffRole;
  status: GameStaffStatus;
  game: { id: string; name: string } | null;
  user: { id: string; email?: string; firstName?: string | null; lastName?: string | null };
  createdAt: string;
}

/** `GET /games/me/assignments`. */
export interface ApiGameAssignment {
  id: string;
  role: GameStaffRole;
  event: { id: string; name: string; slug: string; startTime: string; endTime: string | null };
  game: { id: string; name: string } | null;
}

/** One play's pass: the token is what goes in the QR. */
export interface ApiGamePass {
  reference: string;
  gameId: string;
  gameName: string;
  price: number;
  status: GamePlayStatus;
  token: string;
}

/** `GET /games/orders/:reference`. */
export interface ApiGameOrder {
  reference: string;
  status: GameOrderStatus;
  channel: "ONLINE" | "CASH";
  event: { name: string; slug: string };
  amount: number;
  currency: string;
  paidAt: string | null;
  passes: ApiGamePass[];
}

export interface ApiGameCheckout {
  reference: string;
  checkoutUrl: string;
  amount: number;
  currency: string;
  plays: number;
}

/** A cash sale, or its reprint. */
export interface ApiCashSale {
  reference: string;
  status: GameOrderStatus;
  eventName: string;
  amount: number;
  currency: string;
  paidAt: string | null;
  slips: ApiGamePass[];
}

/** What a cashier sees while their shift is open: no money totals. */
export interface ApiShiftBlind {
  id: string;
  eventId: string;
  status: CashShiftStatus;
  openedAt: string;
  openingFloat: number;
  salesCount: number;
}

export interface ApiRemittance {
  id: string;
  shiftId: string;
  amount: number;
  method: RemittanceMethod;
  reference: string | null;
  note: string | null;
  recordedById: string;
  status: RemittanceStatus;
  confirmedById: string | null;
  confirmedAt: string | null;
  confirmNote: string | null;
  createdAt: string;
}

/** Full shift figures: supervisors, and the cashier once they've counted. */
export interface ApiShiftSummary extends ApiShiftBlind {
  cashierId: string;
  closedAt: string | null;
  voidedCount: number;
  salesTotal: number;
  expectedCash: number;
  countedCash: number | null;
  variance: number | null;
  closeNote: string | null;
  remittedConfirmed: number;
  remittedPending: number;
  outstanding: number | null;
  remittances: ApiRemittance[];
}

export function isSummary(s: ApiShiftBlind | ApiShiftSummary): s is ApiShiftSummary {
  return "expectedCash" in s;
}

/** `GET /games/attendant/manifest`. */
export interface ApiManifest {
  generatedAt: string;
  full: boolean;
  event: { id: string; name: string; endTime: string | null };
  game: { id: string; name: string; active: boolean };
  publicKey: { algorithm: "Ed25519"; raw: string; pem: string };
  usedPlayIds: string[];
  voidPlayIds: string[];
}

export interface ApiScanOutcome {
  clientScanId: string;
  result: GameScanResult;
  play: { reference: string; gameName: string } | null;
  usedAt: string | null;
}

export interface ApiSyncResult {
  received: number;
  accepted: number;
  duplicates: number;
  results: ApiScanOutcome[];
}

export interface ApiGamesReport {
  eventId: string;
  currency: string;
  range: { from: string | null; to: string | null };
  games: {
    gameId: string;
    gameName: string;
    vendorName: string;
    vendorPhone: string | null;
    online: { plays: number; revenue: number };
    cash: { plays: number; revenue: number };
    playsSold: number;
    playsUsed: number;
    revenue: number;
    vendorShare: number;
    organizerShare: number;
  }[];
  vendors: {
    vendorName: string;
    vendorPhone: string | null;
    games: string[];
    revenue: number;
    vendorShare: number;
  }[];
  totals: {
    playsSold: number;
    playsUsed: number;
    revenue: number;
    onlineRevenue: number;
    cashRevenue: number;
    vendorShare: number;
    organizerShare: number;
  };
}

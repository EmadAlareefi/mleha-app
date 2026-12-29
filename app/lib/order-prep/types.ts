import type { StopReason } from './stop-reason';
/**
 * Shared shapes for order prep v2. Everything the packer's phone needs for an
 * order is built on the server in one pass (payload.ts) and stored with the
 * claim, so showing an order never needs another request.
 */

export type PrepItemOption = { name: string; value: string };

export type PrepItem = {
  /** Position in the Salla order's items. */
  index: number;
  /** Stable key for React and for item checks. */
  key: string;
  name: string;
  sku: string | null;
  quantity: number;
  imageUrl: string | null;
  size: string | null;
  color: string | null;
  options: PrepItemOption[];
  location: string | null;
  locationNote: string | null;
  productId: string | null;
  /** Salla option value ids of the variant (absent on claims made before they were kept). */
  valueIds?: string[];
};

export type PrepOrder = {
  shelfNumber?: string;
  /** Set when the order was held for missing pieces and came back (app/lib/shortages). */
  shortageNote?: string;
  orderId: string;
  orderNumber: string;
  /** ISO instant the order was placed (UTC). */
  placedAt: string | null;
  isInternational: boolean;
  country: string | null;
  city: string | null;
  shippingCompany: string | null;
  tags: string[];
  gift: { flagged: boolean; message: string | null } | null;
  highPriority: boolean;
  isPromo: boolean;
  items: PrepItem[];
  totalUnits: number;
};

export type PrepSlotStatus = 'assigned' | 'preparing';

export type PrepAssignmentView = {
  assignmentId: string;
  status: PrepSlotStatus;
  assignedAt: string;
  startedAt: string | null;
  leaseExpiresAt: string | null;
  /** Set when a live Salla check found the order is no longer packable. */
  verifyIssue: string | null;
  /** Staff stopped this order before (X4): why, by whom, when. */
  lastStop: StopReason | null;
  order: PrepOrder;
};

export type QueueStats = {
  waiting: number;
  oldestPlacedAt: string | null;
  buckets: { lt24h: number; d1to2: number; d2to4: number; gt4d: number };
  generatedAt: string;
};

export type PrepState = {
  /** The order on screen. */
  current: PrepAssignmentView | null;
  /** The next order, already claimed and loaded. */
  next: PrepAssignmentView | null;
  stats: QueueStats;
  myCompletedToday: number;
};

export type ItemCheck = {
  index: number;
  sku: string | null;
  /** Units confirmed (scanned or tapped). */
  checked: number;
  method: 'scan' | 'manual';
};

export type ProblemReason = 'not_found' | 'damaged' | 'coming_soon' | 'other';

export type ProblemItem = {
  index: number;
  sku: string | null;
  name: string | null;
  reason: ProblemReason;
  /** Units affected; the whole line when absent. */
  quantity?: number;
};

export type ActionError = {
  code: 'conflict' | 'not_found' | 'promo_limit' | 'invalid' | 'forbidden' | 'server';
  message: string;
};

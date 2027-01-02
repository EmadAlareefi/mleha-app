import { sallaMakeRequest } from './salla-oauth';
import { log } from './logger';
import { normalizeKSA, normalizeE164Phone } from './phone';
import {
  findOrderMatchingReference,
  normalizeOrderReference,
  orderMatchesReference,
} from './salla-order-reference';

// Salla API Types
export interface SallaOrder {
  id: number;
  reference_id: string;
  order_number?: string | number;
  status: {
    name: string;
    slug: string;
  };
  amounts: {
    total: {
      amount: number;
      currency: string;
    };
    shipping_cost?: {
      amount: number;
      currency: string;
      taxable?: boolean;
    };
    shipping_tax?: {
      amount?: number;
      currency?: string;
    };
    options_total?: {
      amount: number;
      currency: string;
    };
  };
  date: {
    created: string;
    updated: string;
  };
  customer: {
    id: number;
    first_name: string;
    last_name: string;
    name?: string;
    mobile: string;
    phone?: string;
    mobile_code?: string | number;
    mobileCode?: string | number;
    phone_code?: string | number;
    phoneCode?: string | number;
    dial_code?: string | number;
    dialCode?: string | number;
    country_code?: string | number;
    countryCode?: string | number;
    email: string;
    city?: string;
    full_name?: string;
    location?: string | null;
  };
  items: SallaOrderItem[];
  options?: SallaOrderItem[];
  shipping?: {
    pickup_address?: any;
    company?: string;
    tracking_number?: string;
    shipment?: any;
  };
  shipments?: any[];
  urls?: {
    customer?: string;
    rating?: string;
    checkout?: string;
    digital_content?: string;
  };
  rating_link?: string;
}

export interface SallaOrderItem {
  id: number;
  name: string;
  sku?: string;
  quantity: number;
  currency: string;
  weight?: number;
  weight_label?: string;
  amounts: {
    price_without_tax: {
      amount: number;
      currency: string;
    };
    total_discount: {
      amount: number;
      currency: string;
    };
    tax: {
      percent: string;
      amount: {
        amount: number;
        currency: string;
      };
    };
    total: {
      amount: number;
      currency: string;
    };
  };
  notes?: string;
  options?: any[];
  images?: any[];
  codes?: any[];
  files?: any[];
  reservations?: any[];
  // Legacy fields for backward compatibility
  product?: {
    id: number;
    name: string;
    sku?: string;
    price: number;
    thumbnail?: string;
  };
  variant?: {
    id: number;
    name: string;
  };
}

export interface SallaOrdersResponse {
  status: number;
  success: boolean;
  data: SallaOrder[];
  pagination?: {
    count: number;
    total: number;
    per_page: number;
    current_page: number;
    total_pages: number;
  };
}

export interface SallaSingleOrderResponse {
  status: number;
  success: boolean;
  data: SallaOrder;
}

export interface SallaOrderUpdateResponse {
  status: number;
  success: boolean;
  message?: string;
  data?: SallaOrder;
}

export interface SallaShipToUpdate {
  country: number;
  city: number;
  district: number;
  block: string;
  street_number: string;
  address_line: string;
  postal_code: string;
  short_address?: string;
  building_number?: string;
  additional_number?: string;
  address?: string;
  geo_coordinates?: {
    lat: number;
    lng: number;
  };
}

export interface SallaOrderUpdatePayload {
  customer?: Record<string, unknown>;
  receiver?: Record<string, unknown>;
  delivery_method?: string;
  branch_id?: number;
  courier_id?: number;
  ship_to?: SallaShipToUpdate;
  payment?: Record<string, unknown>;
  coupon_code?: string;
  employees?: number[];
}

/**
 * Fetches order items with full details including prices
 */
export async function getSallaOrderItems(
  merchantId: string,
  orderId: string
): Promise<SallaOrderItem[] | null> {
  try {
    const allItems: SallaOrderItem[] = [];
    const seenItemIds = new Set<string>();
    const perPage = 60;
    const maxPages = 100;
    let page = 1;
    let totalPages = 1;

    do {
      const response = await sallaMakeRequest<{
        status: number;
        success: boolean;
        data: SallaOrderItem[];
        pagination?: {
          total?: number;
          per_page?: number;
          perPage?: number;
          current_page?: number;
          currentPage?: number;
          total_pages?: number;
          totalPages?: number;
        };
      }>(
        merchantId,
        `/orders/items?order_id=${encodeURIComponent(orderId)}&per_page=${perPage}&page=${page}`
      );

      if (!response || !response.success || !Array.isArray(response.data)) {
        log.error('Failed to fetch Salla order items', { merchantId, orderId, page, response });
        return null;
      }

      for (const item of response.data) {
        const itemId = item?.id != null ? String(item.id) : '';
        if (itemId && seenItemIds.has(itemId)) continue;
        if (itemId) seenItemIds.add(itemId);
        allItems.push(item);
      }

      const pagination = response.pagination;
      const reportedTotalPages = pagination?.total_pages ?? pagination?.totalPages;
      const reportedPerPage = pagination?.per_page ?? pagination?.perPage;
      if (typeof reportedTotalPages === 'number') {
        totalPages = Math.max(1, reportedTotalPages);
      } else if (
        typeof pagination?.total === 'number' &&
        typeof reportedPerPage === 'number' &&
        reportedPerPage > 0
      ) {
        totalPages = Math.max(1, Math.ceil(pagination.total / reportedPerPage));
      } else {
        totalPages = response.data.length >= perPage ? page + 1 : page;
      }

      page += 1;
    } while (page <= totalPages && page <= maxPages);

    if (totalPages > maxPages) {
      log.error('Salla order items exceeded pagination safety limit', {
        merchantId,
        orderId,
        totalPages,
        maxPages,
      });
      return null;
    }

    log.info('Fetched order items', {
      merchantId,
      orderId,
      itemCount: allItems.length,
      pagesFetched: totalPages,
      firstItemKeys: allItems[0] ? Object.keys(allItems[0]) : []
    });

    return allItems;
  } catch (error) {
    log.error('Error fetching Salla order items', { merchantId, orderId, error });
    return null;
  }
}

/**
 * Fetches a specific order by ID from Salla
 */
export async function getSallaOrder(
  merchantId: string,
  orderId: string
): Promise<SallaOrder | null> {
  try {
    const response = await sallaMakeRequest<SallaSingleOrderResponse>(
      merchantId,
      `/orders/${orderId}`
    );

    if (!response || !response.success) {
      log.error('Failed to fetch Salla order', { merchantId, orderId, response });
      return null;
    }

    // Fetch full item details. The dedicated /orders/items endpoint returns
    // richer data (images, options, per-item amounts), but it occasionally
    // returns an empty list for an order that does carry items. In that case
    // keep the items already embedded in the order-details response instead of
    // clobbering them with an empty array — otherwise downstream pages (e.g. the
    // returns form) render "لا توجد منتجات في هذا الطلب" for a valid order.
    const items = await getSallaOrderItems(merchantId, orderId);
    if (items && items.length > 0) {
      response.data.items = items;
    } else if (!Array.isArray(response.data.items)) {
      response.data.items = [];
    }

    return response.data;
  } catch (error) {
    log.error('Error fetching Salla order', { merchantId, orderId, error });
    return null;
  }
}

export interface SallaShipmentRecord {
  ship_from?: { short_address?: string | null } | null;
  ship_to?: { short_address?: string | null; country?: string | null; country_code?: string | null } | null;
  id?: number | string;
  order_id?: number | string;
  type?: string; // "shipment" (outbound) | "return"
  status?: string;
  courier_name?: string;
  shipping_number?: string;
  tracking_number?: string;
  tracking_link?: string;
  label?: { url?: string } | string;
}

export type SallaOrderShipmentsResult =
  | { ok: true; shipments: SallaShipmentRecord[] }
  | { ok: false; error: string };

/**
 * Fetches the shipments associated with an order from Salla.
 *
 * Salla issues the return waybill (بوليصة الرجيع) asynchronously after a
 * `create_return_policy` action, so the tracking number is not present in the
 * action response. Once issued, the return appears here as a `type: "return"`
 * shipment.
 *
 * Uses the order-scoped route rather than `/shipments?order_id=`: the latter
 * needs the `shippings.read` scope, which this app's token does not carry, so it
 * answered 401 on every call and the caller silently saw "no shipments".
 */
export async function fetchSallaOrderShipments(
  merchantId: string,
  orderId: string
): Promise<SallaOrderShipmentsResult> {
  try {
    const response = await sallaMakeRequest<{
      status: number;
      success: boolean;
      data: SallaShipmentRecord[];
    }>(
      merchantId,
      `/orders/${encodeURIComponent(orderId)}/shipments`
    );

    if (!response || !response.success || !Array.isArray(response.data)) {
      log.warn('Failed to fetch Salla order shipments', { merchantId, orderId });
      return { ok: false, error: 'salla_request_failed' };
    }

    return { ok: true, shipments: response.data };
  } catch (error) {
    log.error('Error fetching Salla order shipments', { merchantId, orderId, error });
    return { ok: false, error: error instanceof Error ? error.message : 'unknown_error' };
  }
}

/** Convenience wrapper for callers that treat a failure as "nothing to do". */
export async function getSallaOrderShipments(
  merchantId: string,
  orderId: string
): Promise<SallaShipmentRecord[]> {
  const result = await fetchSallaOrderShipments(merchantId, orderId);
  return result.ok ? result.shipments : [];
}

export interface SallaOrderHistoryEntry {
  status?: {
    id?: number | string;
    name?: string;
    slug?: string;
  } | string;
  status_name?: string;
  slug?: string;
  created_at?: { date?: string } | string;
  created?: { date?: string } | string;
}

const DELIVERED_STATUS_SLUG = 'delivered';
const DELIVERED_STATUS_NAME = 'تم التوصيل';

const parseSallaHistoryDate = (value: unknown): Date | null => {
  if (!value) return null;
  const raw = typeof value === 'string' ? value : (value as { date?: string }).date;
  if (!raw || typeof raw !== 'string') return null;
  const parsed = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T'));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const isDeliveredHistoryEntry = (entry: SallaOrderHistoryEntry): boolean => {
  const slug =
    typeof entry.status === 'object' ? entry.status?.slug : entry.slug;
  const name =
    typeof entry.status === 'object'
      ? entry.status?.name
      : typeof entry.status === 'string'
        ? entry.status
        : entry.status_name;

  if (typeof slug === 'string' && slug.toLowerCase() === DELIVERED_STATUS_SLUG) {
    return true;
  }
  return typeof name === 'string' && name.includes(DELIVERED_STATUS_NAME);
};

/**
 * Pure helper: given a Salla order history `data` array, returns the earliest timestamp
 * at which the order converted to "تم التوصيل" (delivered), or null when there is none.
 * Exported for unit testing without hitting the network.
 */
export function extractDeliveredDateFromHistory(
  history: SallaOrderHistoryEntry[] | null | undefined
): Date | null {
  if (!Array.isArray(history)) {
    return null;
  }

  const deliveredDates = history
    .filter(isDeliveredHistoryEntry)
    .map((entry) => parseSallaHistoryDate(entry.created_at ?? entry.created))
    .filter((date): date is Date => Boolean(date))
    .sort((a, b) => a.getTime() - b.getTime());

  return deliveredDates[0] ?? null;
}

/**
 * Fetches the order status history from Salla and returns the earliest timestamp
 * at which the order converted to "تم التوصيل" (delivered).
 *
 * Used to determine the delivery date for AJ-EX / Redbox shipments, whose courier
 * scan data rarely carries a reliable delivered timestamp. Returns null if there is
 * no delivered history entry or the request fails (never throws).
 */
export async function getSallaOrderDeliveredDate(
  merchantId: string,
  orderId: string
): Promise<Date | null> {
  if (!merchantId || !orderId) {
    return null;
  }

  try {
    const response = await sallaMakeRequest<{
      status: number;
      success: boolean;
      data: SallaOrderHistoryEntry[];
    }>(merchantId, `/orders/${orderId}/histories`);

    if (!response || !response.success || !Array.isArray(response.data)) {
      log.warn('Failed to fetch Salla order histories', { merchantId, orderId });
      return null;
    }

    return extractDeliveredDateFromHistory(response.data);
  } catch (error) {
    log.error('Error fetching Salla order delivered date', { merchantId, orderId, error });
    return null;
  }
}

/**
 * Fetches a specific order by reference ID (order number) from Salla.
 *
 * Salla's `?reference_id=` filter is typed as an integer and is silently
 * dropped when it cannot parse the value, in which case the endpoint answers
 * with the store's whole order list, newest first. Trusting `data[0]` therefore
 * returned the store's latest order for any unparseable input. Every candidate
 * is now re-checked locally against the requested reference, so a dropped or
 * changed upstream filter yields a miss rather than an unrelated customer's
 * order. Returns null unless the order genuinely carries `referenceId`.
 */
export async function getSallaOrderByReference(
  merchantId: string,
  referenceId: string
): Promise<SallaOrder | null> {
  const wanted = normalizeOrderReference(referenceId);
  if (!wanted) {
    // Not a possible reference number — refuse before spending an upstream call.
    log.warn('Rejected malformed order reference', { merchantId });
    return null;
  }

  try {
    // First, search by reference_id to get the order ID
    const searchResponse = await sallaMakeRequest<SallaOrdersResponse>(
      merchantId,
      `/orders?reference_id=${encodeURIComponent(wanted)}`
    );

    if (!searchResponse || !searchResponse.success || !searchResponse.data || searchResponse.data.length === 0) {
      log.warn('Order not found by reference', { merchantId, referenceId: wanted });
      return null;
    }

    const match = findOrderMatchingReference(searchResponse.data, wanted);

    if (!match) {
      // Salla answered, but with orders that are not the one asked for — the
      // signature of an ignored filter. Treat it as not found.
      log.warn('Salla returned no order matching the requested reference', {
        merchantId,
        referenceId: wanted,
        returnedCount: searchResponse.data.length,
      });
      return null;
    }

    const orderId = match.id;

    // Now fetch the complete order details by ID (includes full item info with prices)
    const fullOrder = await getSallaOrder(merchantId, orderId.toString());

    if (!fullOrder) {
      log.error('Failed to fetch full order details', { merchantId, orderId });
      // The search hit is already verified, so falling back to it is safe.
      return match;
    }

    if (!orderMatchesReference(fullOrder, wanted)) {
      log.error('Full order details did not match the requested reference', {
        merchantId,
        orderId,
        referenceId: wanted,
      });
      return null;
    }

    return fullOrder;
  } catch (error) {
    log.error('Error fetching Salla order by reference', { merchantId, referenceId: wanted, error });
    return null;
  }
}

export async function updateSallaOrder(
  merchantId: string,
  orderId: string | number,
  payload: SallaOrderUpdatePayload
): Promise<SallaOrderUpdateResponse | null> {
  if (!merchantId || !orderId) {
    log.warn('Cannot update Salla order - missing identifiers', { merchantId, orderId });
    return null;
  }

  return sallaMakeRequest<SallaOrderUpdateResponse>(
    merchantId,
    `/orders/${orderId}`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

/**
 * Fetches recent orders for a specific customer.
 *
 * Like the other `/orders?<filter>=` helpers here, the returned rows are
 * re-checked against the requested customer — Salla drops filters it cannot
 * parse and answers with the store's newest orders instead.
 */
export async function getCustomerOrders(
  merchantId: string,
  customerId: string,
  limit: number = 10
): Promise<SallaOrder[]> {
  const wanted = String(customerId || '').trim();
  if (!/^\d+$/.test(wanted)) {
    log.warn('Rejected malformed customer id', { merchantId });
    return [];
  }

  try {
    const response = await sallaMakeRequest<SallaOrdersResponse>(
      merchantId,
      `/orders?customer=${encodeURIComponent(wanted)}&per_page=${limit}&sort_by=created&sort=desc`
    );

    if (!response || !response.success) {
      log.error('Failed to fetch customer orders', { merchantId, customerId: wanted });
      return [];
    }

    return (response.data || []).filter(
      (order) => String(order?.customer?.id ?? '') === wanted
    );
  } catch (error) {
    log.error('Error fetching customer orders', { merchantId, customerId: wanted, error });
    return [];
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** True when `order` really belongs to the email or phone that was searched for. */
function orderMatchesContact(order: SallaOrder, contact: string): boolean {
  const customer = order?.customer;
  if (!customer) {
    return false;
  }

  if (EMAIL_PATTERN.test(contact)) {
    return (customer.email || '').trim().toLowerCase() === contact.trim().toLowerCase();
  }

  const wanted = normalizeE164Phone(contact);
  if (!wanted) {
    return false;
  }

  return [customer.mobile, customer.phone].some(
    (value) => value && normalizeE164Phone(value) === wanted
  );
}

/**
 * Fetches orders by customer email or phone.
 *
 * Salla's `?email=` / `?mobile=` filters share the failure mode documented on
 * `getSallaOrderByReference`: an unparseable value is dropped and the endpoint
 * answers with the store's newest orders instead. Every row is therefore
 * re-checked against the requested contact before being returned, so a dropped
 * filter yields an empty result rather than 20 unrelated customers' orders.
 */
export async function findOrdersByCustomerContact(
  merchantId: string,
  emailOrPhone: string
): Promise<SallaOrder[]> {
  const contact = (emailOrPhone || '').trim();
  const isEmail = EMAIL_PATTERN.test(contact);
  const isPhone = !isEmail && normalizeE164Phone(contact).length >= 8;

  if (!isEmail && !isPhone) {
    log.warn('Rejected malformed customer contact', { merchantId });
    return [];
  }

  const verify = (orders: SallaOrder[] | undefined) =>
    (orders || []).filter((order) => orderMatchesContact(order, contact));

  try {
    if (isEmail) {
      const response = await sallaMakeRequest<SallaOrdersResponse>(
        merchantId,
        `/orders?email=${encodeURIComponent(contact)}&per_page=20&sort_by=created&sort=desc`
      );
      return response && response.success ? verify(response.data) : [];
    }

    const response = await sallaMakeRequest<SallaOrdersResponse>(
      merchantId,
      `/orders?mobile=${encodeURIComponent(contact)}&per_page=20&sort_by=created&sort=desc`
    );
    return response && response.success ? verify(response.data) : [];
  } catch (error) {
    log.error('Error finding orders by contact', { merchantId, error });
    return [];
  }
}

/**
 * Fetches invoices for a single order. Salla exposes order filtering on the
 * invoice-list endpoint; `/orders/{orderId}/invoices` is not a valid v2 route.
 */
export async function getSallaOrderInvoices(
  merchantId: string,
  orderId: string | number
): Promise<any[]> {
  try {
    const response = await sallaMakeRequest<{ success: boolean; data: any[] }>(
      merchantId,
      `/orders/invoices?order_id=${encodeURIComponent(String(orderId))}&per_page=20`
    );

    if (response && response.success) {
      return response.data || [];
    }

    return [];
  } catch (error) {
    log.error('Error fetching order invoices', { merchantId, orderId, error });
    return [];
  }
}

/**
 * Invoice annotated with its source order context.
 */
export interface CustomerInvoice {
  orderId: number;
  orderNumber: string | number;
  invoice: any;
}

/**
 * Fetches all invoices for a customer identified by phone number.
 *
 * Salla has no "invoices by customer" endpoint, so this finds the customer's
 * orders by phone, then fetches the invoices for each order.
 */
export async function getInvoicesByCustomerPhone(
  merchantId: string,
  phone: string
): Promise<CustomerInvoice[]> {
  try {
    const normalized = normalizeKSA(phone);

    // Salla's `?mobile=` matching is format-sensitive. Try the normalized
    // E.164 value first, then fall back to the local `05xxxxxxxx` form.
    let orders = await findOrdersByCustomerContact(merchantId, normalized);

    if (orders.length === 0 && normalized.startsWith('+966')) {
      const localForm = '0' + normalized.slice(4);
      orders = await findOrdersByCustomerContact(merchantId, localForm);
    }

    if (orders.length === 0) {
      return [];
    }

    // Fetch invoices per order with bounded concurrency to avoid rate limits.
    const CONCURRENCY = 5;
    const results: CustomerInvoice[] = [];

    for (let i = 0; i < orders.length; i += CONCURRENCY) {
      const chunk = orders.slice(i, i + CONCURRENCY);
      const chunkInvoices = await Promise.all(
        chunk.map(async (order) => {
          const invoices = await getSallaOrderInvoices(merchantId, order.id);
          return invoices.map((invoice) => ({
            orderId: order.id,
            orderNumber: order.reference_id ?? order.order_number ?? order.id,
            invoice,
          }));
        })
      );
      for (const invoices of chunkInvoices) {
        results.push(...invoices);
      }
    }

    return results;
  } catch (error) {
    log.error('Error fetching invoices by customer phone', { merchantId, phone, error });
    return [];
  }
}

/**
 * Validates if an order can be returned/exchanged
 * Returns true if the order is in a returnable state
 */
export function isOrderReturnable(order: SallaOrder): boolean {
  const returnableStatuses = ['delivered', 'completed'];
  const orderStatus = order.status.slug.toLowerCase();

  return returnableStatuses.includes(orderStatus);
}

/**
 * Calculates the maximum returnable quantity for an order item
 */
export function getMaxReturnableQuantity(item: SallaOrderItem): number {
  // In a real implementation, you might want to check for already returned quantities
  return item.quantity;
}

/**
 * Fetches product details including category from Salla
 */
export async function getSallaProduct(
  merchantId: string,
  productId: string
): Promise<{
  id: number;
  name: string;
  sku?: string;
  category?: string;
  categories?: Array<{ id: number; name: string }>;
} | null> {
  try {
    const response = await sallaMakeRequest<{
      status: number;
      success: boolean;
      data: {
        id: number;
        name: string;
        sku?: string;
        categories?: Array<{ id: number; name: string }>;
      };
    }>(
      merchantId,
      `/products/${productId}`
    );

    if (!response || !response.success) {
      log.error('Failed to fetch Salla product', { merchantId, productId, response });
      return null;
    }

    const product = response.data;
    const category = product.categories && product.categories.length > 0
      ? product.categories[0].name
      : undefined;

    return {
      id: product.id,
      name: product.name,
      sku: product.sku,
      category,
      categories: product.categories,
    };
  } catch (error) {
    log.error('Error fetching Salla product', { merchantId, productId, error });
    return null;
  }
}

export type SallaProductLiveStats = {
  productId: number;
  found: boolean;
  remainingQuantity: number | null;
  soldQuantity: number | null;
};

/**
 * Fetch a single product's live stats from Salla: current stock (remaining) and, when the
 * payload exposes it, an all-time sold counter. For variable products the product-level
 * quantity is often null, so we fall back to summing variant stock.
 */
export async function getSallaProductLiveStats(
  merchantId: string,
  productId: string | number,
  options: { includeVariantFallback?: boolean; strict?: boolean } = {}
): Promise<SallaProductLiveStats> {
  const numericId = typeof productId === 'number' ? productId : safeNumber(productId) ?? 0;
  const includeVariantFallback = options.includeVariantFallback !== false;

  const response = await sallaMakeRequest<{ success?: boolean; data?: Record<string, any> }>(
    merchantId,
    `/products/${productId}`,
    options.strict ? { throwOnError: true } : undefined
  );

  const data = response?.data;
  if (!data) {
    if (options.strict) {
      throw new Error(`Salla product ${productId} returned no data`);
    }
    return { productId: numericId, found: false, remainingQuantity: null, soldQuantity: null };
  }

  const product = normalizeProduct(data);
  let remainingQuantity = product.availableQuantity ?? null;

  // Variable products usually carry no product-level quantity — sum the variants instead.
  if (remainingQuantity == null && includeVariantFallback) {
    try {
      const variations = await getSallaProductVariations(merchantId, productId);
      const known = variations.filter((variation) => typeof variation.availableQuantity === 'number');
      if (known.length > 0) {
        remainingQuantity = known.reduce((sum, variation) => sum + (variation.availableQuantity ?? 0), 0);
      }
    } catch (error) {
      log.warn('Could not load variants for live stock fallback', { merchantId, productId, error });
    }
  }

  return {
    productId: product.id || numericId,
    found: true,
    remainingQuantity,
    soldQuantity: product.soldQuantity ?? null,
  };
}

export async function getSallaProductVariations(
  merchantId: string,
  productId: string | number
): Promise<SallaProductVariation[]> {
  try {
    const response = await sallaMakeRequest<{
      status: number;
      success: boolean;
      data: Array<Record<string, any>>;
      pagination?: Record<string, any>;
      message?: string;
    }>(merchantId, `/products/${productId}/variants`);

    if (!response) {
      throw new Error('تعذر الوصول إلى بيانات المنتج من سلة');
    }

    if (!response.success) {
      const message =
        typeof response.message === 'string' && response.message.trim().length > 0
          ? response.message
          : 'تعذر تحميل بيانات المنتج من سلة';
      throw new Error(message);
    }

    const normalized: SallaProductVariation[] = [];
    const seen = new Set<string | number>();

    if (Array.isArray(response.data)) {
      for (const variation of response.data) {
        const entry = normalizeVariationEntry(variation);
        if (!entry) {
          continue;
        }
        const key = entry.id ?? entry.sku ?? entry.name;
        if (key && seen.has(key)) {
          continue;
        }
        if (key) {
          seen.add(key);
        }
        normalized.push(entry);
      }
    }

    return normalized;
  } catch (error) {
    log.error('Error fetching Salla product variations', { merchantId, productId, error });
    if (error instanceof Error) {
      throw error;
    }
    throw new Error('تعذر تحميل متغيرات المنتج من سلة');
  }
}

export interface SallaProductSummary {
  id: number;
  name: string;
  sku?: string;
  priceAmount?: number | null;
  currency?: string;
  availableQuantity?: number | null;
  soldQuantity?: number | null;
  status?: string;
  imageUrl?: string | null;
  lastUpdatedAt?: string | null;
  variations?: SallaProductVariation[];
  options?: SallaProductOption[];
  /** Store categories the product is listed in (Salla includes them in product listings). */
  categories?: SallaProductCategory[];
}

export interface SallaProductCategory {
  id: string;
  name: string;
  parentId: string | null;
}

export interface SallaProductOptionValue {
  id: number | string;
  name: string;
  displayValue?: string | null;
  isOutOfStock?: boolean;
  translations?: Record<string, { option_details_name?: string; name?: string }>;
}

export interface SallaProductOption {
  id: number | string;
  name: string;
  values: SallaProductOptionValue[];
  translations?: Record<string, { option_name?: string; name?: string }>;
}

export interface SallaProductVariation {
  id: number | string;
  name: string;
  sku?: string;
  priceAmount?: number | null;
  currency?: string;
  availableQuantity?: number | null;
  barcode?: string | null;
}

interface SallaProductsApiResponse {
  status: number;
  success: boolean;
  data: Array<Record<string, any>>;
  pagination?: {
    count?: number;
    total?: number;
    per_page?: number;
    current_page?: number;
    total_pages?: number;
  };
}

export interface SallaProductsQueryOptions {
  page?: number;
  perPage?: number;
  sku?: string;
  keyword?: string;
  status?: string;
  // Salla only accepts created_at, price, sale_price (updated_at → 422). Defaults
  // to created_at desc when omitted.
  sortBy?: 'created_at' | 'price' | 'sale_price';
  sort?: 'asc' | 'desc';
}

export interface SallaPaginationMeta {
  count: number;
  total: number;
  perPage: number;
  currentPage: number;
  totalPages: number;
}

function safeNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    if (!Number.isNaN(parsed) && Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function extractVariationOptionLabels(variation: Record<string, any>): string[] {
  const labels: string[] = [];
  const optionSources = [
    Array.isArray(variation?.options) ? variation.options : null,
    Array.isArray(variation?.attributes) ? variation.attributes : null,
    Array.isArray(variation?.values) ? variation.values : null,
    Array.isArray(variation?.option_values) ? variation.option_values : null,
  ].filter(Boolean) as Array<Array<any>>;

  for (const options of optionSources) {
    for (const option of options) {
      const name =
        typeof option?.name === 'string' && option.name.trim().length > 0
          ? option.name.trim()
          : typeof option?.title === 'string' && option.title.trim().length > 0
            ? option.title.trim()
            : undefined;
      const value =
        typeof option?.value === 'string' && option.value.trim().length > 0
          ? option.value.trim()
          : typeof option === 'string'
            ? option.trim()
            : undefined;
      if (name && value) {
        labels.push(`${name}: ${value}`);
      } else if (value) {
        labels.push(value);
      }
    }

    if (labels.length > 0) {
      break;
    }
  }

  if (labels.length === 0 && typeof variation?.option === 'string') {
    labels.push(variation.option);
  }

  return labels;
}

function normalizeVariationEntry(
  variation: Record<string, any>,
  fallbackCurrency?: string
): SallaProductVariation | null {
  if (!variation || typeof variation !== 'object') {
    return null;
  }

  const rawId =
    typeof variation?.id === 'number'
      ? variation.id
      : typeof variation?.id === 'string' && variation.id.trim().length > 0
        ? variation.id.trim()
        : undefined;

  const sku =
    typeof variation?.sku === 'string'
      ? variation.sku
      : typeof variation?.sku_code === 'string'
        ? variation.sku_code
        : typeof variation?.skuCode === 'string'
          ? variation.skuCode
          : undefined;

  const barcode =
    typeof variation?.barcode === 'string'
      ? variation.barcode
      : typeof variation?.bar_code === 'string'
        ? variation.bar_code
        : undefined;

  const quantity = safeNumber(
    variation?.quantity ??
      variation?.stock_quantity ??
      variation?.available_quantity ??
      variation?.inventory_quantity ??
      variation?.inventory?.available ??
      variation?.stock
  );

  const priceAmount = safeNumber(
    variation?.price?.amount ??
      variation?.price?.value ??
      variation?.price ??
      variation?.prices?.price ??
      variation?.prices?.base ??
      variation?.regular_price?.amount ??
      variation?.regular_price
  );

  const currency =
    typeof variation?.price?.currency === 'string'
      ? variation.price.currency
      : typeof variation?.currency === 'string'
        ? variation.currency
        : typeof variation?.prices?.currency === 'string'
          ? variation.prices.currency
          : fallbackCurrency;

  const optionLabels = extractVariationOptionLabels(variation);

  let name =
    typeof variation?.name === 'string' && variation.name.trim().length > 0
      ? variation.name.trim()
      : undefined;

  if (!name && optionLabels.length > 0) {
    name = optionLabels.join(' / ');
  }

  if (!name && sku) {
    name = `SKU ${sku}`;
  }

  if (!name && rawId != null) {
    name = `متغير ${rawId}`;
  }

  if (!name) {
    name = 'متغير';
  }

  return {
    id: rawId ?? sku ?? name,
    name,
    sku,
    barcode: barcode || undefined,
    availableQuantity: quantity,
    priceAmount,
    currency,
  };
}

function normalizeProductVariations(product: Record<string, any>): SallaProductVariation[] {
  const currency =
    typeof product?.price?.currency === 'string'
      ? product.price.currency
      : typeof product?.currency === 'string'
        ? product.currency
        : undefined;

  const candidateArrays: any[][] = [];

  if (Array.isArray(product?.variations)) {
    candidateArrays.push(product.variations);
  }

  if (Array.isArray(product?.variants)) {
    candidateArrays.push(product.variants);
  }

  if (Array.isArray(product?.variation)) {
    candidateArrays.push(product.variation);
  }

  if (Array.isArray(product?.inventory?.variations)) {
    candidateArrays.push(product.inventory.variations);
  }

  if (Array.isArray(product?.options)) {
    for (const option of product.options) {
      if (Array.isArray(option?.combinations)) {
        candidateArrays.push(option.combinations);
      }
    }
  }

  if (Array.isArray(product?.options?.combinations)) {
    candidateArrays.push(product.options.combinations);
  }

  const normalized: SallaProductVariation[] = [];
  const seen = new Set<string>();

  for (const array of candidateArrays) {
    for (const variation of array) {
      const normalizedVariation = normalizeVariationEntry(variation, currency);
      if (!normalizedVariation) {
        continue;
      }

      const dedupeKey =
        typeof normalizedVariation.id === 'string'
          ? normalizedVariation.id
          : typeof normalizedVariation.id === 'number'
            ? normalizedVariation.id.toString()
            : normalizedVariation.sku || normalizedVariation.name;

      if (dedupeKey) {
        if (seen.has(dedupeKey)) {
          continue;
        }
        seen.add(dedupeKey);
      }

      normalized.push(normalizedVariation);
    }
  }

  return normalized;
}

function normalizeProductOptions(product: Record<string, any>): SallaProductOption[] {
  if (!Array.isArray(product?.options)) return [];

  return product.options.flatMap((option: Record<string, any>) => {
    if (!option || typeof option !== 'object') return [];
    const id = option.id;
    const name = typeof option.name === 'string' ? option.name.trim() : '';
    if ((typeof id !== 'number' && typeof id !== 'string') || !name) return [];

    const values = Array.isArray(option.values)
      ? option.values.flatMap((value: Record<string, any>) => {
          if (!value || typeof value !== 'object') return [];
          const valueId = value.id;
          const valueName = typeof value.name === 'string' ? value.name.trim() : '';
          if ((typeof valueId !== 'number' && typeof valueId !== 'string') || !valueName) return [];
          return [{
            id: valueId,
            name: valueName,
            displayValue: typeof value.display_value === 'string' ? value.display_value.trim() || null : null,
            isOutOfStock: value.is_out_of_stock === true,
            translations: value.translations && typeof value.translations === 'object'
              ? value.translations
              : undefined,
          } satisfies SallaProductOptionValue];
        })
      : [];

    return [{
      id,
      name,
      values,
      translations: option.translations && typeof option.translations === 'object'
        ? option.translations
        : undefined,
    } satisfies SallaProductOption];
  });
}

function normalizeProduct(product: Record<string, any>): SallaProductSummary {
  const rawId = typeof product?.id === 'number'
    ? product.id
    : safeNumber(product?.id);

  const mainImage = typeof product?.image === 'string'
    ? product.image
    : typeof product?.thumbnail === 'string'
      ? product.thumbnail
      : typeof product?.main_image?.url === 'string'
        ? product.main_image.url
        : typeof product?.main_image?.original_url === 'string'
          ? product.main_image.original_url
          : Array.isArray(product?.images) && product.images.length > 0 && typeof product.images[0] === 'string'
            ? product.images[0]
            : undefined;

  const priceAmount = safeNumber(
    product?.price?.amount ??
    product?.price?.value ??
    product?.price ??
    product?.prices?.price ??
    product?.prices?.base
  );

  const availableQuantity = safeNumber(
    product?.quantity ??
    product?.stock_quantity ??
    product?.inventory?.available ??
    product?.inventory_quantity ??
    product?.quantities?.available
  );

  // Salla may expose an all-time sold counter on the product payload. The field name
  // varies across API versions, so probe the known candidates (null when absent).
  const soldQuantity = safeNumber(
    product?.sold_quantity ??
    product?.sold_count ??
    product?.sales_count ??
    product?.sales?.count ??
    product?.statistics?.sold_quantity ??
    product?.stats?.sold_quantity
  );

  const status = typeof product?.status === 'string'
    ? product.status
    : typeof product?.status?.name === 'string'
      ? product.status.name
      : typeof product?.status?.slug === 'string'
        ? product.status.slug
        : undefined;

  const sku = typeof product?.sku === 'string'
    ? product.sku
    : typeof product?.sku_code === 'string'
      ? product.sku_code
      : undefined;

  const currency = typeof product?.price?.currency === 'string'
    ? product.price.currency
    : typeof product?.currency === 'string'
      ? product.currency
      : typeof product?.prices?.currency === 'string'
        ? product.prices.currency
        : 'SAR';

  const name = typeof product?.name === 'string' && product.name.trim().length > 0
    ? product.name
    : `منتج رقم ${rawId ?? '-'}`;

  const lastUpdatedAt = typeof product?.updated_at === 'string'
    ? product.updated_at
    : typeof product?.updatedAt === 'string'
      ? product.updatedAt
      : undefined;
  const variations = normalizeProductVariations(product);
  const options = normalizeProductOptions(product);
  const categories: SallaProductCategory[] = Array.isArray(product?.categories)
    ? product.categories.flatMap((category: Record<string, any>) => {
        const id = category?.id;
        const categoryName = typeof category?.name === 'string' ? category.name.trim() : '';
        if ((typeof id !== 'number' && typeof id !== 'string') || !categoryName) return [];
        const parent = category?.parent_id;
        return [{ id: String(id), name: categoryName, parentId: parent && String(parent) !== '0' ? String(parent) : null }];
      })
    : [];

  return {
    id: rawId ?? Date.now(),
    name,
    sku,
    priceAmount,
    currency,
    availableQuantity,
    soldQuantity,
    status,
    imageUrl: mainImage || null,
    lastUpdatedAt,
    variations,
    options,
    categories,
  };
}

export async function getSallaProductDetails(
  merchantId: string,
  productId: string | number
): Promise<SallaProductSummary> {
  const response = await sallaMakeRequest<{
    status: number;
    success: boolean;
    data?: Record<string, any>;
    message?: string;
  }>(merchantId, `/products/${productId}`, { throwOnError: true });

  if (!response?.success || !response.data) {
    throw new Error(response?.message || 'تعذر تحميل تفاصيل المنتج من سلة');
  }

  return normalizeProduct(response.data);
}

export async function listSallaProducts(
  merchantId: string,
  options?: SallaProductsQueryOptions
): Promise<{ products: SallaProductSummary[]; pagination: SallaPaginationMeta }> {
  // Upper bound is generous so callers can attempt a single large page (which has
  // no offset drift); Salla clamps server-side if it enforces a smaller cap.
  const perPage = Math.min(Math.max(options?.perPage ?? 100, 1), 5000);
  const page = Math.max(options?.page ?? 1, 1);
  const query = new URLSearchParams({
    per_page: perPage.toString(),
    page: page.toString(),
    // Salla's products API rejects sort_by=updated/updated_at (422 alert.invalid_fields).
    // Accepted values are created_at, price, sale_price — newest-first is the closest fit.
    sort_by: options?.sortBy ?? 'created_at',
    sort: options?.sort ?? 'desc',
  });

  const trimmedSku = options?.sku?.trim();
  if (trimmedSku) {
    query.set('sku', trimmedSku);
  }
  // Salla's `keyword` param searches across product name and SKU and actually filters
  // (the `sku` param is ignored by the store and returns the full catalog).
  const trimmedKeyword = options?.keyword?.trim();
  if (trimmedKeyword) {
    query.set('keyword', trimmedKeyword);
  }
  if (options?.status) {
    query.set('status', options.status);
  }

  const endpoint = `/products?${query.toString()}`;
  const response = await sallaMakeRequest<SallaProductsApiResponse>(merchantId, endpoint);

  if (!response) {
    log.error('Failed to reach Salla products endpoint', { merchantId, endpoint });
    throw new Error('تعذر الوصول إلى واجهة سلة، تأكد من حفظ رموز الدخول الخاصة بالمتجر.');
  }

  if (!response.success) {
    const errorMessage =
      typeof (response as any)?.message === 'string'
        ? (response as any).message
        : typeof (response as any)?.error?.message === 'string'
          ? (response as any).error.message
          : 'فشل تحميل منتجات سلة، يرجى المحاولة لاحقاً.';

    log.error('Salla API responded with failure for products listing', {
      merchantId,
      endpoint,
      response,
    });

    throw new Error(errorMessage);
  }

  const normalizedProducts = Array.isArray(response.data)
    ? response.data.map((product) => normalizeProduct(product))
    : [];

  const pagination = response.pagination;
  const total = pagination?.total ?? normalizedProducts.length;
  const totalPages = pagination?.total_pages ?? Math.max(1, Math.ceil(total / perPage));

  return {
    products: normalizedProducts,
    pagination: {
      count: pagination?.count ?? normalizedProducts.length,
      total,
      perPage: pagination?.per_page ?? perPage,
      currentPage: pagination?.current_page ?? page,
      totalPages,
    },
  };
}

type SallaSortPass = { sortBy: 'created_at' | 'price' | 'sale_price'; sort: 'asc' | 'desc' };

async function fetchSallaProductsPageWithRetry(
  merchantId: string,
  page: number,
  perPage: number,
  status: string | undefined,
  pass: SallaSortPass,
  attempts = 3
): Promise<SallaProductSummary[]> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await listSallaProducts(merchantId, {
        page,
        perPage,
        status,
        sortBy: pass.sortBy,
        sort: pass.sort,
      });
      return result.products;
    } catch (error) {
      lastError = error;
      // Most failures here are transient rate limits (Salla returns 429 and
      // sallaMakeRequest surfaces it as a null response); back off and retry.
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`فشل تحميل صفحة المنتجات ${page}`);
}

// Enumerates the whole catalog as completely as Salla allows, deduping by id.
//
// Salla's offset pagination is unstable: paging through `created_at desc` only
// surfaces a subset of distinct products (the page windows drift over rows that
// share a sort value), so a naive page=1..N walk silently misses hundreds.
// Strategy:
//   1) Fast path — request one large page. A single query has no offset drift,
//      so if Salla honors a big per_page we get everything in one shot.
//   2) Fallback — page through under several sort orders and union the results.
//      Each ordering drops a *different* slice, so the union recovers the gaps.
// `complete` means we collected at least the reported total distinct products.
export async function listAllSallaProducts(
  merchantId: string,
  options?: { status?: string; maxPages?: number }
): Promise<{
  products: SallaProductSummary[];
  total: number;
  complete: boolean;
  debug: {
    reportedTotal: number;
    reportedTotalPages: number;
    pagesOk: number;
    pagesFailed: number;
    rawCount: number;
    distinctCount: number;
    bigPageCount: number;
  };
}> {
  const status = options?.status;
  const maxPages = Math.max(options?.maxPages ?? 200, 1);
  const CONCURRENCY = 3;
  const PAGE_SIZE = 100;

  const byId = new Map<number, SallaProductSummary>();
  let pagesOk = 0;
  let pagesFailed = 0;
  let rawCount = 0;
  let bigPageCount = 0;

  const addProducts = (products: SallaProductSummary[]) => {
    rawCount += products.length;
    for (const product of products) {
      byId.set(product.id, product);
    }
  };

  // Learn catalog size and grab page 1.
  const firstPage = await listSallaProducts(merchantId, { page: 1, perPage: PAGE_SIZE, status });
  const reportedTotal = firstPage.pagination?.total ?? firstPage.products.length;
  const reportedTotalPages = firstPage.pagination?.totalPages ?? 1;
  addProducts(firstPage.products);
  pagesOk += 1;

  // 1) Fast path: try to pull the entire catalog in a single large page.
  if (byId.size < reportedTotal) {
    try {
      const big = await listSallaProducts(merchantId, {
        page: 1,
        perPage: Math.min(Math.max(reportedTotal, PAGE_SIZE), 5000),
        status,
      });
      bigPageCount = big.products.length;
      if (big.products.length > firstPage.products.length) {
        addProducts(big.products);
      }
    } catch (error) {
      log.warn('Large-page catalog fetch failed; falling back to multi-sort paging', {
        merchantId,
        error,
      });
    }
  }

  // 2) Fallback: page through under several sort orders and union the results.
  const passes: SallaSortPass[] = [
    { sortBy: 'created_at', sort: 'desc' },
    { sortBy: 'created_at', sort: 'asc' },
    { sortBy: 'price', sort: 'desc' },
    { sortBy: 'price', sort: 'asc' },
    { sortBy: 'sale_price', sort: 'desc' },
  ];
  const lastPage = Math.min(reportedTotalPages, maxPages);

  for (const pass of passes) {
    if (byId.size >= reportedTotal) break;

    for (let start = 1; start <= lastPage; start += CONCURRENCY) {
      const pages: number[] = [];
      for (let page = start; page < start + CONCURRENCY && page <= lastPage; page += 1) {
        pages.push(page);
      }

      const settled = await Promise.allSettled(
        pages.map((page) =>
          fetchSallaProductsPageWithRetry(merchantId, page, PAGE_SIZE, status, pass)
        )
      );

      settled.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          pagesOk += 1;
          addProducts(result.value);
        } else {
          pagesFailed += 1;
          log.error('Failed to load a Salla products page during full listing', {
            merchantId,
            page: pages[index],
            sortBy: pass.sortBy,
            sort: pass.sort,
            reason: result.reason,
          });
        }
      });

      if (byId.size >= reportedTotal) break;
    }
  }

  const complete = byId.size >= reportedTotal;

  return {
    products: Array.from(byId.values()),
    total: reportedTotal,
    complete,
    debug: {
      reportedTotal,
      reportedTotalPages,
      pagesOk,
      pagesFailed,
      rawCount,
      distinctCount: byId.size,
      bigPageCount,
    },
  };
}

export async function getSallaProductBySku(
  merchantId: string,
  sku: string
): Promise<SallaProductSummary | null> {
  const trimmed = sku?.trim();
  if (!trimmed) {
    return null;
  }

  const endpoint = `/products/sku/${encodeURIComponent(trimmed)}`;
  const response = await sallaMakeRequest<{
    status: number;
    success: boolean;
    data?: Record<string, any>;
    message?: string;
  }>(merchantId, endpoint);

  if (!response) {
    log.error('Failed to reach Salla product by SKU endpoint', { merchantId, sku: trimmed });
    return null;
  }

  if (!response.success || !response.data) {
    log.warn('Salla returned failure for product SKU lookup', {
      merchantId,
      sku: trimmed,
      status: response.status,
      message: response.message,
    });
    return null;
  }

  return normalizeProduct(response.data);
}

export function normalizeSkuValue(value?: string | null): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().toUpperCase();
}

function simplifySku(value: string): string {
  return value.replace(/[^A-Z0-9]/g, '');
}

function tokenizeSku(value: string): string[] {
  return value
    .split(/[^A-Z0-9]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3);
}

export function getSkuMatchScore(product: SallaProductSummary, skuQuery: string): number {
  const normalizedQuery = normalizeSkuValue(skuQuery);
  const simplifiedQuery = normalizedQuery ? simplifySku(normalizedQuery) : '';
  if (!normalizedQuery && !simplifiedQuery) {
    return 0;
  }

  const queryTokens = tokenizeSku(normalizedQuery);
  const queryTokenSet = new Set(queryTokens);
  let score = 0;

  const evaluateCandidate = (candidate: string | null | undefined, weight = 0) => {
    const normalizedCandidate = normalizeSkuValue(candidate);
    if (!normalizedCandidate) {
      return;
    }

    const simplifiedCandidate = simplifySku(normalizedCandidate);
    if (normalizedCandidate === normalizedQuery) {
      score = Math.max(score, 100 + weight);
      return;
    }

    if (simplifiedQuery && simplifiedCandidate && simplifiedCandidate === simplifiedQuery) {
      score = Math.max(score, 92 + weight);
    }

    if (normalizedQuery && normalizedCandidate) {
      if (
        normalizedCandidate.startsWith(normalizedQuery) ||
        normalizedQuery.startsWith(normalizedCandidate)
      ) {
        score = Math.max(score, 80 + weight);
      } else if (
        normalizedCandidate.includes(normalizedQuery) ||
        normalizedQuery.includes(normalizedCandidate)
      ) {
        score = Math.max(score, 70 + weight);
      }
    }

    if (simplifiedQuery && simplifiedCandidate) {
      if (
        simplifiedCandidate.startsWith(simplifiedQuery) ||
        simplifiedQuery.startsWith(simplifiedCandidate) ||
        simplifiedCandidate.includes(simplifiedQuery) ||
        simplifiedQuery.includes(simplifiedCandidate)
      ) {
        score = Math.max(score, 60 + weight);
      }
    }

    if (queryTokenSet.size > 0) {
      const candidateTokens = tokenizeSku(normalizedCandidate);
      if (candidateTokens.some((token) => queryTokenSet.has(token))) {
        score = Math.max(score, 50 + weight);
      }
    }
  };

  evaluateCandidate(product?.sku, 10);

  if (Array.isArray(product?.variations)) {
    for (const variation of product.variations) {
      evaluateCandidate(variation?.sku, 5);
    }
  }

  return score;
}

export function rankProductsBySku(
  products: SallaProductSummary[],
  skuQuery: string
): SallaProductSummary[] {
  if (!products || products.length === 0) {
    return [];
  }

  const ranked = products
    .map((product) => ({
      product,
      score: getSkuMatchScore(product, skuQuery),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.product.name.localeCompare(b.product.name);
    });

  return ranked.map((entry) => entry.product);
}

const DEFAULT_SKU_SEARCH_MAX_PAGES = 5;
const DEFAULT_SKU_MATCH_LIMIT = 100;

export async function searchSallaProductsBySku(
  merchantId: string,
  skuQuery: string,
  options?: {
    status?: string;
    perPage?: number;
    maxPages?: number;
    maxResults?: number;
  }
): Promise<SallaProductSummary[]> {
  const trimmedQuery = skuQuery?.trim();
  if (!trimmedQuery) {
    return [];
  }

  const perPage = Math.min(Math.max(options?.perPage ?? 100, 1), 100);
  const maxPages = Math.max(options?.maxPages ?? DEFAULT_SKU_SEARCH_MAX_PAGES, 1);
  const requestedMax = options?.maxResults ?? perPage;
  const maxResults = Math.max(Math.min(requestedMax, DEFAULT_SKU_MATCH_LIMIT), 1);

  const matches: Array<{ product: SallaProductSummary; score: number }> = [];
  const seenIds = new Set<number>();

  const collect = (products: SallaProductSummary[]) => {
    for (const product of products) {
      if (seenIds.has(product.id)) {
        continue;
      }
      seenIds.add(product.id);
      const score = getSkuMatchScore(product, trimmedQuery);
      if (score > 0) {
        matches.push({ product, score });
      }
    }
  };

  // Fetch the first page sequentially so we learn the real total page count.
  const firstPage = await listSallaProducts(merchantId, {
    page: 1,
    perPage,
    keyword: trimmedQuery,
    status: options?.status,
  });
  collect(firstPage.products);

  const totalPages = firstPage.pagination?.totalPages ?? 1;
  const lastPage = Math.min(totalPages, maxPages);

  // Fetch any remaining pages in parallel instead of one-by-one to keep search snappy.
  if (matches.length < maxResults && lastPage > 1) {
    const pagePromises = [];
    for (let page = 2; page <= lastPage; page += 1) {
      pagePromises.push(
        listSallaProducts(merchantId, {
          page,
          perPage,
          keyword: trimmedQuery,
          status: options?.status,
        })
      );
    }

    const settled = await Promise.allSettled(pagePromises);
    for (const result of settled) {
      if (result.status === 'fulfilled') {
        collect(result.value.products);
      }
    }
  }

  return matches
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.product.name.localeCompare(b.product.name);
    })
    .slice(0, maxResults)
    .map((entry) => entry.product);
}

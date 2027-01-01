/**
 * Reusable Order Sync Gate Helper
 * Syncs orders (COD, UPI, online payment, fallback/local, updates)
 * to /api/order-sync with fallback to live Cloudflare Worker (D1 + KV).
 */

export interface OrderSyncGatePayload {
  orderId: string;
  paymentStatus: 'paid' | 'pending' | 'cod_due' | 'failed' | 'refunded' | string;
  status: 'confirmed' | 'pending_payment' | 'placed' | 'delivered' | 'cancelled' | string;
  email: string;
  items: unknown[];
  total: number;
  customerName?: string;
  customerPhone?: string;
  addressLine?: string;
  city?: string;
  pincode?: string;
  paymentMethod?: string;
  order?: unknown;
}

export const WORKER_ORDER_SYNC_URL =
  'https://zivkoshop.pankaj8077113919.workers.dev/api/order-sync';

/**
 * Non-blocking background sync helper.
 * Never throws or blocks UI flow.
 */
export async function syncOrderToGate(payload: OrderSyncGatePayload): Promise<boolean> {
  if (!payload || !payload.orderId) return false;

  const cleanPayload = {
    orderId: payload.orderId,
    masterOrderId: payload.orderId,
    paymentStatus: payload.paymentStatus,
    status: payload.status,
    email: (payload.email || '').trim().toLowerCase(),
    customerEmail: (payload.email || '').trim().toLowerCase(),
    items: Array.isArray(payload.items) ? payload.items : [],
    total: Number(payload.total ?? 0),
    totalAmount: Number(payload.total ?? 0),
    customerName: payload.customerName,
    customerPhone: payload.customerPhone,
    addressLine: payload.addressLine,
    city: payload.city,
    pincode: payload.pincode,
    paymentMethod: payload.paymentMethod,
    order: payload.order,
  };

  let localOk = false;

  // 1. Attempt relative /api/order-sync
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;

    const resp = await fetch('/api/order-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cleanPayload),
      signal: controller?.signal,
    });

    if (timer) clearTimeout(timer);
    if (resp && resp.ok) {
      localOk = true;
    }
  } catch {
    // Relative endpoint failed or timed out
  }

  // 2. Check if we are running outside the live worker (e.g. AI Studio preview iframe, localhost)
  // or if relative sync failed; in both cases, ensure Cloudflare Worker D1 + KV gets synced.
  const isLiveWorker =
    typeof window !== 'undefined' &&
    window.location.origin.includes('zivkoshop.pankaj8077113919.workers.dev');

  if (!localOk || !isLiveWorker) {
    try {
      const wController = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const wTimer = wController ? setTimeout(() => wController.abort(), 4500) : null;

      await fetch(WORKER_ORDER_SYNC_URL, {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cleanPayload),
        signal: wController?.signal,
      });

      if (wTimer) clearTimeout(wTimer);
    } catch {
      // Silently catch error as per requirement: UI flow must never block
    }
  }

  return true;
}

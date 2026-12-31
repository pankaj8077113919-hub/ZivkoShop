const KEY_ORDERS = 'zk_cached_orders_v1';
const KEY_SESSION = 'zk_auth_session_v1';
const KEY_GOOGLE_ID = 'zk_google_id_token_v1';
const KEY_GUEST_IDS = 'zk_guest_order_ids_v1';
const KEY_PHONES = 'zk_saved_buyer_phones_v1';

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined') return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

export const loadCachedDeviceOrders = (): any[] => {
  const data = safeReadJson<unknown>(KEY_ORDERS, []);
  return Array.isArray(data) ? data : [];
};

export const saveCachedDeviceOrders = (orders: unknown): void => {
  safeWriteJson(KEY_ORDERS, Array.isArray(orders) ? orders : []);
};

export const loadStoredAuthSession = (): any | null => {
  const s = safeReadJson<any>(KEY_SESSION, null);
  return s && typeof s === 'object' ? s : null;
};

export const saveStoredAuthSession = (session: unknown): void => {
  safeWriteJson(KEY_SESSION, session);
};

export const clearStoredAuthSession = (): void => {
  try {
    if (typeof window !== 'undefined') window.localStorage.removeItem(KEY_SESSION);
  } catch {}
};

export const loadGoogleIdToken = (): string | null => {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(KEY_GOOGLE_ID);
  } catch {
    return null;
  }
};

export const clearGoogleIdToken = (): void => {
  try {
    if (typeof window !== 'undefined') window.localStorage.removeItem(KEY_GOOGLE_ID);
  } catch {}
};

export const loadGuestOrderIds = (): string[] => {
  const ids = safeReadJson<unknown>(KEY_GUEST_IDS, []);
  return Array.isArray(ids) ? ids.map(String) : [];
};

export const rememberGuestOrderId = (id: string): void => {
  if (!id) return;
  const next = Array.from(new Set([String(id), ...loadGuestOrderIds()]));
  safeWriteJson(KEY_GUEST_IDS, next);
};

export const loadSavedBuyerPhones = (): string[] => {
  const phones = safeReadJson<unknown>(KEY_PHONES, []);
  return Array.isArray(phones) ? phones.map(String) : [];
};

export const rememberBuyerPhone = (phone: string): void => {
  if (!phone) return;
  const next = Array.from(new Set([String(phone), ...loadSavedBuyerPhones()]));
  safeWriteJson(KEY_PHONES, next);
};

export const rememberDeviceOrder = (order: any): void => {
  if (!order) return;
  const list = loadCachedDeviceOrders();
  const id = order?.id ?? order?.orderId;
  const filtered = id ? list.filter((o: any) => (o?.id ?? o?.orderId) !== id) : list;
  saveCachedDeviceOrders([order, ...filtered]);
};

export const fetchDeviceOrders = async (): Promise<any[]> => loadCachedDeviceOrders();
export const fetchGoogleAccountOrders = async (): Promise<any[]> => [];
export const linkGuestOrdersToGoogle = async (..._args: any[]): Promise<void> => {};
export const syncGoogleSessionAndMerge = async (..._args: any[]): Promise<any> => loadStoredAuthSession();

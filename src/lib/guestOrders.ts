const GUEST_ORDERS_KEY = "zivkoshop_guest_orders_v1";
const GOOGLE_TOKEN_KEY = "zivkoshop_google_id_token";

export function saveGuestOrderId(orderId: string): void {
  const list = new Set<string>(getGuestOrderIds());
  list.add(orderId);
  localStorage.setItem(GUEST_ORDERS_KEY, JSON.stringify([...list]));
}

export function getGuestOrderIds(): string[] {
  try {
    return JSON.parse(localStorage.getItem(GUEST_ORDERS_KEY) || "[]");
  } catch {
    return [];
  }
}

export function setGoogleIdToken(token: string | null): void {
  if (token) sessionStorage.setItem(GOOGLE_TOKEN_KEY, token);
  else sessionStorage.removeItem(GOOGLE_TOKEN_KEY);
}

export function getGoogleIdToken(): string | null {
  return sessionStorage.getItem(GOOGLE_TOKEN_KEY);
}

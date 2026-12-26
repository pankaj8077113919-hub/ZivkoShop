const TELEGRAM_WORKER_URL =
  "https://zivkoshop-telegram.pankaj8077113919.workers.dev";
const SENT_KEY = "zivkoshop_sent_alerts_v1";

export async function sendOrderAlert(orderId: string, summary: string): Promise<void> {
  if (!orderId) return;
  const seen = new Set<string>(JSON.parse(localStorage.getItem(SENT_KEY) || "[]"));
  if (seen.has(orderId)) return;

  try {
    await fetch(TELEGRAM_WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId, summary })
    });
    seen.add(orderId);
    localStorage.setItem(SENT_KEY, JSON.stringify([...seen]));
  } catch {
    // Non-blocking
  }
}

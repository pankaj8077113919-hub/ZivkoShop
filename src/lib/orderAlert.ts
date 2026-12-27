const TELEGRAM_WORKER_URL =
  "https://zivkoshop-telegram.pankaj8077113919.workers.dev";
const EMAIL_ENDPOINT = "https://formsubmit.co/ajax/pankaj8077113919@gmail.com";
const SENT_KEY = "zivkoshop_sent_alerts_v1";

export async function sendOrderAlert(orderId: string, summary: string): Promise<void> {
  if (!orderId) return;
  const seen = new Set<string>(JSON.parse(localStorage.getItem(SENT_KEY) || "[]"));
  if (seen.has(orderId)) return;

  try {
    await Promise.allSettled([
      fetch(TELEGRAM_WORKER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, summary })
      }),
      fetch(EMAIL_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          _subject: `ZivkoShop New Order: ${orderId}`,
          orderId,
          details: summary
        })
      })
    ]);
    seen.add(orderId);
    localStorage.setItem(SENT_KEY, JSON.stringify([...seen]));
  } catch {
    // Non-blocking
  }
}

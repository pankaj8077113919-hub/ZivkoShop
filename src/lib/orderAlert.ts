const FORMSUBMIT_URL = "https://formsubmit.co/ajax/pankaj8077113919@gmail.com";
const TELEGRAM_WORKER_URL =
"https://zivkoshop-telegram.pankaj8077113919.workers.dev";
const WEB3FORMS_URL = "https://api.web3forms.com/submit";
const WEB3FORMS_KEY = "6f2a2d41-a361-4540-8ec0-448c3a120333";
const SENT_KEY = "zivkoshop_sent_alerts_v1";
export async function sendOrderAlert(orderId: string, summary: string): Promise<void> {
if (!orderId) return;
const seen = new Set<string>(JSON.parse(localStorage.getItem(SENT_KEY) || "[]"));
if (seen.has(orderId)) return;
try {
await Promise.allSettled([
      fetch(FORMSUBMIT_URL, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ _subject: "ZivkoShop New Order: " + orderId, OrderId: orderId, Message: summary, Details: summary }) }),
fetch(TELEGRAM_WORKER_URL, {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ orderId, summary })
}),
fetch(WEB3FORMS_URL, {
method: "POST",
headers: {
"Content-Type": "application/json",
"Accept": "application/json"
},
body: JSON.stringify({
access_key: WEB3FORMS_KEY,
subject: "ZivkoShop New Order: " + orderId,
from_name: "ZivkoShop Orders",
email: "pankaj8077113919@gmail.com",
message: summary,
orderId,
details: summary
})
})
]);
seen.add(orderId);
localStorage.setItem(SENT_KEY, JSON.stringify(Array.from(seen)));
} catch {
// Non-blocking
}
}

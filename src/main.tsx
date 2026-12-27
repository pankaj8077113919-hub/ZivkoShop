import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { sendOrderAlert } from "./lib/orderAlert";

const GOOGLE_CLIENT_ID = "732129489148-lgrsftof69eqkv9usmm5n80kiqevraj3.apps.googleusercontent.com";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (cfg: { client_id: string; callback: (res: { credential?: string }) => void }) => void;
          renderButton: (el: HTMLElement, cfg: { theme?: string; size?: string }) => void;
        };
      };
    };
  }
}

const PRODUCTS = [
  { id: "ZS-101", name: "Zivko Classic Tee", price: 499 },
  { id: "ZS-102", name: "Zivko Daily Mug", price: 299 },
  { id: "ZS-103", name: "Zivko Tote Bag", price: 599 },
];

function App() {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [userEmail, setUserEmail] = useState("");
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const btn = document.getElementById("google-btn");
      if (!window.google || !btn) return;
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: (res) => {
          if (!res.credential) return;
          try {
            const payload = JSON.parse(atob(res.credential.split(".")[1]));
            setUserEmail(payload.email || "");
            if (payload.name) setName(payload.name);
            if (payload.email) setContact(payload.email);
          } catch {}
        },
      });
      window.google.accounts.id.renderButton(btn, { theme: "outline", size: "medium" });
    };
    document.head.appendChild(script);
  }, []);

  const addItem = (id: string) => setCart((c) => ({ ...c, [id]: (c[id] || 0) + 1 }));

  const summary = Object.entries(cart)
    .map(([id, qty]) => {
      const item = PRODUCTS.find((p) => p.id === id);
      return item ? `${item.name} x${qty} (₹${item.price * qty})` : "";
    })
    .filter(Boolean)
    .join(", ");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const orderId = `ORD-${Date.now()}`;
    const text = `Name: ${name} | Contact: ${contact} | Google: ${userEmail || "Guest"} | Items: ${summary || "None"} | Note: ${note}`;
    
fetch("https://zivkoshop-email.pankaj8077113919.workers.dev", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ orderId: "WEB-" + Date.now(), summary })
}).catch(() => {});
setStatus("भेजा जा रहा है...");
    await sendOrderAlert(orderId, text);
    setStatus(`Order ${orderId} भेजा गया (Telegram + EmailJS)।`);
    setCart({});
    setNote("");
  };

  return (
    <div style={{ fontFamily: "system-ui, sans-serif", maxWidth: 920, margin: "0 auto", padding: 16 }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0 }}>ZivkoShop</h1>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {userEmail && <span>{userEmail}</span>}
          <div id="google-btn" />
        </div>
      </header>

      <h2>Storefront</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
        {PRODUCTS.map((p) => (
          <div key={p.id} style={{ border: "1px solid #ddd", borderRadius: 10, padding: 12 }}>
            <strong>{p.name}</strong>
            <div>₹{p.price}</div>
            <button type="button" onClick={() => addItem(p.id)} style={{ marginTop: 8 }}>
              Add to Cart
            </button>
          </div>
        ))}
      </div>

      <h2>Checkout</h2>
      <form onSubmit={handleSubmit} style={{ display: "grid", gap: 10, border: "1px solid #ddd", borderRadius: 10, padding: 14 }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="नाम" required />
        <input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="ईमेल या फ़ोन" required />
        <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="पता / नोट" rows={3} />
        <div>Cart: {summary || "खाली"}</div>
        <button type="submit">Place Order</button>
        {status && <strong>{status}</strong>}
      </form>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

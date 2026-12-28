import React, { useEffect, useMemo, useState } from "react";
import ReactDOM from "react-dom/client";
type Product = { id: string; name: string; price: number; category: string; stock: number; area: string; rating: number };
type Order = {
id: string;
items: { product: Product; qty: number }[];
customer: string;
contact: string;
address: string;
pincode: string;
payment: "COD" | "UPI";
rider?: string;
status: "Pending" | "Packed" | "Out for Delivery" | "Delivered" | "Cancelled";
createdAt: string;
rating?: { itemStars: number; riderStars: number; note: string };
};
const WORKER_URL = "https://zivkoshop-email.pankaj8077113919.workers.dev";
const K_PROD = "zivkoshop_pro_products_v1";
const K_ORD = "zivkoshop_pro_orders_v1";
const INIT_PRODUCTS: Product[] = [
{ id: "p1", name: "Zivko Classic Tee", price: 499, category: "Apparel", stock: 12, area: "207123", rating: 4.8 },
{ id: "p2", name: "Zivko Daily Mug", price: 299, category: "Home", stock: 4, area: "302001", rating: 4.6 },
{ id: "p3", name: "Zivko Tote Bag", price: 599, category: "Accessories", stock: 3, area: "201001", rating: 4.9 },
];
const SEED_ORDERS: Order[] = [
{
id: "ZVK-100101",
items: [{ product: INIT_PRODUCTS[1], qty: 1 }],
customer: "Demo Buyer",
contact: "demo@zivko.shop",
address: "Civil Lines, Kasganj",
pincode: "207123",
payment: "COD",
rider: "Raju Rider",
status: "Pending",
createdAt: "Today",
},
];
function load<T>(k: string, fb: T): T {
try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : fb; } catch { return fb; }
}
function sendAlert(orderId: string, summary: string) {
fetch(WORKER_URL, {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ orderId, summary }),
}).catch(() => {});
}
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

function App() {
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
            if (typeof setUserEmail === "function") setUserEmail(payload.email || "");
            if (typeof setName === "function" && payload.name) setName(payload.name);
            if (typeof setContact === "function" && payload.email) setContact(payload.email);
          } catch {}
        },
      });
      window.google.accounts.id.renderButton(btn, { theme: "outline", size: "medium" });
    };
    document.head.appendChild(script);
  }, []);

const [portal, setPortal] = useState<"shop" | "orders" | "delivery" | "seller" | "admin">("shop");
const [products, setProducts] = useState<Product[]>(() => load(K_PROD, INIT_PRODUCTS));
const [orders, setOrders] = useState<Order[]>(() => load(K_ORD, SEED_ORDERS));
const [cat, setCat] = useState("All");
const [search, setSearch] = useState("");
const [cart, setCart] = useState<Record<string, number>>({});
const [name, setName] = useState("");
const [contact, setContact] = useState("");
const [pincode, setPincode] = useState("");
const [address, setAddress] = useState("");
const [payment, setPayment] = useState<"COD" | "UPI">("COD");
const [toast, setToast] = useState("");
// Seller new product state
const [newName, setNewName] = useState("");
const [newPrice, setNewPrice] = useState("399");
const [newCat, setNewCat] = useState("Apparel");
const [newStock, setNewStock] = useState("10");
useEffect(() => { try { localStorage.setItem(K_PROD, JSON.stringify(products)); } catch {} }, [products]);
useEffect(() => { try { localStorage.setItem(K_ORD, JSON.stringify(orders)); } catch {} }, [orders]);
const notify = (m: string) => { setToast(m); setTimeout(() => setToast(""), 3500); };
const cats = useMemo(() => ["All", ...Array.from(new Set(products.map((p) => p.category)))], [products]);
const visibleProducts = useMemo(
() => products.filter((p) => (cat === "All" || p.category === cat) && p.name.toLowerCase().includes(search.toLowerCase())),
[products, cat, search]
);
const cartItems = useMemo(
() => products.filter((p) => (cart[p.id] || 0) > 0).map((product) => ({ product, qty: cart[product.id] })),
[products, cart]
);
const subtotal = cartItems.reduce((s, x) => s + x.product.price * x.qty, 0);
const deliveryFee = subtotal === 0 || subtotal >= 799 ? 0 : 49;
const total = subtotal + deliveryFee;
const setQty = (id: string, delta: number) => {
const p = products.find((x) => x.id === id);
if (!p) return;
setCart((prev) => {
const next = Math.max(0, Math.min(p.stock, (prev[id] || 0) + delta));
const copy = { ...prev };
if (next === 0) delete copy[id]; else copy[id] = next;
return copy;
});
};
const placeOrder = (e: React.FormEvent) => {
e.preventDefault();
if (!cartItems.length) return notify("Cart में कम से कम 1 आइटम जोड़ें");
if (!/^d{6}$/.test(pincode)) return notify("सही 6-digit PIN डालें");
const id = "ZVK-" + Date.now().toString().slice(-6);
const summary = name + " (" + contact + ") | " + cartItems.map((x) => x.product.name + " x" + x.qty).join(", ") + " | Rs." + total + " | " + payment + " | PIN:" + pincode;
const ord: Order = {
id, items: cartItems, customer: name, contact, address, pincode, payment,
rider: "Auto Assigned", status: "Pending", createdAt: new Date().toLocaleTimeString(),
};
setOrders((prev) => [ord, ...prev]);
setProducts((prev) => prev.map((p) => (cart[p.id] ? { ...p, stock: Math.max(0, p.stock - cart[p.id]) } : p)));
setCart({});
setName(""); setContact(""); setPincode(""); setAddress("");
sendAlert(id, summary);
notify("Order " + id + " placed & alert sent");
setPortal("orders");
};
const setStatus = (id: string, status: Order["status"]) => {
setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, status } : o)));
notify(id + " -> " + status);
};
const assignRider = (id: string, rider: string) =>
setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, rider } : o)));
const rateOrder = (id: string, itemStars: number, riderStars: number, note: string) => {
setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, rating: { itemStars, riderStars, note } } : o)));
notify("Rating saved for " + id);
};
const addProduct = (e: React.FormEvent) => {
e.preventDefault();
if (!newName.trim()) return;
const item: Product = {
id: "p-" + Date.now().toString().slice(-5),
name: newName.trim(),
price: Math.max(1, Number(newPrice) || 199),
category: newCat || "General",
stock: Math.max(0, Number(newStock) || 0),
area: "207123",
rating: 4.5,
};
setProducts((prev) => [item, ...prev]);
setNewName("");
notify("Added " + item.name);
};
const revenue = orders.filter((o) => o.status !== "Cancelled").reduce((s, o) => s + o.items.reduce((a, x) => a + x.product.price * x.qty, 0), 0);
const exportCsv = () => {
    const rows = ["id,customer,pincode,payment,status,total"];
    orders.forEach((o) => {
      const t = o.items.reduce((a, x) => a + x.product.price * x.qty, 0);
      rows.push([o.id, JSON.stringify(o.customer), o.pincode, o.payment, o.status, t].join(","));
    });
    const blob = new Blob([rows.join(String.fromCharCode(10))], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "zivkoshop-orders.csv"; a.click();
    URL.revokeObjectURL(url);
  };

  const card: React.CSSProperties = { background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 14, boxShadow: "0 1px 3px rgba(0,0,0,0.05)" };
const btn: React.CSSProperties = { padding: "8px 12px", borderRadius: 8, border: "1px solid #d1d5db", background: "#fff", cursor: "pointer", fontWeight: 600 };
const primaryBtn: React.CSSProperties = { ...btn, background: "#111827", color: "#fff", borderColor: "#111827" };
return (
      <>
      <div id="google-btn" />
<div style={{ minHeight: "100vh", background: "#f8fafc", color: "#0f172a", fontFamily: "system-ui, -apple-system, sans-serif" }}>
<div style={{ maxWidth: 960, margin: "0 auto", padding: 16 }}>
<header style={{ ...card, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
<div>
<h1 style={{ margin: 0, fontSize: 22 }}>ZivkoShop</h1>
<small style={{ color: "#64748b" }}>Free delivery over Rs.799 • Live Orders & Alerts</small>
</div>
<nav style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
{(["shop", "orders", "delivery", "seller", "admin"] as const).map((t) => (
<button key={t} onClick={() => setPortal(t)} style={{ ...btn, ...(portal === t ? primaryBtn : {}) }}>
{t.toUpperCase()}{t === "orders" ? " (" + orders.length + ")" : ""}
</button>
))}
</nav>
</header>
{toast && <div style={{ ...card, background: "#0f172a", color: "#fff", marginBottom: 12 }}>{toast}</div>}
{portal === "shop" && (
<div style={{ display: "grid", gap: 14 }}>
<div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products..." style={{ padding: 8, borderRadius: 8, border: "1px solid #cbd5e1", flex: 1, minWidth: 180 }} />
{cats.map((c) => (
<button key={c} onClick={() => setCat(c)} style={{ ...btn, ...(cat === c ? primaryBtn : {}) }}>{c}</button>
))}
</div>
<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
{visibleProducts.map((p) => {
const q = cart[p.id] || 0;
return (
<div key={p.id} style={{ ...card, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 10 }}>
<div>
<div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#64748b" }}>
<span>{p.category}</span>
<span>★ {p.rating} | Stock: {p.stock}</span>
</div>
<h3 style={{ margin: "6px 0 4px" }}>{p.name}</h3>
<div style={{ fontSize: 18, fontWeight: 700 }}>Rs.{p.price}</div>
</div>
{q === 0 ? (
<button style={primaryBtn} disabled={p.stock <= 0} onClick={() => setQty(p.id, 1)}>
{p.stock > 0 ? "Add to Cart" : "Out of Stock"}
</button>
) : (
<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
<button style={btn} onClick={() => setQty(p.id, -1)}>-</button>
<strong>In Cart: {q}</strong>
<button style={btn} onClick={() => setQty(p.id, 1)}>+</button>
</div>
)}
</div>
);
})}
</div>
<form onSubmit={placeOrder} style={{ ...card, display: "grid", gap: 10 }}>
<div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap" }}>
<h2 style={{ margin: 0, fontSize: 18 }}>Checkout</h2>
<strong>Subtotal Rs.{subtotal} + Delivery Rs.{deliveryFee} = Total Rs.{total}</strong>
</div>
<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8 }}>
<input value={name} onChange={(e) => setName(e.target.value)} placeholder="पूरा नाम" required style={{ padding: 8, borderRadius: 8, border: "1px solid #cbd5e1" }} />
<input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="ईमेल या फ़ोन" required style={{ padding: 8, borderRadius: 8, border: "1px solid #cbd5e1" }} />
<input value={pincode} onChange={(e) => setPincode(e.target.value)} placeholder="6-digit PIN" required style={{ padding: 8, borderRadius: 8, border: "1px solid #cbd5e1" }} />
<select value={payment} onChange={(e) => setPayment(e.target.value as "COD" | "UPI")} style={{ padding: 8, borderRadius: 8, border: "1px solid #cbd5e1" }}>
<option value="COD">Cash on Delivery (COD)</option>
<option value="UPI">UPI / Online</option>
</select>
</div>
<textarea value={address} onChange={(e) => setAddress(e.target.value)} placeholder="मकान नंबर, गली, लैंडमार्क" rows={2} required style={{ padding: 8, borderRadius: 8, border: "1px solid #cbd5e1" }} />
<button type="submit" style={primaryBtn}>Place Order & Send Alert</button>
</form>
</div>
)}
{portal === "orders" && (
<div style={{ display: "grid", gap: 10 }}>
{orders.map((o) => (
<div key={o.id} style={card}>
<div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
<strong>{o.id}</strong>
<span style={{ padding: "2px 8px", borderRadius: 999, background: "#e2e8f0", fontSize: 12, fontWeight: 700 }}>{o.status}</span>
</div>
<div style={{ marginTop: 4 }}>{o.customer} • {o.payment} • PIN {o.pincode} • Rider: {o.rider || "TBD"}</div>
<div style={{ fontSize: 14, color: "#475569", marginTop: 4 }}>
{o.items.map((x) => x.product.name + " x" + x.qty).join(", ")}
</div>
<div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
{o.status === "Pending" && <button style={btn} onClick={() => setStatus(o.id, "Cancelled")}>Cancel Order</button>}
{o.status === "Delivered" && !o.rating && (
<button style={primaryBtn} onClick={() => rateOrder(o.id, 5, 5, "Great service")}>Rate 5★ Item & Delivery</button>
)}
{o.rating && <span style={{ fontSize: 13 }}>Rated: Item {o.rating.itemStars}★, Rider {o.rating.riderStars}★ ({o.rating.note})</span>}
</div>
</div>
))}
</div>
)}
{portal === "delivery" && (
<div style={{ display: "grid", gap: 10 }}>
{[...orders].filter((o) => o.status !== "Cancelled").sort((a, b) => a.pincode.localeCompare(b.pincode)).map((o) => (
<div key={o.id} style={card}>
<div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap" }}>
<strong>PIN {o.pincode} • {o.id}</strong>
<span>{o.status}</span>
</div>
<div style={{ marginTop: 4 }}>{o.address} ({o.contact})</div>
<div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap", alignItems: "center" }}>
<select value={o.rider || "Raju Rider"} onChange={(e) => assignRider(o.id, e.target.value)} style={{ padding: 6, borderRadius: 8, border: "1px solid #cbd5e1" }}>
<option>Raju Rider</option>
<option>Amit Express</option>
<option>Sonu Delivery</option>
</select>
<button style={btn} onClick={() => setStatus(o.id, "Out for Delivery")}>Out for Delivery</button>
<button style={primaryBtn} onClick={() => setStatus(o.id, "Delivered")}>Mark Delivered</button>
</div>
</div>
))}
</div>
)}
{portal === "seller" && (
<div style={{ display: "grid", gap: 12 }}>
<form onSubmit={addProduct} style={{ ...card, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8 }}>
<input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New product name" required style={{ padding: 8, borderRadius: 8, border: "1px solid #cbd5e1" }} />
<input value={newPrice} onChange={(e) => setNewPrice(e.target.value)} placeholder="Price" type="number" style={{ padding: 8, borderRadius: 8, border: "1px solid #cbd5e1" }} />
<input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="Category" style={{ padding: 8, borderRadius: 8, border: "1px solid #cbd5e1" }} />
<input value={newStock} onChange={(e) => setNewStock(e.target.value)} placeholder="Stock" type="number" style={{ padding: 8, borderRadius: 8, border: "1px solid #cbd5e1" }} />
<button type="submit" style={primaryBtn}>+ Add Product</button>
</form>
{products.map((p) => (
<div key={p.id} style={{ ...card, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
<div>
<strong>{p.name}</strong> — Rs.{p.price} • Stock: <strong>{p.stock}</strong>
{p.stock <= 5 && <span style={{ marginLeft: 8, color: "#b45309", fontWeight: 700 }}>Low Stock</span>}
</div>
<button style={btn} onClick={() => setProducts((prev) => prev.map((x) => (x.id === p.id ? { ...x, stock: x.stock + 5 } : x)))}>+5 Restock</button>
</div>
))}
{orders.map((o) => (
<div key={o.id} style={{ ...card, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
<div><strong>{o.id}</strong> — {o.status} ({o.items.map((x) => x.product.name + " x" + x.qty).join(", ")})</div>
<button style={btn} onClick={() => setStatus(o.id, "Packed")}>Pack Order</button>
</div>
))}
</div>
)}
{portal === "admin" && (
<div style={{ ...card, display: "grid", gap: 10 }}>
<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 }}>
<div style={card}><small>Total Orders</small><div style={{ fontSize: 22, fontWeight: 700 }}>{orders.length}</div></div>
<div style={card}><small>Gross Revenue</small><div style={{ fontSize: 22, fontWeight: 700 }}>Rs.{revenue}</div></div>
<div style={card}><small>Delivered</small><div style={{ fontSize: 22, fontWeight: 700 }}>{orders.filter((o) => o.status === "Delivered").length}</div></div>
</div>
<div style={{ fontSize: 13, color: "#475569" }}>Worker: {WORKER_URL}</div>
<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
<button style={primaryBtn} onClick={exportCsv}>Export Orders CSV</button>
            <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
              <strong>Auto Rules & Alerts Log</strong>
              <div style={{ fontSize: 13, color: "#334155" }}>true {products.filter((x) => x.stock <= 5).map((x) => x.name).join(", ") || "None"}</div>
              <div style={{ fontSize: 13, color: "#334155" }}>Flagged orders: {orders.filter((x) => !/^d{6}$/.test(x.pincode)).length}</div>
              <div style={{ fontSize: 13, color: "#334155" }}>Avg rating: {(orders.filter((x) => x.rating).reduce((a, x) => a + (x.rating?.itemStars || 0), 0) / Math.max(1, orders.filter((x) => x.rating).length)).toFixed(1)}</div>
            </div>
<button style={btn} onClick={() => { setProducts(INIT_PRODUCTS); setOrders(SEED_ORDERS); notify("Demo data reset"); }}>Reset Demo Data</button>
</div>
</div>
)}
</div>
</div>
      </>
);
}
ReactDOM.createRoot(document.getElementById("root")!).render(
<React.StrictMode><App /></React.StrictMode>
);

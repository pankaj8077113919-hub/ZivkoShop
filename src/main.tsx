import React, { useEffect, useMemo, useState } from "react";
import ReactDOM from "react-dom/client";
type Product = { id: string; name: string; price: number; category: string; stock: number; area: string };
type Order = {
id: string;
items: { product: Product; qty: number }[];
customer: string;
contact: string;
address: string;
pincode: string;
status: "Pending" | "Packed" | "Out for Delivery" | "Delivered";
rating?: { itemStars: number; riderStars: number; note: string };
};
const WORKER_URL = "https://zivkoshop-email.pankaj8077113919.workers.dev";
const STORAGE_ORDERS_KEY = "zivkoshop_orders_v1";
const STORAGE_PRODUCTS_KEY = "zivkoshop_products_v1";
const INITIAL_PRODUCTS: Product[] = [
{ id: "p1", name: "Zivko Classic Tee", price: 499, category: "Apparel", stock: 12, area: "201001" },
{ id: "p2", name: "Zivko Daily Mug", price: 299, category: "Home", stock: 4, area: "302001" },
{ id: "p3", name: "Zivko Tote Bag", price: 599, category: "Accessories", stock: 3, area: "201001" },
];
const SEED_ORDERS: Order[] = [
{
id: "ZVK-100101",
items: [{ product: INITIAL_PRODUCTS[1], qty: 1 }],
customer: "Demo Buyer",
contact: "demo@zivko.shop",
address: "Civil Lines, Kasganj",
pincode: "207123",
status: "Pending",
},
];
function sendAlert(orderId: string, summary: string) {
fetch(WORKER_URL, {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ orderId, summary }),
}).catch(() => {});
}
function loadJson<T>(key: string, fallback: T): T {
try {
const raw = localStorage.getItem(key);
return raw ? (JSON.parse(raw) as T) : fallback;
} catch {
return fallback;
}
}
function App() {
const [portal, setPortal] = useState<"shop" | "orders" | "delivery" | "seller" | "admin">("shop");
const [products, setProducts] = useState<Product[]>(() => loadJson(STORAGE_PRODUCTS_KEY, INITIAL_PRODUCTS));
const [cart, setCart] = useState<Record<string, number>>({});
const [orders, setOrders] = useState<Order[]>(() => loadJson(STORAGE_ORDERS_KEY, SEED_ORDERS));
const [name, setName] = useState("");
const [contact, setContact] = useState("");
const [address, setAddress] = useState("");
const [pincode, setPincode] = useState("");
const [statusMsg, setStatusMsg] = useState("");
useEffect(() => {
try {
localStorage.setItem(STORAGE_ORDERS_KEY, JSON.stringify(orders));
} catch {}
}, [orders]);
useEffect(() => {
try {
localStorage.setItem(STORAGE_PRODUCTS_KEY, JSON.stringify(products));
} catch {}
}, [products]);
const cartItems = useMemo(
() => products.filter((p) => (cart[p.id] || 0) > 0).map((product) => ({ product, qty: cart[product.id] })),
[products, cart]
);
const total = cartItems.reduce((sum, x) => sum + x.product.price * x.qty, 0);
const lowStock = products.filter((p) => p.stock <= 5);
const addToCart = (id: string) => setCart((prev) => ({ ...prev, [id]: (prev[id] || 0) + 1 }));
const placeOrder = (e: React.FormEvent) => {
e.preventDefault();
if (!cartItems.length) return setStatusMsg("Cart खाली है");
const orderId = "ZVK-" + Date.now().toString().slice(-6);
const itemsText = cartItems.map((x) => x.product.name + " x" + x.qty).join(", ");
const summary = name + " (" + contact + ") | " + itemsText + " | Rs." + total + " | PIN:" + pincode;
const newOrder: Order = {
id: orderId,
items: cartItems,
customer: name,
contact,
address,
pincode,
status: "Pending",
};
setOrders((prev) => [newOrder, ...prev]);
setProducts((prev) =>
prev.map((p) => {
const used = cart[p.id] || 0;
return used ? { ...p, stock: Math.max(0, p.stock - used) } : p;
})
);
setCart({});
sendAlert(orderId, summary);
setStatusMsg("Order " + orderId + " placed & alert sent");
};
const setOrderStatus = (id: string, status: Order["status"]) =>
setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, status } : o)));
const saveRating = (id: string, itemStars: number, riderStars: number, note: string) =>
setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, rating: { itemStars, riderStars, note } } : o)));
const restockProduct = (id: string) =>
setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, stock: p.stock + 5 } : p)));
const resetDemoData = () => {
setProducts(INITIAL_PRODUCTS);
setOrders(SEED_ORDERS);
setStatusMsg("Demo data reset");
};
return (
<div style={{ maxWidth: 880, margin: "0 auto", padding: 16, fontFamily: "system-ui, sans-serif" }}>
<header style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
<h1 style={{ margin: 0 }}>ZivkoShop</h1>
<nav style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
{(["shop", "orders", "delivery", "seller", "admin"] as const).map((tab) => (
<button key={tab} onClick={() => setPortal(tab)} style={{ padding: "6px 10px", fontWeight: portal === tab ? 700 : 400 }}>
{tab.toUpperCase()}
</button>
))}
</nav>
</header>
{portal === "shop" && (
<div style={{ display: "grid", gap: 16 }}>
<section style={{ display: "grid", gap: 10 }}>
{products.map((p) => (
<div key={p.id} style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
<div>
<strong>{p.name}</strong> - Rs.{p.price} <small>({p.category} | Stock: {p.stock})</small>
</div>
<button onClick={() => addToCart(p.id)} disabled={p.stock <= 0}>
Add to Cart ({cart[p.id] || 0})
</button>
</div>
))}
</section>
<form onSubmit={placeOrder} style={{ display: "grid", gap: 10, border: "1px solid #ccc", borderRadius: 8, padding: 14 }}>
<h2 style={{ margin: 0 }}>Checkout - Total Rs.{total}</h2>
<input value={name} onChange={(e) => setName(e.target.value)} placeholder="नाम" required />
<input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="ईमेल या फ़ोन" required />
<input value={pincode} onChange={(e) => setPincode(e.target.value)} placeholder="PIN Code (6 digit)" required />
<textarea value={address} onChange={(e) => setAddress(e.target.value)} placeholder="पता / नोट" rows={2} required />
{pincode && !/^d{6}$/.test(pincode) && <small style={{ color: "#b45309" }}>6-digit PIN डालें</small>}
<button type="submit">Place Order</button>
{statusMsg && <strong>{statusMsg}</strong>}
</form>
</div>
)}
{portal === "orders" && (
<div style={{ display: "grid", gap: 10 }}>
{!orders.length && <p>अभी कोई ऑर्डर नहीं है।</p>}
{orders.map((o) => (
<div key={o.id} style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12 }}>
<strong>{o.id}</strong> - {o.status} - {o.customer} (PIN {o.pincode})
<div>Items: {o.items.map((x) => x.product.name + " x" + x.qty).join(", ")}</div>
{o.status === "Delivered" && !o.rating && (
<div style={{ marginTop: 8 }}>
<button onClick={() => saveRating(o.id, 5, 5, "Fast delivery")}>Rate 5* Item & Delivery</button>
</div>
)}
{o.rating && <div>Rating: Item {o.rating.itemStars}, Rider {o.rating.riderStars} ({o.rating.note})</div>}
</div>
))}
</div>
)}
{portal === "delivery" && (
<div style={{ display: "grid", gap: 10 }}>
{!orders.length && <p>डिलीवरी के लिए कोई ऑर्डर नहीं है।</p>}
{[...orders].sort((a, b) => a.pincode.localeCompare(b.pincode)).map((o) => (
<div key={o.id} style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12 }}>
<strong>PIN {o.pincode}</strong> | {o.id} | {o.address} | <span>{o.status}</span>
<div style={{ marginTop: 6, display: "flex", gap: 6, flexWrap: "wrap" }}>
<button onClick={() => setOrderStatus(o.id, "Out for Delivery")}>Out for Delivery</button>
<button onClick={() => setOrderStatus(o.id, "Delivered")}>Mark Delivered</button>
</div>
</div>
))}
</div>
)}
{portal === "seller" && (
<div style={{ display: "grid", gap: 10 }}>
<div><strong>Low Stock Alerts:</strong> {lowStock.map((p) => p.name + " (" + p.stock + ")").join(", ") || "None"}</div>
{products.map((p) => (
<div key={p.id} style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
<div><strong>{p.name}</strong> — Stock: {p.stock}</div>
<button onClick={() => restockProduct(p.id)}>+5 Restock</button>
</div>
))}
{orders.map((o) => (
<div key={o.id} style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12 }}>
{o.id} - {o.status} <button onClick={() => setOrderStatus(o.id, "Packed")}>Pack Order</button>
</div>
))}
</div>
)}
{portal === "admin" && (
<div style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12, display: "grid", gap: 6 }}>
<div>Total Orders: {orders.length}</div>
<div>Packed: {orders.filter((o) => o.status === "Packed").length}</div>
<div>Out for Delivery: {orders.filter((o) => o.status === "Out for Delivery").length}</div>
<div>Delivered: {orders.filter((o) => o.status === "Delivered").length}</div>
<div>Worker Endpoint: {WORKER_URL}</div>
<button onClick={resetDemoData} style={{ width: "fit-content", marginTop: 6 }}>Reset Demo Data</button>
</div>
)}
</div>
);
}
ReactDOM.createRoot(document.getElementById("root")!).render(
<React.StrictMode>
<App />
</React.StrictMode>
);

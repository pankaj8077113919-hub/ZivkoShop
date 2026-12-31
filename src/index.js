const json = (data, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });

const corsHeaders = (request, env) => {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowOrigin = allowed.includes(origin) ? origin : allowed[0] || "*";
  return {
    "access-control-allow-origin": allowOrigin,
    "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
    "access-control-allow-headers": "content-type,authorization",
    "vary": "Origin",
  };
};

async function ensureSchema(db) {
  if (!db) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS wallets (
      email TEXT PRIMARY KEY,
      balance REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS wallet_ledger (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      delta REAL NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_email TEXT,
      status TEXT NOT NULL DEFAULT 'PLACED',
      rider_id TEXT,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS refunds (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      user_email TEXT NOT NULL,
      amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`),
  ]);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname.startsWith("/api/")) {
      const db = env.DB;
      if (!db) {
        return json({ error: "D1 binding DB is not configured" }, 500, cors);
      }
      await ensureSchema(db);

      try {
        // /api/wallet
        if (url.pathname === "/api/wallet") {
          if (request.method === "GET") {
            const email = (url.searchParams.get("email") || "").trim().toLowerCase();
            if (!email) return json({ error: "email is required" }, 400, cors);
            const wallet =
              (await db.prepare("SELECT * FROM wallets WHERE email = ?").bind(email).first()) || {
                email,
                balance: 0,
              };
            const ledgerRes = await db
              .prepare("SELECT * FROM wallet_ledger WHERE email = ? ORDER BY created_at DESC LIMIT 50")
              .bind(email)
              .all();
            return json({ wallet, ledger: ledgerRes.results || [] }, 200, cors);
          }

          if (request.method === "POST") {
            const body = await request.json();
            const email = String(body.email || "").trim().toLowerCase();
            const delta = Number(body.delta);
            const reason = String(body.reason || "wallet_update");
            if (!email || !Number.isFinite(delta)) {
              return json({ error: "email and numeric delta are required" }, 400, cors);
            }
            const now = new Date().toISOString();
            const id = `wl_${crypto.randomUUID()}`;
            await db.batch([
              db
                .prepare(
                  `INSERT INTO wallets (email, balance, updated_at) VALUES (?, ?, ?)
                   ON CONFLICT(email) DO UPDATE SET balance = wallets.balance + excluded.balance, updated_at = excluded.updated_at`
                )
                .bind(email, delta, now),
              db
                .prepare("INSERT INTO wallet_ledger (id, email, delta, reason, created_at) VALUES (?, ?, ?, ?, ?)")
                .bind(id, email, delta, reason, now),
            ]);
            const wallet = await db.prepare("SELECT * FROM wallets WHERE email = ?").bind(email).first();
            return json({ ok: true, wallet, ledgerId: id }, 200, cors);
          }
        }

        // /api/orders
        if (url.pathname === "/api/orders") {
          if (request.method === "GET") {
            const email = (url.searchParams.get("email") || "").trim().toLowerCase();
            const rows = email
              ? await db
                  .prepare("SELECT * FROM orders WHERE lower(user_email) = ? ORDER BY created_at DESC")
                  .bind(email)
                  .all()
              : await db.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 200").all();
            const orders = (rows.results || []).map((r) => ({
              ...r,
              payload: safeJson(r.payload_json),
            }));
            return json({ orders }, 200, cors);
          }

          if (request.method === "POST") {
            const body = await request.json();
            const id = String(body.id || `ord_${crypto.randomUUID()}`);
            const userEmail = String(body.user_email || body.email || "").trim().toLowerCase();
            const status = String(body.status || "PLACED");
            const riderId = body.rider_id ? String(body.rider_id) : null;
            const now = new Date().toISOString();
            await db
              .prepare(
                `INSERT INTO orders (id, user_email, status, rider_id, payload_json, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET status = excluded.status, rider_id = COALESCE(excluded.rider_id, orders.rider_id), payload_json = excluded.payload_json, updated_at = excluded.updated_at`
              )
              .bind(id, userEmail, status, riderId, JSON.stringify(body), now, now)
              .run();
            return json({ ok: true, id, status, rider_id: riderId }, 201, cors);
          }

          if (request.method === "PATCH") {
            const body = await request.json();
            const id = String(body.id || "");
            if (!id) return json({ error: "id is required" }, 400, cors);
            const existing = await db.prepare("SELECT * FROM orders WHERE id = ?").bind(id).first();
            if (!existing) return json({ error: "order not found" }, 404, cors);
            const status = body.status ? String(body.status) : existing.status;
            const riderId = body.rider_id !== undefined ? body.rider_id : existing.rider_id;
            const now = new Date().toISOString();
            await db
              .prepare("UPDATE orders SET status = ?, rider_id = ?, updated_at = ? WHERE id = ?")
              .bind(status, riderId, now, id)
              .run();
            return json({ ok: true, id, status, rider_id: riderId }, 200, cors);
          }
        }

        // /api/refunds
        if (url.pathname === "/api/refunds") {
          if (request.method === "GET") {
            const rows = await db.prepare("SELECT * FROM refunds ORDER BY created_at DESC LIMIT 200").all();
            return json({ refunds: rows.results || [] }, 200, cors);
          }

          if (request.method === "POST") {
            const body = await request.json();
            const id = String(body.id || `ref_${crypto.randomUUID()}`);
            const orderId = String(body.order_id || "");
            const userEmail = String(body.user_email || body.email || "").trim().toLowerCase();
            const amount = Number(body.amount || 0);
            const reason = String(body.reason || "");
            if (!orderId || !userEmail || !(amount > 0)) {
              return json({ error: "order_id, user_email, and positive amount are required" }, 400, cors);
            }
            const now = new Date().toISOString();
            await db
              .prepare(
                "INSERT INTO refunds (id, order_id, user_email, amount, status, reason, created_at, updated_at) VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?)"
              )
              .bind(id, orderId, userEmail, amount, reason, now, now)
              .run();
            return json({ ok: true, id, status: "PENDING" }, 201, cors);
          }

          if (request.method === "PATCH") {
            const body = await request.json();
            const id = String(body.id || "");
            const status = String(body.status || "").toUpperCase();
            if (!id || !status) return json({ error: "id and status are required" }, 400, cors);
            const refund = await db.prepare("SELECT * FROM refunds WHERE id = ?").bind(id).first();
            if (!refund) return json({ error: "refund not found" }, 404, cors);
            const now = new Date().toISOString();

            if (status === "APPROVED" && refund.status !== "APPROVED") {
              const ledgerId = `wl_ref_${crypto.randomUUID()}`;
              await db.batch([
                db.prepare("UPDATE refunds SET status = 'APPROVED', updated_at = ? WHERE id = ?").bind(now, id),
                db
                  .prepare(
                    `INSERT INTO wallets (email, balance, updated_at) VALUES (?, ?, ?)
                     ON CONFLICT(email) DO UPDATE SET balance = wallets.balance + excluded.balance, updated_at = excluded.updated_at`
                  )
                  .bind(refund.user_email, refund.amount, now),
                db
                  .prepare("INSERT INTO wallet_ledger (id, email, delta, reason, created_at) VALUES (?, ?, ?, ?, ?)")
                  .bind(ledgerId, refund.user_email, refund.amount, `refund:${id}`, now),
              ]);
              return json({ ok: true, id, status: "APPROVED", credited: refund.amount }, 200, cors);
            }

            await db.prepare("UPDATE refunds SET status = ?, updated_at = ? WHERE id = ?").bind(status, now, id).run();
            return json({ ok: true, id, status }, 200, cors);
          }
        }

        if (url.pathname === "/api/catalog" && request.method === "GET") {
          return json({ products: [], serverTime: new Date().toISOString() }, 200, cors);
        }
        if (url.pathname === "/api/festivals" && request.method === "GET") {
          return json({ festivals: [], activeFestival: null, festivalKillSwitch: false, serverTime: new Date().toISOString() }, 200, cors);
        }
        if (url.pathname === "/api/campaigns" && request.method === "GET") {
          return json({ campaigns: [] }, 200, cors);
        }
        if (url.pathname === "/api/videos" && request.method === "GET") {
          return json({ videos: [], hasMore: false }, 200, cors);
        }
        if (url.pathname === "/api/help-config" && request.method === "GET") {
          return json({}, 200, cors);
        }
        if (url.pathname === "/api/serviceable-pincodes" && request.method === "GET") {
          return json({ serviceablePincodes: [] }, 200, cors);
        }
        if (url.pathname === "/api/linked-apps/heartbeat" && request.method === "POST") {
          return json({ ok: true }, 200, cors);
        }
        if (url.pathname === "/api/auth/me" && request.method === "GET") {
          return json({ error: "Unauthorized" }, 401, cors);
        }
        return json({ error: "Not found" }, 404, cors);
      } catch (err) {
        return json({ error: err?.message || "Internal error" }, 500, cors);
      }
    }

    // Static assets + SPA fallback
    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) return assetRes;
      if (request.method === "GET" && (request.headers.get("accept") || "").includes("text/html")) {
        return env.ASSETS.fetch(new Request(new URL("/index.html", request.url), request));
      }
      return assetRes;
    }

    return new Response("ZivkoShop Worker active", { status: 200 });
  },
};

function safeJson(str) {
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

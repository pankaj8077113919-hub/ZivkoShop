export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/gate-verify") {
      const orderId = (url.searchParams.get("order") || "").trim();
      if (!orderId) {
        return Response.json({ ok: false, verified: false, error: "order required" }, { status: 400 });
      }
      let verified = false;
      let paymentStatus = "unknown";
      let status = "unknown";
      try {
        if (env && env.ZIVKO_KV) {
          const raw = await env.ZIVKO_KV.get("order:" + orderId);
          if (raw) {
            const parsed = JSON.parse(raw);
            paymentStatus = String(parsed.paymentStatus || parsed.payment_status || "").toLowerCase();
            status = String(parsed.status || "");
            verified = paymentStatus === "paid";
          }
        }
      } catch {}
      if (!verified && env && env.DB) {
        try {
          const row = await env.DB.prepare("SELECT status, payment_status FROM orders WHERE id = ? LIMIT 1").bind(orderId).first();
          if (row) {
            paymentStatus = String(row.payment_status || "").toLowerCase();
            status = String(row.status || "");
            verified = paymentStatus === "paid";
          }
        } catch {}
      }
      return Response.json({
        ok: true,
        orderId,
        verified,
        paymentStatus,
        status,
        checkedAt: new Date().toISOString()
      });
    }
        if (request.method === "POST" && url.pathname === "/api/order-sync") {
      const body = await request.json().catch(() => null);
      const orderId = String(body?.orderId || "").trim();
      if (!orderId) {
        return Response.json({ ok: false, error: "orderId required" }, { status: 400 });
      }
      const paymentStatus = String(body?.paymentStatus || body?.payment_status || "pending").toLowerCase();
      const status = String(body?.status || "confirmed");
      const record = { orderId, paymentStatus, status, updatedAt: new Date().toISOString() };
      let d1Saved = false;
      let kvSaved = false;
      let d1Error = null;
      if (env?.DB) {
        try {
          await env.DB.prepare(
            "INSERT INTO orders (id, status, payment_status, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET status = excluded.status, payment_status = excluded.payment_status, updated_at = excluded.updated_at"
          ).bind(orderId, status, paymentStatus, record.updatedAt).run();
          d1Saved = true;
        } catch (err) {
          d1Error = String(err?.message || err);
        }
      }
      if (env?.ZIVKO_KV) {
        try {
          await env.ZIVKO_KV.put(`order:${orderId}`, JSON.stringify(record));
          kvSaved = true;
        } catch (_) {}
      }
      return Response.json({ ok: d1Saved || kvSaved, record, d1Saved, kvSaved, d1Error }, { status: d1Saved || kvSaved ? 200 : 500 });

      if (env && env.ZIVKO_KV) {
        await env.ZIVKO_KV.put("order:" + orderId, JSON.stringify(record));
      }
      if (env && env.DB) {
        await env.DB.prepare(
          "INSERT INTO orders (id, status, payment_status, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, payment_status = excluded.payment_status, updated_at = excluded.updated_at"
        ).bind(orderId, status, paymentStatus, record.updatedAt).run();
      }
      return Response.json({ ok: true, ...record });
    }
    if (url.pathname === "/api/health") {
      return Response.json({
        ok: true,
        app: "zivkoshop",
        hasDb: Boolean(env && env.DB),
        hasKv: Boolean(env && env.ZIVKO_KV)
      });
    }
    if (env && env.ASSETS && typeof env.ASSETS.fetch === "function") {
      return env.ASSETS.fetch(request);
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  }
};

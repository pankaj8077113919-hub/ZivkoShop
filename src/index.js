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
      try {
        const body = await request.json().catch(() => null);
        const orderId = String(body?.orderId || "").trim();
        if (!orderId) {
          return Response.json({ ok: false, error: "orderId required" }, { status: 400 });
        }
        const paymentStatus = String(body?.paymentStatus || body?.payment_status || "pending").toLowerCase();
        const status = String(body?.status || "confirmed");
        const email = String(body?.email || body?.customerEmail || "").trim();
        const itemsJson = typeof body?.itemsJson === "string" && body.itemsJson.trim() ? body.itemsJson.trim() : (Array.isArray(body?.items) ? JSON.stringify(body.items) : "[]");
        const rawTotal = Number(body?.total ?? body?.amount ?? 0);
        const total = Number.isFinite(rawTotal) ? rawTotal : 0;
        const nowIso = new Date().toISOString();
        const createdAt = String(body?.createdAt || body?.created_at || nowIso).trim() || nowIso;
        const record = { orderId, paymentStatus, status, updatedAt: nowIso };
        let d1Saved = false;
        let kvSaved = false;
        let d1Error = null;
        let kvError = null;
        if (env?.DB) {
          try {
            await env.DB.prepare(
              "INSERT INTO orders (id, email, items_json, total, status, payment_status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT(id) DO UPDATE SET email = CASE WHEN excluded.email != '' THEN excluded.email ELSE orders.email END, items_json = CASE WHEN excluded.items_json != '[]' THEN excluded.items_json ELSE orders.items_json END, total = CASE WHEN excluded.total > 0 THEN excluded.total ELSE orders.total END, status = excluded.status, payment_status = excluded.payment_status, updated_at = excluded.updated_at"
            ).bind(orderId, email, itemsJson, total, status, paymentStatus, createdAt, record.updatedAt).run();
            d1Saved = true;
          } catch (err) {
            d1Error = String(err?.message || err);
          }
        }
        if (env?.ZIVKO_KV) {
          try {
            await env.ZIVKO_KV.put(`order:${orderId}`, JSON.stringify(record));
            kvSaved = true;
          } catch (err) {
            kvError = String(err?.message || err);
          }
        }
        return Response.json(
          { ok: d1Saved || kvSaved, record, d1Saved, kvSaved, d1Error, kvError },
          { status: d1Saved || kvSaved ? 200 : 500 }
        );
      } catch (err) {
        return Response.json({ ok: false, error: String(err?.message || err) }, { status: 500 });
      }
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

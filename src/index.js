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

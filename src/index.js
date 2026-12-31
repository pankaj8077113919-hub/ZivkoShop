export default {
  async fetch(request, env) {
    const url = new URL(request.url);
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

export interface Env {
  ASSETS: { fetch: (req: Request) => Promise<Response> };
  DB: D1Database;
  ZIVKO_KV: KVNamespace;
  APP_URL?: string;
  ALLOWED_ORIGINS?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return Response.json({
        ok: true,
        app: "zivkoshop",
        hasDb: Boolean(env.DB),
        hasKv: Boolean(env.ZIVKO_KV),
      });
    }
    const res = await env.ASSETS.fetch(request);
    if (res.status !== 404 || url.pathname.startsWith("/assets/")) return res;
    return env.ASSETS.fetch(new Request(new URL("/index.html", url.origin).toString(), request));
  },
};

import { serve } from "@hono/node-server";
import { Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { env } from "./env.js";
import { verifyBearer, type Claims } from "./auth.js";

type Variables = { claims: Claims };
const app = new Hono<{ Variables: Variables }>();

app.use("*", cors());

app.get("/healthz", (c) => c.text("ok"));
app.get("/api/healthz", (c) => c.text("ok"));

const requireAuth: MiddlewareHandler<{ Variables: Variables }> = async (c, next) => {
  try {
    const claims = await verifyBearer(c.req.header("Authorization"));
    c.set("claims", claims);
    await next();
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : "unauthorized" }, 401);
  }
};

app.use("/api/me", requireAuth);
app.get("/api/me", (c) => {
  const claims = c.get("claims");
  return c.json({
    sub: claims.sub,
    preferred_username: claims.preferred_username,
    email: claims.email,
  });
});

serve({ fetch: app.fetch, port: env.port }, (info) => {
  console.log(`api listening on :${info.port} (issuer ${env.keycloakIssuer})`);
});

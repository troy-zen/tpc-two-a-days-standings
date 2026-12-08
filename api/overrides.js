/**
 * Vercel Serverless Function: /api/overrides
 * Persists CQ & Wayne's Calendar edits using either:
 *   1) REDIS_URL (Redis Cloud / Marketplace 30MB free tier) via official 'redis' client, OR
 *   2) KV_REST_API_URL / UPSTASH_REDIS_REST_URL via REST API,
 *   with graceful 'local-only' fallback when no store env var is attached.
 */

const KV_KEY = "tpc_sc_calendar_overrides_v1";

async function restGet(url, token) {
  const res = await fetch(`${url}/get/${encodeURIComponent(KV_KEY)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`REST KV GET failed (${res.status})`);
  const data = await res.json();
  if (!data || data.result == null) return {};
  return typeof data.result === "string" ? JSON.parse(data.result) : data.result;
}

async function restSet(url, token, payload) {
  const res = await fetch(`${url}/set/${encodeURIComponent(KV_KEY)}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(JSON.stringify(payload)),
  });
  if (!res.ok) throw new Error(`REST KV SET failed (${res.status})`);
  return await res.json();
}

async function withRedisClient(redisUrl, fn) {
  const { createClient } = require("redis");
  const client = createClient({ url: redisUrl });
  client.on("error", () => {});
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.quit().catch(() => {});
  }
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  const redisUrl = process.env.REDIS_URL || process.env.KV_URL;
  const restUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const restToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

  try {
    if (req.method === "GET") {
      if (restUrl && restToken) {
        const overrides = await restGet(restUrl, restToken);
        return res.status(200).json({ ok: true, backend: "vercel-kv", overrides });
      }
      if (redisUrl) {
        const overrides = await withRedisClient(redisUrl, async (client) => {
          const raw = await client.get(KV_KEY);
          return raw ? JSON.parse(raw) : {};
        });
        return res.status(200).json({ ok: true, backend: "vercel-kv", overrides });
      }
      return res.status(200).json({ ok: true, backend: "local-only", overrides: {} });
    }

    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const overrides = body.overrides || {};
      if (restUrl && restToken) {
        await restSet(restUrl, restToken, overrides);
        return res.status(200).json({ ok: true, backend: "vercel-kv", saved: true });
      }
      if (redisUrl) {
        await withRedisClient(redisUrl, async (client) => {
          await client.set(KV_KEY, JSON.stringify(overrides));
        });
        return res.status(200).json({ ok: true, backend: "vercel-kv", saved: true });
      }
      return res.status(200).json({ ok: true, backend: "local-only", overrides });
    }

    return res.status(405).json({ ok: false, error: "Method not allowed" });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || "Server error" });
  }
};

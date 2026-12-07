/**
 * Vercel Serverless Function: /api/overrides
 * Persists CQ & Wayne's Verification Calendar edits (session overrides & group attendee overrides)
 * using Vercel KV / Upstash Redis REST API when configured, with graceful local fallback.
 */

const KV_KEY = "tpc_sc_calendar_overrides_v1";

async function kvGet(url, token) {
  const res = await fetch(`${url}/get/${encodeURIComponent(KV_KEY)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`KV GET failed (${res.status})`);
  const data = await res.json();
  if (!data || data.result == null) return {};
  return typeof data.result === "string" ? JSON.parse(data.result) : data.result;
}

async function kvSet(url, token, payload) {
  const res = await fetch(`${url}/set/${encodeURIComponent(KV_KEY)}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(JSON.stringify(payload)),
  });
  if (!res.ok) throw new Error(`KV SET failed (${res.status})`);
  return await res.json();
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  const kvUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const kvToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  const hasKv = Boolean(kvUrl && kvToken);

  try {
    if (req.method === "GET") {
      if (!hasKv) {
        return res.status(200).json({ ok: true, backend: "local-only", overrides: {} });
      }
      const overrides = await kvGet(kvUrl, kvToken);
      return res.status(200).json({ ok: true, backend: "vercel-kv", overrides });
    }

    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const overrides = body.overrides || {};
      if (!hasKv) {
        return res.status(200).json({ ok: true, backend: "local-only", overrides });
      }
      await kvSet(kvUrl, kvToken, overrides);
      return res.status(200).json({ ok: true, backend: "vercel-kv", saved: true });
    }

    return res.status(405).json({ ok: false, error: "Method not allowed" });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || "Server error" });
  }
};

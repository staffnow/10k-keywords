/*
 * Cloudflare Worker reference implementation.
 * Required bindings: DB (D1)
 * Required secrets: REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET, SESSION_SECRET
 * Required vars: FRONTEND_ORIGIN, FRONTEND_CALLBACK_URL, REDDIT_REDIRECT_URI
 *
 * Deploy only after Reddit has explicitly approved this commercial use case.
 */
const MIN_KARMA = 30;
const SESSION_TTL_SECONDS = 60 * 60;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers }
  });
}
function b64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromB64url(value) {
  const s = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(s + "=".repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
}
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
}
async function signSession(payload, secret) {
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  return `${body}.${b64url(await hmac(secret, body))}`;
}
async function verifySession(token, secret) {
  const [body, signature] = String(token || "").split(".");
  if (!body || !signature) return null;
  const expected = await hmac(secret, body);
  const supplied = fromB64url(signature);
  if (expected.length !== supplied.length || !expected.every((v, i) => v === supplied[i])) return null;
  const payload = JSON.parse(new TextDecoder().decode(fromB64url(body)));
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload;
}
function cors(env) {
  return {
    "access-control-allow-origin": env.FRONTEND_ORIGIN,
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "Authorization, Content-Type",
    "vary": "Origin"
  };
}
function safeReturnTo(value, env) {
  try {
    const u = new URL(value || env.FRONTEND_CALLBACK_URL);
    if (u.origin !== env.FRONTEND_ORIGIN) return env.FRONTEND_CALLBACK_URL;
    return u.toString();
  } catch { return env.FRONTEND_CALLBACK_URL; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });

    if (url.pathname === "/health") return json({ ok: true, service: "reddit-verification" });

    if (url.pathname === "/auth/reddit/start" && request.method === "GET") {
      const state = crypto.randomUUID();
      const now = Math.floor(Date.now() / 1000);
      const returnTo = safeReturnTo(url.searchParams.get("return_to"), env);
      await env.DB.prepare(
        "INSERT INTO reddit_oauth_states (state, return_to, created_at, expires_at) VALUES (?, ?, ?, ?)"
      ).bind(state, returnTo, now, now + 600).run();

      const authorize = new URL("https://www.reddit.com/api/v1/authorize");
      authorize.search = new URLSearchParams({
        client_id: env.REDDIT_CLIENT_ID,
        response_type: "code",
        state,
        redirect_uri: env.REDDIT_REDIRECT_URI,
        duration: "temporary",
        scope: "identity"
      }).toString();
      return Response.redirect(authorize.toString(), 302);
    }

    if (url.pathname === "/auth/reddit/callback" && request.method === "GET") {
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      const saved = state ? await env.DB.prepare(
        "SELECT return_to, expires_at FROM reddit_oauth_states WHERE state = ?"
      ).bind(state).first() : null;
      if (!saved || saved.expires_at < Math.floor(Date.now() / 1000) || !code) {
        return Response.redirect(`${env.FRONTEND_CALLBACK_URL}#reddit_error=state`, 302);
      }
      await env.DB.prepare("DELETE FROM reddit_oauth_states WHERE state = ?").bind(state).run();

      const basic = btoa(`${env.REDDIT_CLIENT_ID}:${env.REDDIT_CLIENT_SECRET}`);
      const tokenResponse = await fetch("https://www.reddit.com/api/v1/access_token", {
        method: "POST",
        headers: {
          Authorization: `Basic ${basic}`,
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "StaffNowKeywordEligibility/1.0"
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: env.REDDIT_REDIRECT_URI
        })
      });
      if (!tokenResponse.ok) {
        return Response.redirect(`${saved.return_to}#reddit_error=oauth`, 302);
      }
      const tokenData = await tokenResponse.json();
      const meResponse = await fetch("https://oauth.reddit.com/api/v1/me", {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          "User-Agent": "StaffNowKeywordEligibility/1.0"
        }
      });
      if (!meResponse.ok) return Response.redirect(`${saved.return_to}#reddit_error=profile`, 302);

      const me = await meResponse.json();
      const totalKarma = Number(me.total_karma);
      if (!me.id || !me.name || !Number.isFinite(totalKarma)) {
        return Response.redirect(`${saved.return_to}#reddit_error=profile`, 302);
      }
      const eligible = totalKarma >= MIN_KARMA ? 1 : 0;
      const now = Math.floor(Date.now() / 1000);
      await env.DB.prepare(`
        INSERT INTO reddit_verifications (reddit_user_id, reddit_username, total_karma, eligible, checked_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(reddit_user_id) DO UPDATE SET
          reddit_username=excluded.reddit_username,
          total_karma=excluded.total_karma,
          eligible=excluded.eligible,
          checked_at=excluded.checked_at
      `).bind(me.id, me.name, totalKarma, eligible, now).run();

      const session = await signSession({
        sub: me.id, username: me.name, karma: totalKarma,
        eligible: Boolean(eligible), exp: now + SESSION_TTL_SECONDS
      }, env.SESSION_SECRET);

      return Response.redirect(`${saved.return_to}#reddit_session=${encodeURIComponent(session)}`, 302);
    }

    if (url.pathname === "/api/verification/status" && request.method === "GET") {
      const auth = request.headers.get("Authorization") || "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      const session = await verifySession(token, env.SESSION_SECRET);
      if (!session) return json({ error: "Verification session expired. Please sign in again." }, 401, cors(env));

      const record = await env.DB.prepare(
        "SELECT reddit_username, total_karma, eligible, checked_at FROM reddit_verifications WHERE reddit_user_id = ?"
      ).bind(session.sub).first();
      if (!record) return json({ error: "Verification record not found." }, 404, cors(env));

      return json({
        status: record.eligible && record.total_karma >= MIN_KARMA ? "eligible" : "ineligible",
        username: record.reddit_username,
        totalKarma: record.total_karma,
        minimumKarma: MIN_KARMA,
        checkedAt: record.checked_at
      }, 200, cors(env));
    }

    return json({ error: "Not found" }, 404, cors(env));
  }
};

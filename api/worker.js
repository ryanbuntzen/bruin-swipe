// bSwipe accounts: email + password, one JSON blob of app state per account.
// The emails are collected on purpose: list them with
//   npx wrangler d1 execute bswipe --remote --command "SELECT u AS email, datetime(created/1000, 'unixepoch') AS joined FROM users"
// Deploy: cd api && npx wrangler deploy.  Schema: schema.sql (D1 "bswipe").

const ORIGINS = ["https://ryanbuntzen.github.io", "http://localhost:8000"];
const ITER = 100000;               // PBKDF2 rounds; 100k is the Workers WebCrypto ceiling
const MAX_FAILS = 5, LOCK_MS = 15 * 60 * 1000;
const MAX_DATA = 1 << 20;          // 1 MB of state per account

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const rand = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));

async function pbkdf2(pw, salt) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: ITER }, key, 256));
}
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function newSession(env, u) {
  const token = rand(32);
  await env.DB.prepare("INSERT INTO sessions (token_hash, u, created) VALUES (?, ?, ?)").bind(await sha(token), u, Date.now()).run();
  return token;
}
async function sessionUser(env, req) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get("Authorization") || "");
  if (!m) return null;
  const row = await env.DB.prepare("SELECT u FROM sessions WHERE token_hash = ?").bind(await sha(m[1])).first();
  return row ? row.u : null;
}

async function handle(req, env, path) {
  const json = (o, status = 200) => ({ o, status });

  if (req.method === "POST" && (path === "/signup" || path === "/login")) {
    const { u: rawU, p, data } = await req.json();
    const u = String(rawU || "").trim().toLowerCase();
    if (u.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u)) return json({ error: "Enter a valid email" }, 400);
    if (typeof p !== "string" || p.length < 8 || p.length > 200) return json({ error: "Password must be at least 8 characters" }, 400);

    if (path === "/signup") {
      if (await env.DB.prepare("SELECT 1 FROM users WHERE u = ?").bind(u).first()) return json({ error: "That email already has an account. Log in instead." }, 409);
      const body = data == null ? null : JSON.stringify(data);
      if (body && body.length > MAX_DATA) return json({ error: "Data too large" }, 413);
      const salt = rand(16);
      await env.DB.prepare("INSERT INTO users (u, salt, hash, data, updated, created) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(u, salt, await pbkdf2(p, salt), body, body ? Date.now() : 0, Date.now()).run();
      return json({ u, token: await newSession(env, u) });
    }

    const row = await env.DB.prepare("SELECT * FROM users WHERE u = ?").bind(u).first();
    if (row && row.locked_until > Date.now()) return json({ error: "Too many wrong passwords. Try again in 15 minutes." }, 429);
    if (!row || !same(await pbkdf2(p, row.salt), row.hash)) {
      if (row) {
        const fails = row.fails + 1;
        await env.DB.prepare("UPDATE users SET fails = ?, locked_until = ? WHERE u = ?")
          .bind(fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? Date.now() + LOCK_MS : 0, u).run();
      }
      return json({ error: "Wrong email or password" }, 401);
    }
    await env.DB.prepare("UPDATE users SET fails = 0, locked_until = 0 WHERE u = ?").bind(u).run();
    return json({ u, token: await newSession(env, u), data: row.data ? JSON.parse(row.data) : null, updated: row.updated });
  }

  const u = await sessionUser(env, req);
  if (!u) return json({ error: "Logged out" }, 401);

  if (req.method === "GET" && path === "/data") {
    const row = await env.DB.prepare("SELECT data, updated FROM users WHERE u = ?").bind(u).first();
    return json({ u, data: row.data ? JSON.parse(row.data) : null, updated: row.updated });
  }
  if (req.method === "PUT" && path === "/data") {
    const body = await req.text();
    if (body.length > MAX_DATA) return json({ error: "Data too large" }, 413);
    const { data, updated } = JSON.parse(body);
    if (!data || typeof updated !== "number") return json({ error: "Bad request" }, 400);
    await env.DB.prepare("UPDATE users SET data = ?, updated = ? WHERE u = ?").bind(JSON.stringify(data), updated, u).run();
    return json({ ok: true });
  }
  if (req.method === "POST" && path === "/logout") {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha(req.headers.get("Authorization").slice(7))).run();
    return json({ ok: true });
  }
  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin");
    const cors = {
      "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
      "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin",
    };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    let r;
    try {
      r = await handle(req, env, new URL(req.url).pathname);
    } catch (e) {
      console.error(e);
      r = { o: { error: "Server error: " + e.message }, status: 500 };
    }
    return new Response(JSON.stringify(r.o), { status: r.status, headers: { ...cors, "Content-Type": "application/json" } });
  },
};

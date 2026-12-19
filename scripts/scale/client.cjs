/** Signed-in HTTP client for the scale probes: real Supabase Auth cookies, loopback only. */
const assert = require("node:assert/strict");
const { createServerClient } = require("@supabase/ssr");

async function signedIn(config, base, email, password) {
  assert.equal(new URL(base).hostname, "127.0.0.1");
  const jar = new Map();
  const auth = createServerClient(config.API_URL, config.ANON_KEY, {
    cookies: { getAll: async () => [...jar].map(([name, value]) => ({ name, value })), setAll: async (rows) => rows.forEach(({ name, value }) => jar.set(name, value)) },
  });
  const r = await auth.auth.signInWithPassword({ email, password });
  if (r.error) throw Error(r.error.message);
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  async function call(path, init = {}) {
    const t = performance.now();
    const res = await fetch(base + path, { ...init, headers: { cookie: cookie(), origin: base, ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers || {}) } });
    const text = await res.text();
    const ms = Math.round(performance.now() - t);
    let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 300); }
    return { status: res.status, body, ms, bytes: text.length };
  }
  return {
    get: (path) => call(path),
    post: (path, body) => call(path, { method: "POST", body: JSON.stringify(body) }),
  };
}
module.exports = { signedIn };

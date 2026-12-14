/* Underlying Lab edge service (Cloudflare Worker, free plan).

   The site itself is static on GitHub Pages and prices in the browser. This Worker does the
   two things a static page cannot:
     POST /explain   Groq answers grounded in the engine output; the API key never reaches the browser.
     GET  /chart     Yahoo Finance daily history for a ticker the user adds by hand (CORS proxy, cached).
   Both are I/O-bound, so they fit the free plan's CPU budget. */
import { SYSTEM } from './prompt.js';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const SYMBOL = /^[A-Z0-9.^=-]{1,15}$/;
const CHART_TTL = 6 * 3600;

// Per-isolate request budget per client IP. Isolates are not shared, so this is a brake on a
// runaway client, not a hard quota; Groq's own free-tier limits are the backstop.
const BUDGET = { explain: [20, 600], chart: [60, 600] }; // [requests, seconds]
const seen = new Map();
function allowed(ip, kind) {
  const [limit, window] = BUDGET[kind];
  const now = Date.now() / 1000;
  const key = `${kind}:${ip}`;
  const hits = (seen.get(key) || []).filter((t) => now - t < window);
  if (hits.length >= limit) return false;
  hits.push(now);
  seen.set(key, hits);
  if (seen.size > 5000) seen.clear();
  return true;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allow = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = allow.includes(origin);
  return {
    ...(ok ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const json = (body, status, headers) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

async function explain(request, env, cors) {
  if (!env.GROQ_API_KEY) return json({ detail: 'The assistant is not configured on the edge service.' }, 503, cors);
  const raw = await request.text();
  if (raw.length > 80_000) return json({ detail: 'Context too large.' }, 413, cors);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ detail: 'Invalid JSON.' }, 400, cors); }
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (question.length < 3 || question.length > 600) return json({ detail: 'Ask a question of 3 to 600 characters.' }, 422, cors);
  if (!body.context || typeof body.context !== 'object') return json({ detail: 'Missing engine context.' }, 422, cors);

  const model = env.GROQ_MODEL || 'openai/gpt-oss-120b';
  const payload = {
    model,
    temperature: 0.2,
    max_tokens: 1400,
    messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `Engine output:\n${JSON.stringify(body.context)}\n\nQuestion (reply in its language): ${question}` },
    ],
  };
  if (model.startsWith('openai/gpt-oss')) payload.reasoning_effort = 'medium';
  const res = await fetch(GROQ_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    return json({ detail: `Groq API error ${res.status}: ${text.slice(0, 200)}` }, 502, cors);
  }
  const out = await res.json();
  return json({ answer: (out.choices?.[0]?.message?.content || '').trim(), model }, 200, cors);
}

async function chart(request, url, ctx, cors) {
  const symbol = (url.searchParams.get('symbol') || '').trim().toUpperCase();
  if (!SYMBOL.test(symbol)) return json({ detail: 'Invalid ticker.' }, 422, cors);
  const cache = caches.default;
  const key = new Request(`https://edge-cache.internal/chart/${symbol}`);
  let res = await cache.match(key);
  if (!res) {
    const upstream = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2y&interval=1d&events=div&includeAdjustedClose=true`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; UnderlyingLab/1.0)', Accept: 'application/json' },
    });
    const text = await upstream.text();
    res = new Response(text, { status: upstream.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${upstream.ok ? CHART_TTL : 60}` } });
    if (upstream.ok) ctx.waitUntil(cache.put(key, res.clone()));
  }
  return new Response(res.body, { status: res.status, headers: { 'Content-Type': 'application/json', ...cors } });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    try {
      if (url.pathname === '/explain' && request.method === 'POST') {
        if (!allowed(ip, 'explain')) return json({ detail: 'Too many questions: try again in a few minutes.' }, 429, cors);
        return await explain(request, env, cors);
      }
      if (url.pathname === '/chart' && request.method === 'GET') {
        if (!allowed(ip, 'chart')) return json({ detail: 'Too many lookups: try again in a few minutes.' }, 429, cors);
        return await chart(request, url, ctx, cors);
      }
      if (url.pathname === '/' || url.pathname === '/health') return json({ ok: true, service: 'underlying-lab-edge' }, 200, cors);
      return json({ detail: 'Not found' }, 404, cors);
    } catch (err) {
      return json({ detail: `Edge error: ${err.message}` }, 500, cors);
    }
  },
};

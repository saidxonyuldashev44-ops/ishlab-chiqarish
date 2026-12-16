'use strict';
require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const store = require('./db');

const app = express();
const PORT = +process.env.PORT || 3000;
const COL_RE = /^[a-z][a-z0-9_]{0,39}$/i;
const ID_RE = /^[^/\\]{1,200}$/;

app.disable('x-powered-by');
app.use(express.json({ limit: '20mb' }));

/* ---------- Ixtiyoriy parol (APP_USER / APP_PASSWORD) ---------- */
const USER = process.env.APP_USER, PASS = process.env.APP_PASSWORD;
if (USER && PASS) {
  const want = Buffer.from(`${USER}:${PASS}`);
  app.use((req, res, next) => {
    const h = req.headers.authorization || '';
    const got = Buffer.from(h.startsWith('Basic ') ? Buffer.from(h.slice(6), 'base64').toString() : '');
    if (got.length === want.length && crypto.timingSafeEqual(got, want)) return next();
    res.set('WWW-Authenticate', 'Basic realm="Ishlab chiqarish hisobi", charset="UTF-8"');
    res.status(401).send('Kirish uchun login va parol kerak');
  });
}

/* ---------- Real vaqt: Server-Sent Events ---------- */
const clients = new Set();
function broadcast(ev) {
  const line = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of clients) res.write(line);
}
app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  clients.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); clients.delete(res); });
});

/* ---------- Validatsiya ---------- */
function params(req, res) {
  const { col, id } = req.params;
  if (!COL_RE.test(col) || (id !== undefined && !ID_RE.test(id))) { res.status(400).json({ error: "Noto'g'ri yo'l" }); return null; }
  return { col, id };
}
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/* ---------- Hujjatlar API ---------- */
app.get('/api/c/:col', (req, res) => {
  const p = params(req, res); if (!p) return;
  res.json(store.list(p.col));
});
app.get('/api/d/:col/:id', (req, res) => {
  const p = params(req, res); if (!p) return;
  const data = store.get(p.col, p.id);
  if (data === null) return res.status(404).json({ exists: false });
  res.json({ exists: true, id: p.id, data });
});
app.put('/api/d/:col/:id', (req, res) => {
  const p = params(req, res); if (!p) return;
  if (!isObj(req.body)) return res.status(400).json({ error: "Ma'lumot obyekt bo'lishi kerak" });
  const { id: _ignore, ...data } = req.body;
  store.set(p.col, p.id, data);
  broadcast({ col: p.col, id: p.id, data });
  res.json({ ok: true });
});
app.patch('/api/d/:col/:id', (req, res) => {
  const p = params(req, res); if (!p) return;
  if (!isObj(req.body)) return res.status(400).json({ error: "Ma'lumot obyekt bo'lishi kerak" });
  const data = store.update(p.col, p.id, req.body);
  if (data === null) return res.status(404).json({ error: 'Topilmadi' });
  broadcast({ col: p.col, id: p.id, data });
  res.json({ ok: true });
});
app.delete('/api/d/:col/:id', (req, res) => {
  const p = params(req, res); if (!p) return;
  store.remove(p.col, p.id);
  broadcast({ col: p.col, id: p.id, data: null });
  res.json({ ok: true });
});
app.post('/api/lock/:col/:id', (req, res) => {
  const p = params(req, res); if (!p) return;
  const { holder, ttlMs } = req.body || {};
  if (!holder) return res.status(400).json({ error: 'holder kerak' });
  res.json({ acquired: store.acquire(p.col, p.id, String(holder), ttlMs) });
});

/* ---------- Zaxira nusxa ---------- */
app.get('/api/backup', (req, res) => {
  const name = `ishlab-zaxira-${new Date().toISOString().slice(0, 10)}.json`;
  res.set('Content-Disposition', `attachment; filename="${name}"`);
  res.json(store.exportAll());
});
app.post('/api/restore', (req, res) => {
  if (!isObj(req.body)) return res.status(400).json({ error: 'JSON obyekt kerak' });
  const n = store.importAll(req.body, { replace: req.query.replace === '1' });
  broadcast({ reload: true });
  res.json({ ok: true, imported: n });
});

/* ---------- Foydalanuvchi va AI ---------- */
app.get('/api/me', (req, res) => res.json({ canWrite: true, ai: !!process.env.ANTHROPIC_API_KEY }));

// AI tahlil: Anthropic Messages API orqali, javob matn oqimi sifatida qaytadi.
app.post('/api/ai', async (req, res) => {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(503).json({ error: "AI o'chirilgan: ANTHROPIC_API_KEY berilmagan" });
  const prompt = String((req.body && req.body.prompt) || '');
  if (!prompt) return res.status(400).json({ error: 'prompt kerak' });
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
        max_tokens: +process.env.ANTHROPIC_MAX_TOKENS || 4096,
        stream: true,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!r.ok || !r.body) return res.status(502).json({ error: `AI xatosi: ${r.status} ${await r.text()}` });
    res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    const dec = new TextDecoder();
    let buf = '';
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        try {
          const ev = JSON.parse(line.slice(5));
          if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') res.write(ev.delta.text);
        } catch { /* e'tiborsiz */ }
      }
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) res.status(502).json({ error: String(err.message || err) });
    else res.end();
  }
});

/* ---------- Statik fayllar ---------- */
app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

app.listen(PORT, () => {
  console.log(`Ishlab chiqarish hisobi: http://localhost:${PORT}`);
  console.log(`Baza fayli: ${store.file}`);
  if (USER && PASS) console.log('Parol himoyasi yoqilgan');
});

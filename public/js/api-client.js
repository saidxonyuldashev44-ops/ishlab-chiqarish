/*
 * Server bilan aloqa qatlami.
 * Ilova (app.js) asli Claude artifakti sifatida yozilgan va ma'lumotlarga
 * window.claude.use('db') orqali murojaat qiladi. Bu fayl o'sha interfeysni
 * Node.js + SQLite serverimizning REST API va real vaqt (SSE) oqimi bilan
 * almashtiradi, shuning uchun app.js deyarli o'zgarishsiz ishlaydi.
 */
(function () {
  'use strict';

  const api = async (method, url, body) => {
    const r = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!r.ok && r.status !== 404) throw new Error((await r.text()) || r.statusText);
    return r.status === 404 ? null : r.json();
  };
  const enc = encodeURIComponent;
  const newId = () => {
    const a = new Uint8Array(15); crypto.getRandomValues(a);
    return Array.from(a, (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('').slice(0, 20);
  };
  const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));

  /* ---------- Kesh va tinglovchilar ---------- */
  const cache = new Map();      // col -> Map(id -> data)
  const colSubs = new Map();    // col -> Set(cb)
  const docSubs = new Map();    // "col/id" -> Set(cb)

  const docSnap = (id, data) => ({ id, exists: data != null, data: () => clone(data) || undefined });
  const colSnap = (col) => {
    const m = cache.get(col) || new Map();
    const docs = [...m.entries()].map(([id, d]) => docSnap(id, d));
    return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
  };
  const emitCol = (col) => (colSubs.get(col) || []).forEach((cb) => { try { cb(colSnap(col)); } catch (e) { console.error(e); } });
  const emitDoc = (col, id) => {
    const m = cache.get(col);
    (docSubs.get(col + '/' + id) || []).forEach((cb) => { try { cb(docSnap(id, m ? m.get(id) : null)); } catch (e) { console.error(e); } });
  };

  async function loadCol(col) {
    const rows = await api('GET', '/api/c/' + enc(col));
    cache.set(col, new Map((rows || []).map((r) => [r.id, { ...r.data, __u: r.updatedAt }])));
    emitCol(col);
    for (const key of docSubs.keys()) if (key.startsWith(col + '/')) emitDoc(col, key.slice(col.length + 1));
  }
  const reloadAll = () => {
    const cols = new Set([...colSubs.keys(), ...[...docSubs.keys()].map((k) => k.split('/')[0])]);
    cols.forEach((c) => loadCol(c).catch(console.error));
  };

  /* ---------- Real vaqt oqimi ---------- */
  let es = null, everOpen = false;
  function connect() {
    if (es) return;
    es = new EventSource('/api/events');
    es.onopen = () => { if (everOpen) reloadAll(); everOpen = true; };
    es.onmessage = (m) => {
      let ev; try { ev = JSON.parse(m.data); } catch { return; }
      if (ev.reload) return reloadAll();
      applyLocal(ev.col, ev.id, ev.data);
    };
  }
  function applyLocal(col, id, data) {
    if (!cache.has(col)) cache.set(col, new Map());
    const m = cache.get(col);
    if (data == null) m.delete(id); else m.set(id, { ...data, __u: new Date().toISOString() });
    emitCol(col); emitDoc(col, id);
  }

  /* ---------- Firestore uslubidagi API ---------- */
  function docRef(col, id) {
    id = id || newId();
    const url = '/api/d/' + enc(col) + '/' + enc(id);
    return {
      id,
      path: col + '/' + id,
      async get() {
        const r = await api('GET', url);
        return docSnap(id, r && r.exists ? r.data : null);
      },
      async set(data) {
        const clean = clone(data) || {}; delete clean.id; delete clean.__u;
        await api('PUT', url, clean);
        applyLocal(col, id, clean);
      },
      async update(patch) {
        const r = await fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
        if (!r.ok) throw new Error(r.status === 404 ? 'Hujjat topilmadi' : await r.text());
        const m = cache.get(col);
        if (m && m.has(id)) applyLocal(col, id, { ...m.get(id), ...clone(patch) });
      },
      async delete() { await api('DELETE', url); applyLocal(col, id, null); },
      async acquire(opts) {
        return api('POST', '/api/lock/' + enc(col) + '/' + enc(id), opts || {});
      },
      onSnapshot(cb, onErr) {
        connect();
        const key = col + '/' + id;
        if (!docSubs.has(key)) docSubs.set(key, new Set());
        docSubs.get(key).add(cb);
        if (cache.has(col)) emitDoc(col, id);
        else loadCol(col).catch((e) => onErr && onErr(e));
        return () => docSubs.get(key).delete(cb);
      },
    };
  }
  function colRef(col) {
    return {
      id: col,
      doc: (id) => docRef(col, id),
      async add(data) { const r = docRef(col); await r.set(data); return r; },
      async get() { await loadCol(col); return colSnap(col); },
      onSnapshot(cb, onErr) {
        connect();
        if (!colSubs.has(col)) colSubs.set(col, new Set());
        colSubs.get(col).add(cb);
        if (cache.has(col)) cb(colSnap(col));
        else loadCol(col).catch((e) => onErr && onErr(e));
        return () => colSubs.get(col).delete(cb);
      },
    };
  }
  const dbApi = {
    collection: colRef,
    doc(path) { const i = String(path).indexOf('/'); return docRef(path.slice(0, i), path.slice(i + 1)); },
  };

  /* ---------- Fayl yuklab olish ---------- */
  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename || 'fayl'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      return { ok: true };
    },
  };

  /* ---------- AI (serverdagi ANTHROPIC_API_KEY orqali) ---------- */
  async function sample(prompt, opts) {
    opts = opts || {};
    const r = await fetch('/api/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'AI xatosi');
    const rd = r.body.getReader(), dec = new TextDecoder();
    let text = '';
    for (;;) {
      const { value, done } = await rd.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      if (opts.onText) opts.onText({ text });
    }
    return { text };
  }

  let me = null;
  const getMe = () => (me ||= fetch('/api/me').then((r) => r.json()).catch(() => ({ canWrite: true, ai: false })));

  window.claude = {
    async use(name) {
      switch (name) {
        case 'db': return dbApi;
        case 'downloads': return downloads;
        case 'user': { const m = await getMe(); return { can: async (p) => (p === 'data.write' ? m.canWrite !== false : true) }; }
        case 'sample': { const m = await getMe(); return m.ai ? sample : null; }
        default: return null;
      }
    },
  };
})();

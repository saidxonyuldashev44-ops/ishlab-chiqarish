'use strict';
// SQLite hujjat ombori: har bir yozuv (collection, id) juftligi bilan JSON ko'rinishida saqlanadi.
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'ishlab.db');
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS docs (
  collection TEXT NOT NULL,
  id         TEXT NOT NULL,
  data       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (collection, id)
);
CREATE TABLE IF NOT EXISTS locks (
  collection TEXT NOT NULL,
  id         TEXT NOT NULL,
  holder     TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (collection, id)
);
`);

const q = {
  list: db.prepare('SELECT id, data, updated_at FROM docs WHERE collection = ? ORDER BY created_at'),
  get: db.prepare('SELECT data FROM docs WHERE collection = ? AND id = ?'),
  upsert: db.prepare(`INSERT INTO docs (collection, id, data) VALUES (?, ?, ?)
    ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`),
  del: db.prepare('DELETE FROM docs WHERE collection = ? AND id = ?'),
  all: db.prepare('SELECT collection, id, data FROM docs ORDER BY collection, created_at'),
  lockGet: db.prepare('SELECT holder, expires_at FROM locks WHERE collection = ? AND id = ?'),
  lockSet: db.prepare(`INSERT INTO locks (collection, id, holder, expires_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(collection, id) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at`),
};

const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };

module.exports = {
  file: DB_FILE,
  list(col) { return q.list.all(col).map((r) => ({ id: r.id, data: parse(r.data), updatedAt: r.updated_at })); },
  get(col, id) { const r = q.get.get(col, id); return r ? parse(r.data) : null; },
  set(col, id, data) { q.upsert.run(col, id, JSON.stringify(data ?? {})); return data; },
  update(col, id, patch) {
    return db.transaction(() => {
      const cur = this.get(col, id);
      if (cur === null) return null;
      const next = { ...cur, ...patch };
      q.upsert.run(col, id, JSON.stringify(next));
      return next;
    })();
  },
  remove(col, id) { return q.del.run(col, id).changes > 0; },
  // Qisqa muddatli qulf (buyurtma raqamini band qilish uchun)
  acquire(col, id, holder, ttlMs) {
    return db.transaction(() => {
      const now = Date.now();
      const cur = q.lockGet.get(col, id);
      if (cur && cur.expires_at > now && cur.holder !== holder) return false;
      q.lockSet.run(col, id, holder, now + Math.max(1000, Math.min(+ttlMs || 15000, 600000)));
      return true;
    })();
  },
  exportAll() {
    const out = {};
    for (const r of q.all.all()) (out[r.collection] ||= {})[r.id] = parse(r.data);
    return out;
  },
  importAll(obj, { replace = false } = {}) {
    let n = 0;
    db.transaction(() => {
      if (replace) db.exec('DELETE FROM docs');
      const setTime = db.prepare('UPDATE docs SET updated_at = ? WHERE collection = ? AND id = ?');
      for (const [col, docs] of Object.entries(obj || {})) {
        const entries = Array.isArray(docs) ? docs.map((d) => [d.id, d]) : Object.entries(docs || {});
        for (const [id, data] of entries) {
          if (!id) continue;
          // _updatedAt: eksportdagi oxirgi o'zgartirilgan vaqt (saqlanadi, tartib buzilmasin)
          const { id: _drop, _updatedAt, ...rest } = data || {};
          q.upsert.run(col, String(id), JSON.stringify(rest));
          if (_updatedAt) setTime.run(String(_updatedAt), col, String(id));
          n++;
        }
      }
    })();
    return n;
  },
};

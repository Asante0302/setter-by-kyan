import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.js';

mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
export const db = new DatabaseSync(join(config.dataDir, 'setter.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS app (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, created_at INTEGER NOT NULL,
  slug TEXT UNIQUE NOT NULL, api_token_hash TEXT UNIQUE,
  profile TEXT NOT NULL DEFAULT '{}',           -- la fiche de l'entreprise
  zernio TEXT, ai_key TEXT,                      -- chiffrés
  whatsapp_id TEXT, whatsapp_name TEXT, calendar_id TEXT, calendar_name TEXT,
  templates TEXT NOT NULL DEFAULT '{}',
  live INTEGER NOT NULL DEFAULT 0, cursor TEXT, problem TEXT, tested INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth (state TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE, verifier TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT, note TEXT, source TEXT NOT NULL,
  consent_text TEXT NOT NULL, consent_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'new',             -- new, talking, booked, human, closed, stopped
  conversation_id TEXT, opened_at INTEGER, last_in_at INTEGER, last_out_at INTEGER,
  followups INTEGER NOT NULL DEFAULT 0, reply_due INTEGER, replies INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0,
  no_call INTEGER NOT NULL DEFAULT 0, call_reason TEXT, call_since INTEGER, called INTEGER NOT NULL DEFAULT 0,
  offered TEXT NOT NULL DEFAULT '[]',
  UNIQUE (account_id, phone)
);
CREATE INDEX IF NOT EXISTS leads_conv ON leads (account_id, conversation_id);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, lead_id INTEGER NOT NULL REFERENCES leads ON DELETE CASCADE,
  dir TEXT NOT NULL,                             -- in, out
  author TEXT NOT NULL,                          -- person, agent, human
  text TEXT NOT NULL, action TEXT, reason TEXT, at INTEGER NOT NULL,
  key TEXT UNIQUE, remote_id TEXT, status TEXT NOT NULL DEFAULT 'sent', payload TEXT, error TEXT, tries INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS messages_remote ON messages (lead_id, remote_id) WHERE remote_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  lead_id INTEGER NOT NULL REFERENCES leads ON DELETE CASCADE,
  start_at INTEGER NOT NULL, end_at INTEGER NOT NULL, event_id TEXT, calendar_id TEXT, link TEXT,
  status TEXT NOT NULL DEFAULT 'booked', reminded_eve INTEGER NOT NULL DEFAULT 0, reminded_hour INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS bookings_slot ON bookings (account_id, start_at) WHERE status = 'booked';
-- Un stop ne s'efface jamais : il survit à la suppression de la fiche. On garde seulement une empreinte du numéro.
CREATE TABLE IF NOT EXISTS stops (account_id INTEGER NOT NULL, phone_hash TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account_id, phone_hash));
CREATE TABLE IF NOT EXISTS usage (account_id INTEGER NOT NULL, day TEXT NOT NULL, ai INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (account_id, day));
`);
const cache = new Map();
const st = (sql) => { let s = cache.get(sql); if (!s) cache.set(sql, (s = db.prepare(sql))); return s; };
export const one = (sql, ...a) => st(sql).get(...a);
export const all = (sql, ...a) => st(sql).all(...a);
export const run = (sql, ...a) => st(sql).run(...a);
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
export const getApp = (k) => one('SELECT v FROM app WHERE k = ?', k)?.v;
export const setApp = (k, v) => run('INSERT INTO app VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, v);

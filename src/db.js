import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.js';

mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
export const db = new DatabaseSync(join(config.dataDir, 'setter.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');

const ACCOUNTS = (name) => `CREATE TABLE IF NOT EXISTS ${name} (
  id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL,
  slug TEXT UNIQUE NOT NULL, api_token_hash TEXT UNIQUE, mcp_token_hash TEXT UNIQUE,
  profile TEXT NOT NULL DEFAULT '{}',            -- la fiche de l'entreprise
  zernio TEXT, ai_key TEXT, ai_model TEXT,        -- les accès sont chiffrés
  whatsapp_id TEXT, whatsapp_name TEXT, whatsapp_number TEXT, calendar_id TEXT, calendar_name TEXT, mailbox_id TEXT, mailbox_name TEXT,
  templates TEXT NOT NULL DEFAULT '{}',
  live INTEGER NOT NULL DEFAULT 0, cursor TEXT, problem TEXT, tested INTEGER NOT NULL DEFAULT 0,
  warm_since INTEGER, inbound_since INTEGER, forms_since INTEGER,
  hook_url TEXT, hook_secret TEXT, hook_error TEXT
);`;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS app (k TEXT PRIMARY KEY, v TEXT NOT NULL);
${ACCOUNTS('accounts')}
-- Une personne peut avoir plusieurs espaces (un par client), un espace peut avoir plusieurs personnes.
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS access (user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member', 'reader')), PRIMARY KEY (user_id, account_id));
CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE, role TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth (state TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE, verifier TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT, note TEXT, source TEXT NOT NULL,
  consent_text TEXT NOT NULL, consent_at INTEGER NOT NULL, created_at INTEGER NOT NULL, -- consent_at = 0 : pas d'accord, l'agent n'écrit jamais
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
-- Les fichiers que l'agent peut envoyer (rangés chez Zernio) et les textes qu'il peut lire.
CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE, name TEXT NOT NULL, use_when TEXT NOT NULL, type TEXT NOT NULL, url TEXT NOT NULL, filename TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS docs (id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE, name TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL);
-- Les demandes déjà lues dans les formulaires de pub, et les messages à remettre au CRM.
CREATE TABLE IF NOT EXISTS imports (account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE, remote_id TEXT NOT NULL, PRIMARY KEY (account_id, remote_id));
CREATE TABLE IF NOT EXISTS hooks (id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE, body TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL);
`;
const columns = (t) => db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().map((c) => c.name);
/** De la 0.1 à la 0.2 : le compte se sépare en une personne et un espace. Rien n'est perdu, il faut juste se reconnecter. */
function upgrade() {
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (columns('accounts').includes('email')) {
      db.exec('DROP TABLE sessions; DROP TABLE oauth;');
      db.exec(ACCOUNTS('accounts_new'));
      const same = columns('accounts').filter((c) => columns('accounts_new').includes(c)).join(', ');
      db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, created_at INTEGER NOT NULL);
        INSERT INTO users SELECT id, email, password, created_at FROM accounts;
        INSERT INTO accounts_new (${same}) SELECT ${same} FROM accounts;
        DROP TABLE accounts; ALTER TABLE accounts_new RENAME TO accounts;`);
    }
    db.exec(SCHEMA);
    db.exec("INSERT OR IGNORE INTO access SELECT u.id, u.id, 'owner' FROM users u JOIN accounts a ON a.id = u.id WHERE NOT EXISTS (SELECT 1 FROM access)");
    for (const [t, c, type] of [['leads', 'campaign', 'TEXT'], ['leads', 'niche', 'TEXT'], ['leads', 'open_after', 'INTEGER NOT NULL DEFAULT 0'], ['leads', 'outcome', 'TEXT'], ['leads', 'quiet', 'INTEGER NOT NULL DEFAULT 0'], ['leads', 'files', "TEXT NOT NULL DEFAULT '[]'"], ['usage', 'opened', 'INTEGER NOT NULL DEFAULT 0'], ['bookings', 'outcome', 'TEXT']])
      if (!columns(t).includes(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`);
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('la mise à jour de la base a échoué, rien n\'a changé');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  db.exec('PRAGMA foreign_keys = ON');
}
upgrade();
/** Deux apps sur les mêmes données écriraient deux fois à la même personne. Changer de journal n'est permis qu'à celui qui est seul sur la base : ça marche avec toutes les versions, et rien ne reste bloqué après une panne. */
export function alone() {
  try { db.exec('PRAGMA journal_mode = DELETE'); return true; } catch (e) { if (!/locked|busy/i.test(e.message)) throw e; return false; } finally { db.exec('PRAGMA journal_mode = WAL'); db.prepare('SELECT count(*) FROM app').get(); } // la première lecture prend la place, gardée tant que l'app tourne
}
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

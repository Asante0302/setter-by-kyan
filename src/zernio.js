// Tout ce qui parle à Zernio (API v2) passe par ici.
import { config } from './config.js';
import { one, run, getApp, setApp } from './db.js';
import { seal, open, token, challenge } from './crypto.js';

/** posts:write sert seulement à ranger les fichiers que l'agent envoie, automations:read à lire les formulaires de pub. L'app ne publie jamais rien. */
export const SCOPES = 'accounts:read messaging:write calendar:write posts:write automations:read';
const redirectUri = () => `${config.publicUrl}/api/zernio/callback`;

export class ZernioError extends Error {
  constructor(status, code, message, retryable, retryAfter) {
    super(message); this.status = status; this.code = code; this.retryable = retryable; this.retryAfter = retryAfter;
  }
}
/** Zernio accepte un retour en https, ou sur 127.0.0.1 pour une app installée chez soi. */
export const canOauth = () => /^https:\/\/|^http:\/\/127\.0\.0\.1(:\d+)?$/.test(config.publicUrl);

const OLD = () => `oauth:${redirectUri()}`, NEW = () => `oauth2:${redirectUri()}`;
/** Chaque connexion garde le client avec lequel elle a été faite : celles de la 0.1 continuent de marcher. */
async function client(name = NEW()) {
  const known = getApp(name);
  if (known) return JSON.parse(open(known));
  const r = await fetch(`${config.zernioWeb}/api/oauth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ client_name: 'Setter by Kyan', redirect_uris: [redirectUri()], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'], scope: SCOPES }),
  });
  if (!r.ok) throw new ZernioError(r.status, 'register', 'Zernio a refusé la connexion automatique. Collez une clé à la place.', false);
  const c = await r.json();
  setApp(name, seal(JSON.stringify(c)));
  return c;
}
export async function connectUrl(accountId) {
  const c = await client();
  const state = token(), verifier = token(48);
  run('DELETE FROM oauth WHERE created_at < ?', Date.now() - 3600e3);
  run('INSERT INTO oauth VALUES (?, ?, ?, ?)', state, accountId, verifier, Date.now());
  const q = new URLSearchParams({ response_type: 'code', client_id: c.client_id, redirect_uri: redirectUri(), scope: SCOPES, state, code_challenge: challenge(verifier), code_challenge_method: 'S256' });
  return `${config.zernioWeb}/oauth/authorize?${q}`;
}
async function tokenCall(body, name = NEW()) {
  const c = await client(name);
  const r = await fetch(`${config.zernioWeb}/api/oauth/token`, {
    method: 'POST', signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ ...body, client_id: c.client_id, client_secret: c.client_secret }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ZernioError(r.status, j.error || 'token', 'La connexion à Zernio a expiré. Reconnectez-la.', r.status >= 500);
  return { type: 'oauth', access: j.access_token, refresh: j.refresh_token, until: Date.now() + (j.expires_in - 120) * 1000, scope: j.scope || '', client: name };
}
const save = (id, cred) => run('UPDATE accounts SET zernio = ? WHERE id = ?', seal(JSON.stringify(cred)), id);

export async function finishOauth(accountId, state, code) {
  const row = one('SELECT * FROM oauth WHERE state = ? AND account_id = ?', state || '', accountId);
  if (!row || row.created_at < Date.now() - 600e3) throw new ZernioError(400, 'state', 'Cette connexion a expiré. Recommencez.', false);
  run('DELETE FROM oauth WHERE state = ?', state);
  const cred = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: row.verifier });
  const has = cred.scope.split(' ');
  const missing = ['accounts:read', 'messaging:write'].filter((x) => !has.includes(x));
  if (missing.length) throw new ZernioError(403, 'scope', 'Il manque un accès. Recommencez et laissez « Inbox and messages » sur « Read and write ».', false);
  save(accountId, cred);
}
export async function useKey(accountId, key) {
  await call({ access: key }, 'GET', '/accounts', { query: { limit: 1 } });
  save(accountId, { type: 'key', access: key });
}
export async function revoke(accountId) {
  const cred = JSON.parse(open(one('SELECT zernio FROM accounts WHERE id = ?', accountId).zernio) || 'null');
  if (cred?.type !== 'oauth') return;
  const c = await client(cred.client || OLD());
  await fetch(`${config.zernioWeb}/api/oauth/revoke`, { method: 'POST', signal: AbortSignal.timeout(10000), body: new URLSearchParams({ token: cred.refresh, client_id: c.client_id, client_secret: c.client_secret }) });
}

const refreshing = new Map();
async function credential(accountId) {
  const sealed = one('SELECT zernio FROM accounts WHERE id = ?', accountId)?.zernio;
  if (!sealed) throw new ZernioError(401, 'not_connected', 'Zernio n\'est pas connecté.', false);
  const cred = JSON.parse(open(sealed));
  if (cred.type !== 'oauth' || cred.until > Date.now()) return cred;
  // Un seul renouvellement à la fois : chaque jeton de renouvellement ne sert qu'une fois.
  if (!refreshing.has(accountId)) {
    refreshing.set(accountId, tokenCall({ grant_type: 'refresh_token', refresh_token: cred.refresh }, cred.client || OLD())
      .then((n) => { save(accountId, n); return n; }).finally(() => refreshing.delete(accountId)));
  }
  return refreshing.get(accountId);
}
async function call(cred, method, path, { query, body, key, raw } = {}) {
  const url = new URL(config.zernioApi + path);
  for (const [k, v] of Object.entries(query || {})) if (v != null) url.searchParams.set(k, v);
  let r;
  try {
    r = await fetch(url, {
      method, signal: AbortSignal.timeout(raw ? 120000 : 30000),
      headers: { authorization: `Bearer ${cred.access}`, ...(body ? { 'content-type': 'application/json' } : {}), ...(raw ? { 'content-type': raw.type, 'x-filename': encodeURIComponent(raw.filename) } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: raw ? raw.bytes : body ? JSON.stringify(body) : undefined,
    });
  } catch (e) { throw new ZernioError(0, 'network', 'Zernio ne répond pas.', true); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ZernioError(r.status, j.error?.code || 'unknown', j.error?.message || `Erreur Zernio ${r.status}`, j.error?.retryable ?? r.status >= 500, Number(r.headers.get('retry-after')) || 0);
  return j;
}
const api = async (id, method, path, opts) => call(await credential(id), method, path, opts);

export async function listAccounts(id) {
  const out = []; let cursor;
  do {
    const r = await api(id, 'GET', '/accounts', { query: { limit: 100, cursor } });
    out.push(...r.data); cursor = r.pagination?.nextCursor;
  } while (cursor && out.length < 1000);
  return out;
}
/** Les discussions qui ont bougé depuis la dernière lecture. On n'en garde que l'identifiant, le numéro et la pub d'origine. */
export async function changedConversations(id, accountId, since, referral = false) {
  const rows = []; let cursor, next = null;
  do {
    const r = await api(id, 'GET', '/conversations', { query: { accountId, updatedSince: since, limit: 100, cursor, ...(referral ? { include: 'referral' } : {}) } });
    rows.push(...r.data.filter((c) => c.id && !c.isGroup).map((c) => ({ id: c.id, phone: c.participantId, name: c.participantName, ad: c.referral?.kind === 'ad' ? { id: c.referral.adId, name: c.referral.headline, at: Date.parse(c.referral.capturedAt) || 0 } : null })));
    cursor = r.pagination?.nextCursor; next = r.sync?.nextUpdatedSince || next;
  } while (cursor);
  return { rows, next };
}
export const lastMessages = async (id, conversationId) =>
  (await api(id, 'GET', `/conversations/${encodeURIComponent(conversationId)}/messages`, { query: { sort: 'sent-desc', limit: 50 } })).data.reverse();
export const send = (id, body, key) => api(id, 'POST', '/messages', { body, key });
export const listTemplates = async (id, accountId, name) => (await api(id, 'GET', `/channels/whatsapp/${accountId}/templates`, { query: { name, limit: 100 } })).data;
export const createTemplate = (id, accountId, body, key) => api(id, 'POST', `/channels/whatsapp/${accountId}/templates`, { body, key });
/** Les moments déjà pris dans l'agenda. */
export async function busyTimes(id, accountId, from, to) {
  const { data } = await api(id, 'POST', '/calendars/free-busy-queries', { body: { accountIds: [accountId], from, to } });
  const row = data.find((d) => d.accountId === accountId);
  if (!row || !row.busy) throw new ZernioError(502, row?.error?.code || 'calendar', "L'agenda ne répond pas. Reconnectez-le dans Zernio.", true);
  return row.busy;
}
export const createEvent = (id, body, key) => api(id, 'POST', '/calendars/events', { body, key });
export const deleteEvent = (id, eventId, accountId) => api(id, 'DELETE', `/calendars/events/${encodeURIComponent(eventId)}`, { query: { accountId, notifyParticipants: 'all' } });

export const sendEmail = (id, body, key) => api(id, 'POST', '/email/messages', { body, key });
/** Les réponses aux formulaires de pub (Meta, Google), de la plus vieille à la plus récente. */
export async function formLeads(id, since) {
  const out = []; let cursor;
  do {
    const r = await api(id, 'GET', '/leads', { query: { since, limit: 100, cursor } });
    out.push(...r.data); cursor = r.pagination?.nextCursor;
  } while (cursor && out.length < 2000);
  return out.filter((l) => l.platform === 'meta' || l.platform === 'google').reverse();
}
/** Range un fichier chez Zernio et rend son adresse. Au-dessus de 4 Mo, le dépôt se fait en deux temps. */
export async function upload(id, { bytes, type, filename }, key) {
  try {
    if (bytes.length < 4_000_000) return (await api(id, 'POST', '/media/uploads', { raw: { bytes, type, filename }, key })).url;
    const u = await api(id, 'POST', '/media/uploads', { body: { filename, contentType: type, size: bytes.length }, key });
    let r;
    try { r = await fetch(u.uploadUrl, { method: 'PUT', headers: { 'content-type': type }, body: bytes, signal: AbortSignal.timeout(180000) }); } catch { throw new ZernioError(0, 'network', 'Le dépôt du fichier a échoué. Réessayez.', true); }
    if (!r.ok) throw new ZernioError(r.status, 'upload', 'Le dépôt du fichier a échoué. Réessayez.', true);
    await api(id, 'POST', `/media/uploads/${encodeURIComponent(u.id)}/complete`);
    return u.url;
  } catch (e) { throw needsScope(e, 'ranger des fichiers'); }
}
/** Une connexion faite avant la 0.2 n'a pas ce droit. */
export const needsScope = (e, what) => (e.status === 403 && /scope|permission/i.test(`${e.code} ${e.message}`) ? new ZernioError(403, 'scope', `Votre connexion ne permet pas de ${what}. Déconnectez Zernio, puis reconnectez-le en laissant les accès proposés.`, false) : e);

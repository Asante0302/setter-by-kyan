import http from 'node:http';
import { readFileSync } from 'node:fs';
import { config } from './config.js';
import { one, all, run, tx } from './db.js';
import { token, sha, hashPassword, checkPassword, seal } from './crypto.js';
import { clock, DAY, HOUR } from './clock.js';
import * as zernio from './zernio.js';
import * as engine from './engine.js';
import { ai, think } from './brain.js';
import { cleanProfile, templateSpecs, consentText, Invalid } from './profile.js';
import { freeSlots, shortlist, label } from './slots.js';

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const secure = config.publicUrl.startsWith('https://');
const origin = new URL(config.publicUrl).origin;
const COOKIE = secure ? '__Host-setter' : 'setter';
const file = (n) => readFileSync(new URL(`../public/${n}`, import.meta.url));
const STATIC = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/form.js': ['form.js', 'text/javascript'] };

/* ---------- Limites ---------- */
const hits = new Map();
function limit(key, max, span) {
  const now = Date.now(), h = (hits.get(key) || []).filter((t) => t > now - span);
  if (h.length >= max) throw new HttpError(429, 'Trop d\'essais. Attendez quelques minutes.');
  h.push(now); hits.set(key, h);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.at(-1) < now - HOUR) hits.delete(k);
}
const ipOf = (req) => (secure && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;

/* ---------- Requête ---------- */
async function body(req) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Format refusé.');
  let n = 0; const parts = [];
  for await (const c of req) { n += c.length; if (n > 100_000) throw new HttpError(413, 'Trop long.'); parts.push(c); }
  let j; try { j = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new HttpError(400, 'Message illisible.'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new HttpError(400, 'Message illisible.');
  return j;
}
function session(req) {
  const c = (req.headers.cookie || '').split(/;\s*/).find((x) => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  const s = c && one('SELECT * FROM sessions WHERE hash = ? AND expires_at > ?', sha(c), Date.now());
  return s ? { ...engine.account(s.account_id), session: s.hash } : null;
}
function login(res, id) {
  const t = token(32);
  run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  run('INSERT INTO sessions VALUES (?, ?, ?)', sha(t), id, Date.now() + 30 * DAY);
  res.setHeader('set-cookie', `${COOKIE}=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${secure ? '; Secure' : ''}`);
}
const signupOpen = () => config.signups === 'open' || !one('SELECT 1 FROM accounts');

/* ---------- Ce que l'écran voit (jamais une clé) ---------- */
function state(a) {
  const p = engine.profileOf(a), saved = JSON.parse(a.templates), specs = templateSpecs(p);
  return {
    email: a.email, live: Boolean(a.live), problem: a.problem, demo: config.demo, profile: p, checks: engine.checklist(a), ready: Boolean(engine.ready(a)),
    whatsapp: a.whatsapp_id && { id: a.whatsapp_id, name: a.whatsapp_name }, calendar: a.calendar_id && { id: a.calendar_id, name: a.calendar_name },
    formUrl: `${config.publicUrl}/f/${a.slug}`, leadsUrl: `${config.publicUrl}/api/leads`, hasToken: Boolean(a.api_token_hash), ownAiKey: Boolean(a.ai_key), serverAiKey: Boolean(config.aiKey),
    oauth: zernio.canOauth(), consent: consentText(p),
    templates: Object.entries(specs).map(([k, s]) => ({ key: k, text: s.text, footer: s.footer, active: saved[k]?.active?.name === s.name, oldActive: Boolean(saved[k]?.active && saved[k].active.name !== s.name), status: saved[k]?.active?.name === s.name ? 'APPROVED' : saved[k]?.pending?.name === s.name ? saved[k].pending.status : null, reason: saved[k]?.pending?.reason || null })),
  };
}
const leadRow = (l, p) => {
  const last = one("SELECT text, dir, author FROM messages WHERE lead_id = ? AND status != 'cancelled' ORDER BY at DESC, id DESC LIMIT 1", l.id), b = engine.bookingOf(l.id);
  return { id: l.id, name: l.name, phone: l.phone, email: l.email, note: l.note, source: l.source, state: l.state, createdAt: l.created_at, consentAt: l.consent_at, consentText: l.consent_text, callReason: l.call_reason, callSince: l.call_since, noCall: Boolean(l.no_call), last, lastAt: Math.max(l.last_in_at || 0, l.last_out_at || 0) || l.created_at, booking: b && { label: label(b.start_at, p.tz), at: b.start_at, link: b.link }, canWrite: Boolean(engine.windowOpen(l)) };
};
const mine = (a, id) => { const l = one('SELECT * FROM leads WHERE id = ? AND account_id = ?', Number(id), a.id); if (!l) throw new HttpError(404, 'Introuvable.'); return l; };

/* ---------- Les adresses ---------- */
const routes = {
  'GET /api/me': (a) => state(a),
  'POST /api/logout': (a, _, { res }) => { run('DELETE FROM sessions WHERE hash = ?', a.session); res.setHeader('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`); return {}; },
  'POST /api/profile': (a, b) => {
    const p = cleanProfile(b, engine.profileOf(a));
    run('UPDATE accounts SET profile = ? WHERE id = ?', JSON.stringify(p), a.id);
    return state(engine.account(a.id));
  },
  'POST /api/zernio/connect': async (a) => ({ url: await zernio.connectUrl(a.id) }),
  'POST /api/zernio/key': async (a, b) => { const k = String(b.key || '').trim(); if (!k.startsWith('sk_')) throw new Invalid('Une clé Zernio commence par sk_.'); await zernio.useKey(a.id, k); return afterConnect(a.id); },
  'POST /api/zernio/disconnect': async (a) => {
    await engine.locked(a.id, async () => { run('UPDATE accounts SET live = 0 WHERE id = ?', a.id); await zernio.revoke(a.id).catch(() => {}); run("UPDATE accounts SET zernio = NULL, whatsapp_id = NULL, whatsapp_name = NULL, calendar_id = NULL, calendar_name = NULL, templates = '{}', cursor = NULL, problem = NULL WHERE id = ?", a.id); });
    return state(engine.account(a.id));
  },
  'GET /api/zernio/accounts': async (a) => {
    const list = await zernio.listAccounts(a.id), view = (x) => ({ id: x.id, name: x.displayName || x.username, ok: x.isActive && !x.needsReconnection });
    return { whatsapp: list.filter((x) => x.platform === 'whatsapp').map(view), calendars: list.filter(isCalendar).map(view) };
  },
  'POST /api/zernio/choose': async (a, b) => {
    const list = await zernio.listAccounts(a.id);
    if ('whatsapp' in b) {
      const w = list.find((x) => x.id === b.whatsapp && x.platform === 'whatsapp'); if (!w) throw new HttpError(404, 'Ce WhatsApp est introuvable.');
      if (w.id !== a.whatsapp_id) {
        if (one("SELECT 1 FROM leads WHERE account_id = ? AND state IN ('talking', 'booked')", a.id) && a.whatsapp_id) throw new HttpError(409, 'Des discussions sont en cours avec l\'autre numéro.');
        run("UPDATE accounts SET whatsapp_id = ?, whatsapp_name = ?, templates = '{}', cursor = NULL, live = 0 WHERE id = ?", w.id, w.displayName || w.username, a.id);
      }
    }
    if ('calendar' in b) {
      const c = b.calendar ? list.find((x) => x.id === b.calendar && isCalendar(x)) : null;
      if (b.calendar && !c) throw new HttpError(404, 'Cet agenda est introuvable.');
      if (c) await zernio.busyTimes(a.id, c.id, new Date().toISOString(), new Date(Date.now() + DAY).toISOString()); // la preuve qu'on peut le lire
      run('UPDATE accounts SET calendar_id = ?, calendar_name = ? WHERE id = ?', c?.id ?? null, c ? `${c.platform} ${c.displayName || c.username}` : null, a.id);
    }
    return state(engine.account(a.id));
  },
  'POST /api/ai': async (a, b) => {
    const k = String(b.key || '').trim();
    if (k) { try { await ai.test(k); } catch (e) { throw new Invalid(e.status === 401 ? 'Claude refuse cette clé.' : `La clé n'a pas pu être vérifiée : ${String(e.message).slice(0, 120)}`); } }
    run('UPDATE accounts SET ai_key = ? WHERE id = ?', seal(k), a.id);
    return state(engine.account(a.id));
  },
  'POST /api/templates': async (a) => {
    if (!a.whatsapp_id) throw new Invalid('Branchez d\'abord WhatsApp.');
    if (!engine.checklist(a).profile) throw new Invalid('Finissez d\'abord la fiche.');
    await engine.locked(a.id, () => engine.submitTemplates(a.id));
    return state(engine.account(a.id));
  },
  'POST /api/templates/refresh': async (a) => { if (a.whatsapp_id) await engine.locked(a.id, () => engine.refreshTemplates(a.id, true)); return state(engine.account(a.id)); },
  'POST /api/live': (a, b) => {
    if (b.on === true) {
      if (!engine.ready(a)) throw new Invalid('Il reste une étape avant d\'allumer.');
      run('UPDATE accounts SET live = 1, problem = NULL WHERE id = ?', a.id);
    } else run('UPDATE accounts SET live = 0 WHERE id = ?', a.id);
    return state(engine.account(a.id));
  },
  'POST /api/token': (a) => { const t = `set_${token(24)}`; run('UPDATE accounts SET api_token_hash = ? WHERE id = ?', sha(t), a.id); return { token: t }; },
  'POST /api/simulate': async (a, b) => {
    limit(`sim:${a.id}`, 60, HOUR);
    if (!engine.checklist(a).profile) throw new Invalid('Finissez d\'abord la fiche.');
    if (!engine.checklist(a).ai) throw new Invalid('Ajoutez d\'abord la clé de l\'IA.');
    const p = engine.profileOf(a);
    const h = (Array.isArray(b.history) ? b.history : []).slice(-40).map((m) => ({ dir: m.dir === 'in' ? 'in' : 'out', text: String(m.text || '').slice(0, 1500) }));
    if (h.at(-1)?.dir !== 'in') throw new Invalid('Écrivez un message.');
    const slots = shortlist(await freeSlots(a, p)), known = new Set(slots.map((s) => s.code));
    const offered = (Array.isArray(b.offered) ? b.offered : []).filter((c) => known.has(c));
    let out;
    try { out = await think({ key: engine.aiKeyOf(a), profile: p, history: [{ dir: 'out', text: templateSpecs(p).opening.text }, ...h], slots, offered }); } catch (e) { throw new HttpError(502, `L'IA n'a pas répondu : ${String(e.message).slice(0, 160)}`); }
    run('UPDATE accounts SET tested = 1 WHERE id = ?', a.id);
    const s = slots.find((x) => x.code === out.creneau);
    return { action: out.action, reason: out.raison, offered: [...offered, ...out.proposes], message: out.action === 'fixer' ? `${out.intro ? `${out.intro} ` : ''}C'est noté, ${s.label}.` : out.action === 'passer' && out.intro ? `${out.intro} Je préviens l'équipe, on ${p.tone === 'tu' ? 'te' : 'vous'} répond directement.` : out.message || `Je préviens l'équipe, on ${p.tone === 'tu' ? 'te' : 'vous'} répond directement.` };
  },
  'GET /api/leads': (a) => {
    const p = engine.profileOf(a);
    const rows = all('SELECT * FROM leads WHERE account_id = ? ORDER BY max(coalesce(last_in_at, 0), coalesce(last_out_at, 0), created_at) DESC LIMIT 300', a.id).map((l) => leadRow(l, p));
    const upcoming = all("SELECT b.start_at, b.link, l.id, l.name, l.phone FROM bookings b JOIN leads l ON l.id = b.lead_id WHERE b.account_id = ? AND b.status = 'booked' AND b.end_at > ? ORDER BY b.start_at LIMIT 50", a.id, clock.now()).map((b) => ({ id: b.id, name: b.name, phone: b.phone, label: label(b.start_at, p.tz), link: b.link }));
    return { leads: rows, calls: rows.filter((r) => r.callReason).sort((x, y) => y.callSince - x.callSince), upcoming, live: Boolean(a.live), problem: a.problem };
  },
  'POST /api/leads/add': (a, b) => { const r = engine.addLead(a, { ...b, source: b.source || 'ajout à la main' }); if (r.status === 'stopped') throw new HttpError(409, 'Cette personne a dit stop. On ne peut plus lui écrire.'); return r; },
  'GET /api/leads/:id': (a, _, { id }) => ({ ...leadRow(mine(a, id), engine.profileOf(a)), messages: all('SELECT dir, author, text, action, reason, at, status, error FROM messages WHERE lead_id = ? ORDER BY at, id', Number(id)) }),
  'POST /api/leads/:id/send': async (a, b, { id }) => {
    const l = mine(a, id), text = String(b.text || '').trim().slice(0, 2000); if (!text) throw new Invalid('Le message est vide.');
    if (l.state === 'stopped') throw new HttpError(409, 'Cette personne a dit stop.');
    if (!engine.windowOpen(l)) throw new HttpError(409, 'WhatsApp interdit d\'écrire librement plus de 24 h après son dernier message.');
    if (!a.live) throw new HttpError(409, 'L\'agent est en pause : allumez-le pour écrire d\'ici, ou écrivez depuis votre téléphone.');
    const m = await engine.humanSend(a, l, text); if (!m || m.status === 'failed') throw new HttpError(502, m?.error || 'Le message n\'est pas parti.');
    return {};
  },
  'POST /api/leads/:id/take': (a, _, { id }) => { mine(a, id); run("UPDATE leads SET state = 'human', reply_due = NULL WHERE id = ? AND state != 'stopped'", Number(id)); return {}; },
  'POST /api/leads/:id/release': (a, _, { id }) => { const l = mine(a, id); if (l.state === 'human') run('UPDATE leads SET state = ?, called = 0, call_reason = NULL, replies = 0 WHERE id = ?', engine.bookingOf(l.id) ? 'booked' : l.opened_at ? 'talking' : 'new', l.id); return {}; },
  'POST /api/leads/:id/called': (a, _, { id }) => { mine(a, id); run('UPDATE leads SET called = 1, call_reason = NULL WHERE id = ?', Number(id)); return {}; },
  'POST /api/leads/:id/stop': (a, _, { id }) => { engine.stopLead(mine(a, id)); return {}; },
  'POST /api/leads/:id/delete': (a, _, { id }) => engine.locked(a.id, () => { run('DELETE FROM leads WHERE id = ?', mine(a, id).id); return {}; }),
};
const isCalendar = (x) => /google|microsoft|outlook|gmail/i.test(x.platform) && !/ads|business|chat|analytics|drive/i.test(x.platform);
async function afterConnect(id) {
  const list = (await zernio.listAccounts(id)).filter((x) => x.platform === 'whatsapp' && x.isActive);
  const a = engine.account(id);
  if (list.length === 1 && !a.whatsapp_id) run('UPDATE accounts SET whatsapp_id = ?, whatsapp_name = ? WHERE id = ?', list[0].id, list[0].displayName || list[0].username, id);
  run('UPDATE accounts SET problem = NULL WHERE id = ?', id);
  return state(engine.account(id));
}

/* ---------- Le formulaire public ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function formPage(a) {
  const p = engine.profileOf(a);
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.company)}</title><link rel="stylesheet" href="/style.css"></head><body class="public"><main class="sheet">
<h1>${esc(p.company)}</h1><p class="lead">Laissez vos coordonnées, on vous écrit sur WhatsApp.</p>
<form id="f" novalidate><label>Votre prénom et votre nom<input name="name" autocomplete="name" required maxlength="80"></label><label>Votre numéro WhatsApp<input name="phone" type="tel" autocomplete="tel" inputmode="tel" required maxlength="25"></label><label>Votre adresse mail <span>facultatif</span><input name="email" type="email" autocomplete="email" maxlength="200"></label><label>Votre demande en une phrase <span>facultatif</span><textarea name="note" rows="2" maxlength="1000"></textarea></label>
<label class="tick"><input type="checkbox" name="consent"><span>${esc(consentText(p))}</span></label><p class="error" role="alert" hidden></p><button class="primary">Envoyer ma demande</button></form>
<div id="ok" hidden><h2>C'est envoyé</h2><p>Gardez WhatsApp à portée de main, on vous écrit dans quelques minutes.</p></div></main><script src="/form.js" type="module"></script></body></html>`;
}

/* ---------- Le serveur ---------- */
function reply(res, status, data, type = 'application/json') {
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
}
async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), path = url.pathname, m = req.method;
  res.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'same-origin');
  if (secure) res.setHeader('strict-transport-security', 'max-age=31536000');
  if (m === 'GET' && path === '/health') return reply(res, 200, { ok: true });
  if (m === 'GET' && STATIC[path]) { const [f, t] = STATIC[path]; return reply(res, 200, file(f), t); }
  const form = path.match(/^\/f\/([\w-]+)$/);
  if (form) {
    const a = one('SELECT * FROM accounts WHERE slug = ?', form[1]); if (!a || !engine.profileOf(a).company) throw new HttpError(404, 'Page introuvable.');
    if (m === 'GET') return reply(res, 200, formPage(a), 'text/html');
    if (m === 'POST') {
      limit(`form:${ipOf(req)}`, 10, HOUR); limit(`formall:${a.id}`, 200, HOUR);
      const b = await body(req);
      engine.addLead(a, { name: b.name, phone: b.phone, email: b.email, note: b.note, consent: b.consent, consentText: consentText(engine.profileOf(a)), source: 'formulaire' });
      return reply(res, 200, {}); // la même réponse dans tous les cas : on ne dit pas qui est déjà connu
    }
  }
  if (!path.startsWith('/api/')) throw new HttpError(404, 'Page introuvable.');
  // Les demandes venues d'un autre outil : une clé, pas de session.
  if (m === 'POST' && path === '/api/leads') {
    limit(`api:${ipOf(req)}`, 300, HOUR);
    const t = (req.headers.authorization || '').replace(/^Bearer /, ''), a = t && one('SELECT * FROM accounts WHERE api_token_hash = ?', sha(t));
    if (!a) throw new HttpError(401, 'Clé inconnue.');
    const b = await body(req), r = engine.addLead(a, { name: b.name, phone: b.phone, email: b.email, note: b.note, source: b.source || 'api', consent: b.consent, consentText: b.consent_text });
    return reply(res, r.status === 'new' ? 201 : 200, { status: r.status });
  }
  if (m === 'POST' && req.headers.origin !== origin) throw new HttpError(403, `Ouvrez l'app à l'adresse ${config.publicUrl}`);
  if (m === 'GET' && path === '/api/start') return reply(res, 200, { signup: signupOpen(), logged: Boolean(session(req)), demo: config.demo });
  if (m === 'POST' && (path === '/api/signup' || path === '/api/login')) {
    const b = await body(req), email = String(b.email || '').trim().toLowerCase(), pw = String(b.password || '');
    limit(`auth:${ipOf(req)}`, 15, HOUR / 4); limit(`auth:${email}`, 15, HOUR / 4);
    if (path === '/api/login') {
      const a = one('SELECT * FROM accounts WHERE email = ?', email);
      if (!checkPassword(pw, a?.password || DUMMY) || !a) throw new HttpError(401, 'Mail ou mot de passe faux.');
      login(res, a.id); return reply(res, 200, state(a));
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Invalid("L'adresse mail est fausse.");
    if (pw.length < 8 || pw.length > 200) throw new Invalid('Le mot de passe doit faire au moins 8 caractères.');
    const h = hashPassword(pw);
    const id = tx(() => {
      if (!signupOpen()) throw new HttpError(403, 'Les inscriptions sont fermées.');
      if (one('SELECT 1 FROM accounts WHERE email = ?', email)) throw new HttpError(409, 'Ce compte existe déjà.');
      return Number(run('INSERT INTO accounts (email, password, created_at, slug) VALUES (?, ?, ?, ?)', email, h, Date.now(), token(8)).lastInsertRowid);
    });
    login(res, id); return reply(res, 200, state(engine.account(id)));
  }
  const a = session(req); if (!a) throw new HttpError(401, 'Connectez-vous.');
  if (m === 'GET' && path === '/api/zernio/callback') {
    let err = url.searchParams.get('error') ? 'Vous avez refusé la connexion.' : null;
    if (!err && url.searchParams.has('iss') && url.searchParams.get('iss') !== config.zernioWeb) err = 'Réponse inattendue.';
    if (!err) try { await zernio.finishOauth(a.id, url.searchParams.get('state'), url.searchParams.get('code')); await afterConnect(a.id); } catch (e) { err = e.message; }
    res.writeHead(303, { location: err ? `/#reglages?erreur=${encodeURIComponent(err)}` : '/#reglages' }); return res.end();
  }
  const idm = path.match(/^\/api\/leads\/(\d+)(\/\w+)?$/);
  const fn = routes[`${m} ${idm ? `/api/leads/:id${idm[2] || ''}` : path}`]; if (!fn) throw new HttpError(404, 'Introuvable.');
  reply(res, 200, await fn(a, m === 'POST' ? await body(req) : {}, { id: idm?.[1], res }));
}
const DUMMY = hashPassword(token());
export const server = http.createServer((req, res) => handle(req, res).catch((e) => {
  if (res.headersSent) return res.end();
  if (e instanceof HttpError) return reply(res, e.status, { error: e.message });
  if (e instanceof Invalid) return reply(res, 400, { error: e.message });
  if (e instanceof zernio.ZernioError) return reply(res, 502, { error: e.status === 401 ? 'Zernio refuse l\'accès. Reconnectez-le.' : `Zernio : ${e.message}` });
  console.error(e); reply(res, 500, { error: 'Une erreur est arrivée. Réessayez.' });
}));
export function start() {
  return new Promise((ok) => server.listen(config.port, config.host, () => { console.log(`Setter by Kyan est prêt : ${config.publicUrl}`); ok(engine.startLoop(config.demo ? 1500 : 10e3)); }));
}
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) await start();

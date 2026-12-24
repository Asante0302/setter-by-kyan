import http from 'node:http';
import { createHmac } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { one, all, run, tx, alone } from './db.js';
import { token, sha, hashPassword, checkPassword, seal, open } from './crypto.js';
import { clock, DAY, HOUR } from './clock.js';
import * as team from './team.js';
import { stats } from './stats.js';
import { alertMail, checkHookUrl, hookPost } from './out.js';
import { tools, handleMcp } from './mcp.js';
import * as zernio from './zernio.js';
import * as engine from './engine.js';
import { ai, think } from './brain.js';
import { handText, cleanProfile, consentText, normalPhone, forNiche, Invalid } from './profile.js';
import { slotsFor, label } from './slots.js';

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
async function bytes(req, max) {
  let n = 0; const parts = [];
  for await (const c of req) { n += c.length; if (n > max) throw new HttpError(413, `Fichier trop lourd (${Math.round(max / 1e6)} Mo au plus).`); parts.push(c); }
  return Buffer.concat(parts);
}
async function body(req) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Format refusé.');
  let n = 0; const parts = [];
  for await (const c of req) { n += c.length; if (n > 400_000) throw new HttpError(413, 'Trop long.'); parts.push(c); }
  let j; try { j = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new HttpError(400, 'Message illisible.'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new HttpError(400, 'Message illisible.');
  return j;
}
function session(req) {
  const c = (req.headers.cookie || '').split(/;\s*/).find((x) => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  const s = c && one('SELECT * FROM sessions WHERE hash = ? AND expires_at > ?', sha(c), Date.now());
  const role = s && team.accessOf(s.user_id, s.account_id);
  return role ? { ...engine.account(s.account_id), session: s.hash, user: one('SELECT id, email FROM users WHERE id = ?', s.user_id), role } : null;
}
function login(res, userId, accountId) {
  const t = token(32);
  run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  run('INSERT INTO sessions VALUES (?, ?, ?, ?)', sha(t), userId, accountId, Date.now() + 30 * DAY);
  res.setHeader('set-cookie', `${COOKIE}=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${secure ? '; Secure' : ''}`);
}
const signupOpen = () => config.signups === 'open' || !one('SELECT 1 FROM users');
const isAdmin = (a) => a.user?.id === team.adminId();
const fresh = (a) => ({ ...engine.account(a.id), user: a.user, role: a.role, session: a.session });

/* ---------- Ce que l'écran voit (jamais une clé) ---------- */
/** Change quand un réglage change : l'écran sait alors qu'il doit se relire. */
const revOf = (a) => sha(JSON.stringify([a.profile, a.templates, a.whatsapp_id, a.calendar_id, Boolean(a.zernio), Boolean(a.ai_key), a.tested, all('SELECT id FROM files WHERE account_id = ? UNION ALL SELECT -id FROM docs WHERE account_id = ?', a.id, a.id)])).slice(0, 12);
function state(a) {
  const p = engine.profileOf(a), base = { rev: revOf(a), live: Boolean(a.live), problem: a.problem, demo: config.demo, ready: Boolean(engine.ready(a)), role: a.role };
  if (a.user) Object.assign(base, { email: a.user.email, userId: a.user.id, admin: isAdmin(a), space: a.id, spaces: team.spacesOf(a.user.id), brand: team.brand() });
  if (['member', 'reader'].includes(a.role)) return { ...base, profile: { company: p.company }, checks: {} }; // un membre ou un lecteur ne voit pas les réglages
  const saved = JSON.parse(a.templates), specs = engine.specsOf(a), warm = engine.newPeopleCap(a), number = a.whatsapp_number;
  return {
    ...base, live: Boolean(a.live), profile: p, checks: engine.checklist(a),
    mailbox: a.mailbox_id && { id: a.mailbox_id, name: a.mailbox_name }, warm: { ...warm, today: engine.openedToday(a), waiting: one("SELECT count(*) AS n FROM leads WHERE account_id = ? AND state = 'new' AND call_reason IS NULL", a.id).n },
    files: engine.filesOf(a.id).map((f) => ({ id: f.id, name: f.name, when: f.use_when, type: f.type })), docs: all('SELECT id, name, length(text) AS size FROM docs WHERE account_id = ? ORDER BY id', a.id),
    model: a.ai_model || '', serverModel: config.model, hasMcp: Boolean(a.mcp_token_hash), mcpUrl: `${config.publicUrl}/mcp`, hook: { url: a.hook_url || '', error: a.hook_error },
    waLink: number ? `https://wa.me/${number}?text=${encodeURIComponent(p.inboundText)}` : null, statusUrl: `${config.publicUrl}/api/status`,
    whatsapp: a.whatsapp_id && { id: a.whatsapp_id, name: a.whatsapp_name }, calendar: a.calendar_id && { id: a.calendar_id, name: a.calendar_name },
    formUrl: `${config.publicUrl}/f/${a.slug}`, leadsUrl: `${config.publicUrl}/api/leads`, hasToken: Boolean(a.api_token_hash), ownAiKey: Boolean(a.ai_key), serverAiKey: Boolean(config.aiKey),
    oauth: zernio.canOauth(), consent: consentText(p),
    templates: Object.entries(specs).map(([k, s]) => ({ key: k, text: s.text, footer: s.footer, niche: s.label, media: s.media?.name || null, active: saved[k]?.active?.name === s.name, oldActive: Boolean(saved[k]?.active && saved[k].active.name !== s.name), status: saved[k]?.active?.name === s.name ? 'APPROVED' : saved[k]?.pending?.name === s.name ? saved[k].pending.status : null, reason: saved[k]?.pending?.reason || null })),
  };
}
const leadRow = (l, p) => {
  const last = one("SELECT text, dir, author FROM messages WHERE lead_id = ? AND status != 'cancelled' ORDER BY at DESC, id DESC LIMIT 1", l.id), b = engine.bookingOf(l.id);
  return { id: l.id, name: l.name, phone: l.phone, email: l.email, note: l.note, source: l.source, campaign: l.campaign, niche: p.niches.find((n) => n.id === l.niche)?.name || null, outcome: l.outcome, quiet: Boolean(l.quiet), replied: Boolean(l.last_in_at), state: l.state, createdAt: l.created_at, consentAt: l.consent_at, consentText: l.consent_text, callReason: l.call_reason, callSince: l.call_since, noCall: Boolean(l.no_call), last, lastAt: Math.max(l.last_in_at || 0, l.last_out_at || 0) || l.created_at, booking: b && { label: label(b.start_at, p.tz), at: b.start_at, link: b.link }, canWrite: Boolean(engine.windowOpen(l)) };
};
const mine = (a, id) => { const l = one('SELECT * FROM leads WHERE id = ? AND account_id = ?', Number(id), a.id); if (!l) throw new HttpError(404, 'Introuvable.'); return l; };

/* ---------- Les adresses ---------- */
const routes = {
  'GET /api/me': (a) => state(a),
  'POST /api/logout': (a, _, { res }) => { run('DELETE FROM sessions WHERE hash = ?', a.session); res.setHeader('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`); return {}; },
  'POST /api/profile': (a, b) => {
    const p = engine.profileOf(a), sig = (v) => (v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')); // jamais écraser ce qui a changé ailleurs
    if (b.seen && typeof b.seen === 'object' && Object.entries(b.seen).some(([k, v]) => k in p && sig(p[k]) !== v)) throw new HttpError(409, 'Ces réglages ont changé ailleurs. Votre texte est gardé : relisez, puis enregistrez.');
    return saveProfile(a, b);
  },
  'POST /api/zernio/connect': async (a) => ({ url: await zernio.connectUrl(a.id) }),
  'POST /api/zernio/key': async (a, b) => { const k = String(b.key || '').trim(); if (!k.startsWith('sk_')) throw new Invalid('Une clé Zernio commence par sk_.'); await zernio.useKey(a.id, k); await afterConnect(a.id); return state(fresh(a)); },
  'POST /api/zernio/disconnect': async (a) => {
    await engine.locked(a.id, async () => { run('UPDATE accounts SET live = 0 WHERE id = ?', a.id); await zernio.revoke(a.id).catch(() => {}); run("UPDATE accounts SET zernio = NULL, whatsapp_id = NULL, whatsapp_name = NULL, whatsapp_number = NULL, calendar_id = NULL, calendar_name = NULL, mailbox_id = NULL, mailbox_name = NULL, templates = '{}', cursor = NULL, problem = NULL WHERE id = ?", a.id); });
    return state(fresh(a));
  },
  'GET /api/zernio/accounts': async (a) => {
    const list = await zernio.listAccounts(a.id), view = (x) => ({ id: x.id, name: x.displayName || x.username, ok: x.isActive && !x.needsReconnection });
    const w = list.find((x) => x.id === a.whatsapp_id); if (w && numberOf(w)) run('UPDATE accounts SET whatsapp_number = ? WHERE id = ?', numberOf(w), a.id);
    return { whatsapp: list.filter((x) => x.platform === 'whatsapp').map(view), calendars: list.filter(isCalendar).map(view), mailboxes: list.filter(isMailbox).map(view) };
  },
  'POST /api/zernio/choose': async (a, b) => {
    const list = await zernio.listAccounts(a.id);
    if ('whatsapp' in b) {
      const w = list.find((x) => x.id === b.whatsapp && x.platform === 'whatsapp'); if (!w) throw new HttpError(404, 'Ce WhatsApp est introuvable.');
      if (w.id !== a.whatsapp_id) {
        if (one("SELECT 1 FROM leads WHERE account_id = ? AND state IN ('talking', 'booked')", a.id) && a.whatsapp_id) throw new HttpError(409, 'Des discussions sont en cours avec l\'autre numéro.');
        run("UPDATE accounts SET whatsapp_id = ?, whatsapp_name = ?, whatsapp_number = ?, templates = '{}', cursor = NULL, live = 0, warm_since = NULL WHERE id = ?", w.id, w.displayName || w.username, numberOf(w), a.id);
      }
    }
    if ('mailbox' in b) {
      const c = b.mailbox ? list.find((x) => x.id === b.mailbox && isMailbox(x)) : null;
      if (b.mailbox && !c) throw new HttpError(404, 'Cette boîte mail est introuvable.');
      run('UPDATE accounts SET mailbox_id = ?, mailbox_name = ? WHERE id = ?', c?.id ?? null, c ? c.username || c.displayName : null, a.id);
    }
    if ('calendar' in b) {
      const c = b.calendar ? list.find((x) => x.id === b.calendar && isCalendar(x)) : null;
      if (b.calendar && !c) throw new HttpError(404, 'Cet agenda est introuvable.');
      if (c) await zernio.busyTimes(a.id, c.id, new Date().toISOString(), new Date(Date.now() + DAY).toISOString()); // la preuve qu'on peut le lire
      run('UPDATE accounts SET calendar_id = ?, calendar_name = ? WHERE id = ?', c?.id ?? null, c ? `${c.platform} ${c.displayName || c.username}` : null, a.id);
    }
    return state(fresh(a));
  },
  'POST /api/ai': async (a, b) => {
    const model = 'model' in b ? (MODELS.includes(b.model) ? b.model : null) : a.ai_model;
    const k = 'key' in b ? String(b.key || '').trim() : null, use = k || (k === null ? engine.aiKeyOf(a) : config.aiKey);
    if (use && !config.demo && (k || model !== a.ai_model)) { try { await ai.test(use, model); } catch (e) { throw new Invalid(e.status === 401 ? 'Claude refuse cette clé.' : e.status === 404 ? 'Cette clé ne donne pas accès à ce modèle.' : `La clé n'a pas pu être vérifiée : ${String(e.message).slice(0, 120)}`); } }
    if (k !== null) run('UPDATE accounts SET ai_key = ? WHERE id = ?', seal(k), a.id);
    run('UPDATE accounts SET ai_model = ? WHERE id = ?', model, a.id);
    return state(fresh(a));
  },
  'POST /api/templates': (a) => submit(a),
  'POST /api/templates/refresh': async (a) => { if (a.whatsapp_id) await engine.locked(a.id, () => engine.refreshTemplates(a.id, true)); return state(fresh(a)); },
  'POST /api/live': (a, b) => {
    if (b.on === true) {
      if (!engine.ready(a)) throw new Invalid('Il reste une étape avant d\'allumer.');
      run('UPDATE accounts SET live = 1, problem = NULL WHERE id = ?', a.id);
    } else run('UPDATE accounts SET live = 0 WHERE id = ?', a.id);
    return state(fresh(a));
  },
  'POST /api/token': (a) => { const t = `set_${token(24)}`; run('UPDATE accounts SET api_token_hash = ? WHERE id = ?', sha(t), a.id); return { token: t }; },
  'POST /api/simulate': (a, b) => simulate(a, b),
  'GET /api/stats': (a, _, { q }) => stats(a.id, engine.profileOf(a), q.get('days')),
  'POST /api/mcp-token': (a) => { const t = `mcp_${token(24)}`; run('UPDATE accounts SET mcp_token_hash = ? WHERE id = ?', sha(t), a.id); return { token: t }; },
  'POST /api/mcp-token/remove': (a) => { run('UPDATE accounts SET mcp_token_hash = NULL WHERE id = ?', a.id); return state(fresh(a)); },
  'POST /api/docs': (a, b) => { addDoc(a, b); return state(fresh(a)); },
  'POST /api/docs/remove': (a, b) => { dropDoc(a, b.id); return state(fresh(a)); },
  'POST /api/files/remove': (a, b) => {
    run('DELETE FROM files WHERE account_id = ? AND id = ?', a.id, Number(b.id) || 0);
    const p = engine.profileOf(a); return saveProfile(a, { followups: p.followups.map((f) => (f.file === Number(b.id) ? { ...f, file: null } : f)) });
  },
  'POST /api/alert-test': async (a) => {
    const p = engine.profileOf(a); if (!p.notifyEmail || !a.mailbox_id) throw new Invalid('Choisissez une boîte mail et une adresse.');
    limit(`mail:${a.id}`, 5, HOUR); await alertMail(a, p, "Essai d'alerte : vous serez prévenu ici quand il faut rappeler quelqu'un."); return {};
  },
  'POST /api/hook': async (a, b) => {
    const url = String(b.url || '').trim(); if (!url) { run('UPDATE accounts SET hook_url = NULL, hook_secret = NULL, hook_error = NULL WHERE id = ?', a.id); return { state: state(fresh(a)) }; }
    limit(`hook:${a.id}`, 20, HOUR);
    const href = checkHookUrl(url), secret = a.hook_secret ? open(a.hook_secret) : `whs_${token(24)}`, test = JSON.stringify({ event: 'test' });
    try { await hookPost.send(href, { 'content-type': 'application/json', 'x-setter-signature': `sha256=${createHmac('sha256', secret).update(test).digest('hex')}` }, test); } catch (e) { throw new Invalid(`Le CRM n'a pas accepté l'essai : ${String(e.message).slice(0, 100)}`); }
    run('UPDATE accounts SET hook_url = ?, hook_secret = ?, hook_error = NULL WHERE id = ?', href, seal(secret), a.id);
    return { state: state(fresh(a)), secret };
  },
  /* Les espaces, l'équipe, la marque */
  'POST /api/spaces': (a) => {
    if (!isAdmin(a) && config.signups !== 'open') throw new HttpError(403, 'Seul le responsable de l\'app peut créer un espace.');
    limit(`space:${a.user.id}`, 20, HOUR); return enter(a, tx(() => team.newSpace(a.user.id)));
  },
  'POST /api/spaces/switch': (a, b) => { if (!team.accessOf(a.user.id, Number(b.id) || 0)) throw new HttpError(404, 'Espace introuvable.'); return enter(a, Number(b.id)); },
  'POST /api/spaces/delete': async (a, b) => {
    const p = engine.profileOf(a), other = team.spacesOf(a.user.id).find((s) => s.id !== a.id);
    if (!other) throw new Invalid('C\'est votre seul espace.');
    if (String(b.name || '').trim() !== (p.company || 'Nouvel espace')) throw new Invalid('Le nom ne correspond pas.');
    enter(a, other.id);
    await engine.locked(a.id, async () => { run('UPDATE accounts SET live = 0 WHERE id = ?', a.id); if (a.zernio) await zernio.revoke(a.id).catch(() => {}); run('DELETE FROM accounts WHERE id = ?', a.id); });
    return state({ ...engine.account(other.id), user: a.user, role: other.role, session: a.session });
  },
  'GET /api/team': (a) => ({ members: team.members(a.id) }),
  'POST /api/invites': (a, b) => { limit(`invite:${a.id}`, 30, HOUR); return { url: `${config.publicUrl}/#invitation=${team.invite(a.id, b.role)}` }; },
  'POST /api/invites/accept': (a, b) => enter(a, team.accept(a.user.id, b.invite)),
  'POST /api/team/remove': (a, b) => { team.removeMember(a.id, Number(b.id) || 0); return { members: team.members(a.id) }; },
  'POST /api/password': (a, b) => {
    limit(`pw:${a.user.id}`, 10, HOUR);
    if (!checkPassword(String(b.old || ''), one('SELECT password FROM users WHERE id = ?', a.user.id).password)) throw new Invalid('L\'ancien mot de passe est faux.');
    run('UPDATE users SET password = ? WHERE id = ?', hashPassword(goodPassword(b.password)), a.user.id); run('DELETE FROM sessions WHERE user_id = ? AND hash != ?', a.user.id, a.session); return {};
  },
  'POST /api/brand': (a, b) => { if (!isAdmin(a)) throw new HttpError(403, 'Seul le responsable de l\'app peut changer la marque.'); team.saveBrand(b); return state(fresh(a)); },
  'GET /api/leads': (a) => {
    const p = engine.profileOf(a);
    const rows = all('SELECT * FROM leads WHERE account_id = ? ORDER BY max(coalesce(last_in_at, 0), coalesce(last_out_at, 0), created_at) DESC LIMIT 300', a.id).map((l) => leadRow(l, p));
    const upcoming = all("SELECT b.start_at, b.link, l.id, l.name, l.phone FROM bookings b JOIN leads l ON l.id = b.lead_id WHERE b.account_id = ? AND b.status = 'booked' AND b.end_at > ? ORDER BY b.start_at LIMIT 50", a.id, clock.now()).map((b) => ({ id: b.id, name: b.name, phone: b.phone, label: label(b.start_at, p.tz), link: b.link }));
    const past = all("SELECT b.start_at, l.id, l.name FROM bookings b JOIN leads l ON l.id = b.lead_id WHERE b.account_id = ? AND b.status = 'booked' AND b.outcome IS NULL AND b.end_at <= ? AND b.end_at > ? ORDER BY b.start_at DESC LIMIT 20", a.id, clock.now(), clock.now() - 30 * DAY).map((b) => ({ id: b.id, name: b.name, label: label(b.start_at, p.tz) }));
    const warm = engine.newPeopleCap(a), waiting = rows.filter((r) => r.state === 'new' && !r.callReason).length;
    return { past, warm: a.live && warm.day && waiting && engine.openedToday(a) >= warm.cap ? { ...warm, waiting } : null, space: a.id, rev: revOf(a), leads: rows, calls: rows.filter((r) => r.callReason).sort((x, y) => y.callSince - x.callSince), upcoming, live: Boolean(a.live), problem: a.problem };
  },
  'POST /api/leads/add': (a, b) => { const r = engine.addLead(a, { name: b.name, phone: b.phone, email: b.email, note: b.note, campaign: b.campaign, consent: b.consent === true, consentText: b.consentText, source: 'ajout à la main' }); if (r.status === 'stopped') throw new HttpError(409, 'Cette personne a dit stop. On ne peut plus lui écrire.'); return r; },
  'GET /api/leads/:id': (a, _, { id }) => ({ ...leadRow(mine(a, id), engine.profileOf(a)), messages: all('SELECT dir, author, text, action, reason, at, status, error FROM messages WHERE lead_id = ? ORDER BY at, id', Number(id)) }),
  'POST /api/leads/:id/send': async (a, b, { id }) => {
    const l = mine(a, id), text = String(b.text || '').trim().slice(0, 2000); if (!text) throw new Invalid('Le message est vide.');
    if (l.state === 'stopped') throw new HttpError(409, 'Cette personne a dit stop.');
    if (!engine.windowOpen(l)) throw new HttpError(409, 'WhatsApp interdit d\'écrire librement plus de 24 h après son dernier message.');
    if (!a.live) throw new HttpError(409, 'L\'agent est en pause : allumez-le pour écrire d\'ici, ou écrivez depuis votre téléphone.');
    const key = b.once ? `${l.id}:${String(b.once).slice(0, 60)}` : null; if (key && sentOnce.has(key)) { await sentOnce.get(key); return {}; } // la réponse s'était perdue : le message est déjà parti
    const go = engine.humanSend(a, l, text).then((m) => { if (!m || m.status === 'failed') throw new HttpError(502, m?.error || 'Le message n\'est pas parti.'); });
    if (key) { sentOnce.set(key, go); if (sentOnce.size > 500) sentOnce.delete(sentOnce.keys().next().value); }
    try { await go; } catch (e) { sentOnce.delete(key); throw e; }
    return {};
  },
  'POST /api/leads/:id/take': (a, _, { id }) => { mine(a, id); run("UPDATE leads SET state = 'human', reply_due = NULL WHERE id = ? AND state != 'stopped'", Number(id)); return {}; },
  'POST /api/leads/:id/release': (a, _, { id }) => { const l = mine(a, id); if (l.state === 'human') run('UPDATE leads SET state = ?, called = 0, call_reason = NULL, replies = 0 WHERE id = ?', engine.bookingOf(l.id) ? 'booked' : l.opened_at ? 'talking' : 'new', l.id); return {}; },
  'POST /api/leads/:id/called': (a, _, { id }) => { mine(a, id); run('UPDATE leads SET called = 1, call_reason = NULL WHERE id = ?', Number(id)); return {}; },
  'POST /api/leads/:id/quiet': (a, b, { id }) => { mine(a, id); run('UPDATE leads SET quiet = ? WHERE id = ?', b.on === true ? 1 : 0, Number(id)); return {}; },
  'POST /api/leads/:id/niche': (a, b, { id }) => { mine(a, id); run('UPDATE leads SET niche = ? WHERE id = ?', engine.profileOf(a).niches.find((n) => n.id === b.niche)?.id || null, Number(id)); return {}; },
  'POST /api/leads/:id/outcome': async (a, b, { id }) => ({ sent: Boolean(await engine.setOutcome(a, mine(a, id), b.result)) }),
  'POST /api/leads/:id/stop': (a, _, { id }) => { engine.stopLead(mine(a, id)); return {}; },
  'POST /api/leads/:id/delete': (a, _, { id }) => engine.locked(a.id, () => { run('DELETE FROM leads WHERE id = ?', mine(a, id).id); return {}; }),
};
/** Ce qu'un simple membre peut faire : voir et suivre les discussions, rien d'autre. */
/** Un lecteur regarde ; un membre écrit aussi ; un responsable règle tout. */
const READER = /^(GET \/api\/(me|leads|leads\/:id|stats)|POST \/api\/(logout|password|invites\/accept|spaces\/switch))$/;
const MEMBER = /^(GET \/api\/(me|leads|leads\/:id|stats)|POST \/api\/(logout|password|invites\/accept|spaces\/switch|leads\/add|leads\/:id\/(send|take|release|called|stop|quiet|outcome)))$/;
const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'];
const numberOf = (x) => { const d = String(x.username || '').replace(/[\s().+-]/g, ''); return /^\d{8,15}$/.test(d) ? d : null; };
const isMailbox = (x) => ['google', 'microsoft', 'imap'].includes(x.platform);
const goodPassword = (v) => { const s = String(v || ''); if (s.length < 8 || s.length > 200) throw new Invalid('Le mot de passe doit faire au moins 8 caractères.'); return s; };
/** Passer dans un autre espace. */
function enter(a, id) { run('UPDATE sessions SET account_id = ? WHERE hash = ?', id, a.session); return state({ ...engine.account(id), user: a.user, role: team.accessOf(a.user.id, id), session: a.session }); }
function saveProfile(a, b) {
  const old = engine.profileOf(a), p = cleanProfile(b, old), files = new Set(engine.filesOf(a.id).map((f) => f.id));
  if (p.followups.some((f) => f.file && !files.has(f.file))) throw new Invalid('Le fichier d\'une relance n\'existe plus.');
  run('UPDATE accounts SET profile = ? WHERE id = ?', JSON.stringify(p), a.id);
  // On ne regarde que ce qui arrive après l'allumage : jamais les anciennes discussions ni les vieux formulaires.
  if (p.inbound !== old.inbound) run('UPDATE accounts SET inbound_since = ? WHERE id = ?', p.inbound === 'off' ? null : clock.now(), a.id);
  if (p.forms !== old.forms) run('UPDATE accounts SET forms_since = ? WHERE id = ?', p.forms ? clock.now() : null, a.id);
  return state(fresh(a));
}
async function submit(a) {
  if (!a.whatsapp_id) throw new Invalid('Branchez d\'abord WhatsApp.');
  if (!engine.checklist(a).profile) throw new Invalid('Finissez d\'abord la fiche.');
  await engine.locked(a.id, () => engine.submitTemplates(a.id));
  return state(fresh(a));
}
function addDoc(a, b) {
  const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 80), text = String(b.text || '').replace(/\r\n?/g, '\n').trim();
  if (!name || !text) throw new Invalid('Il manque le nom ou le texte.');
  if (text.length + (one('SELECT sum(length(text)) AS n FROM docs WHERE account_id = ?', a.id).n || 0) > 60_000) throw new Invalid('Les documents font 60 000 signes au plus en tout.');
  return { id: Number(run('INSERT INTO docs (account_id, name, text, created_at) VALUES (?, ?, ?, ?)', a.id, name, text, clock.now()).lastInsertRowid) };
}
const dropDoc = (a, id) => ({ retire: run('DELETE FROM docs WHERE account_id = ? AND id = ?', a.id, Number(id) || 0).changes > 0 });
const FILES = { 'image/jpeg': ['image', 5], 'image/png': ['image', 5], 'video/mp4': ['video', 16], 'audio/mpeg': ['audio', 16], 'audio/mp4': ['audio', 16], 'audio/aac': ['audio', 16], 'audio/ogg': ['audio', 16], 'application/pdf': ['file', 16] };
async function addFile(a, req, q) {
  const type = (req.headers['content-type'] || '').split(';')[0].replace('audio/x-m4a', 'audio/mp4'), rule = FILES[type];
  if (!rule) throw new Invalid('Formats acceptés : PDF, JPEG, PNG, MP4, MP3, M4A, AAC et OGG.');
  const name = String(q.get('name') || '').replace(/\s+/g, ' ').trim().slice(0, 80), when = String(q.get('when') || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!name || !when) throw new Invalid('Il manque le nom ou le moment où l\'envoyer.');
  if (!a.zernio) throw new Invalid('Connectez d\'abord Zernio.');
  if (engine.filesOf(a.id).length >= 20) throw new Invalid('20 fichiers au plus.');
  limit(`file:${a.id}`, 40, HOUR);
  const data = await bytes(req, rule[1] * 1e6), filename = (String(q.get('filename') || '').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(-100) || 'fichier');
  if (!data.length) throw new Invalid('Ce fichier est vide.');
  const url = await zernio.upload(a.id, { bytes: data, type, filename }, `fichier-${sha(data).slice(0, 40)}`);
  run('INSERT INTO files (account_id, name, use_when, type, url, filename, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', a.id, name, when, rule[0], url, filename, data.length, clock.now());
  return state(fresh(a));
}
export async function simulate(a, b) {
  limit(`sim:${a.id}`, 120, HOUR);
  if (!engine.checklist(a).profile) throw new Invalid('Finissez d\'abord la fiche.');
  if (!engine.checklist(a).ai) throw new Invalid('Ajoutez d\'abord la clé de l\'IA.');
  const p = forNiche(engine.profileOf(a), b.niche), files = engine.filesOf(a.id), specs = engine.specsOf(a), inbound = b.inbound === true;
  const h = (Array.isArray(b.history) ? b.history : []).slice(-40).map((m) => ({ dir: m.dir === 'in' ? 'in' : 'out', text: String(m.text || '').slice(0, 1500) }));
  if (h.at(-1)?.dir !== 'in') throw new Invalid('Écrivez un message.');
  const { slots, dates } = await slotsFor(a, p, h, { offered: (Array.isArray(b.offered) ? b.offered : []).filter((c) => /^\d{4}-\d{4}$/.test(c)).slice(-20) }), known = new Set(slots.map((s) => s.code));
  const offered = (Array.isArray(b.offered) ? b.offered : []).filter((c) => known.has(c)), sentFiles = (Array.isArray(b.sentFiles) ? b.sentFiles : []).map(Number).filter(Boolean);
  let out;
  try { out = await think({ key: engine.aiKeyOf(a), model: a.ai_model, profile: p, history: inbound ? h : [{ dir: 'out', text: (specs[`opening@${b.niche}`] || specs.opening).text }, ...h], slots, dates, offered, files, docs: engine.docsOf(a.id), sentFiles, introduce: inbound && !h.some((m) => m.dir === 'out') }); } catch (e) { throw new HttpError(502, `L'IA n'a pas répondu : ${String(e.message).slice(0, 160)}`); }
  run('UPDATE accounts SET tested = 1 WHERE id = ?', a.id);
  const s = slots.find((x) => x.code === out.creneau), f = files.find((x) => `F${x.id}` === out.fichier), pass = `${out.intro ? `${out.intro} ` : ''}${handText(p)}`;
  return { action: out.action, reason: out.raison, offered: [...offered, ...out.proposes], file: f?.name || null, sentFiles: f ? [...sentFiles, f.id] : sentFiles,
    message: out.action === 'fixer' ? `${out.intro ? `${out.intro} ` : ''}C'est noté, ${s.label}.` : out.action === 'passer' ? pass : out.message || pass };
}
export const TOOLS = tools({ state, saveProfile, submit, simulate, addDoc, dropDoc, profile: engine.profileOf, stats: (a, d) => stats(a.id, engine.profileOf(a), d), pause: (a) => run('UPDATE accounts SET live = 0 WHERE id = ?', a.id) });
const isCalendar = (x) => /google|microsoft|outlook|gmail/i.test(x.platform) && !/ads|business|chat|analytics|drive/i.test(x.platform);
async function afterConnect(id) {
  const list = (await zernio.listAccounts(id)).filter((x) => x.platform === 'whatsapp' && x.isActive);
  const a = engine.account(id);
  if (list.length === 1 && !a.whatsapp_id) run('UPDATE accounts SET whatsapp_id = ?, whatsapp_name = ?, whatsapp_number = ? WHERE id = ?', list[0].id, list[0].displayName || list[0].username, numberOf(list[0]), id);
  run('UPDATE accounts SET problem = NULL WHERE id = ?', id);
}

/* ---------- Le formulaire public ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function formPage(a) {
  const p = engine.profileOf(a);
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.company)}</title><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/brand.css"></head><body class="public"><main class="sheet">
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
  if (m === 'GET' && path === '/health') return reply(res, 200, { ok: true, app: 'setter-by-kyan', demo: config.demo, place: PLACE, ...(process.env.SETTER_RUN ? { run: sha(process.env.SETTER_RUN) } : {}) });
  if (m === 'GET' && path === '/') { // la marque se voit dès l'écran de connexion
    const b = team.brand();
    return reply(res, 200, file('index.html').toString().replace('<title>Setter by Kyan', () => `<title>${esc(b.name)}`).replace(/<link rel="icon"[^>]*>/, (x) => (b.logo ? `<link rel="icon" href="/brand/logo?${b.logo}">` : x)), 'text/html');
  }
  if (m === 'GET' && path === '/brand.css') return reply(res, 200, team.brandCss(), 'text/css');
  if (m === 'GET' && path === '/brand/logo') { const l = team.logo(); if (!l) throw new HttpError(404, 'Introuvable.'); res.writeHead(200, { 'content-type': l.type, 'cache-control': 'public, max-age=3600' }); return res.end(l.bytes); }
  if (m === 'GET' && STATIC[path]) { const [f, t] = STATIC[path]; return reply(res, 200, file(f), t); }
  const form = path.match(/^\/f\/([\w-]+)$/);
  if (form) {
    const a = one('SELECT * FROM accounts WHERE slug = ?', form[1]); if (!a || !engine.profileOf(a).company) throw new HttpError(404, 'Page introuvable.');
    if (m === 'GET') return reply(res, 200, formPage(a), 'text/html');
    if (m === 'POST') {
      limit(`form:${ipOf(req)}`, 10, HOUR); limit(`formall:${a.id}`, 200, HOUR);
      const b = await body(req);
      engine.addLead(a, { name: b.name, phone: b.phone, email: b.email, note: b.note, consent: b.consent === true, consentText: consentText(engine.profileOf(a)), source: 'formulaire', campaign: b.campaign });
      return reply(res, 200, {}); // la même réponse dans tous les cas : on ne dit pas qui est déjà connu
    }
  }
  if (path === '/mcp') {
    if (m !== 'POST') { res.setHeader('allow', 'POST'); throw new HttpError(405, 'Method not allowed'); }
    if (req.headers.origin && req.headers.origin !== origin) throw new HttpError(403, 'Origine refusée.');
    limit(`mcp:${ipOf(req)}`, 600, HOUR);
    const t = (req.headers.authorization || '').replace(/^Bearer /, ''), a = t && one('SELECT * FROM accounts WHERE mcp_token_hash = ?', sha(t));
    if (!a) { res.setHeader('www-authenticate', 'Bearer'); throw new HttpError(401, 'Clé inconnue.'); }
    const out = await handleMcp(a, await body(req), TOOLS);
    if (!out) { res.writeHead(202); return res.end(); }
    return reply(res, 200, out);
  }
  if (!path.startsWith('/api/')) throw new HttpError(404, 'Page introuvable.');
  // Les demandes venues d'un autre outil : une clé, pas de session.
  if (m === 'POST' && (path === '/api/leads' || path === '/api/status')) {
    limit(`api:${ipOf(req)}`, 300, HOUR);
    const t = (req.headers.authorization || '').replace(/^Bearer /, ''), a = t && one('SELECT * FROM accounts WHERE api_token_hash = ?', sha(t));
    if (!a) throw new HttpError(401, 'Clé inconnue.');
    const b = await body(req);
    if (path === '/api/status') { // le CRM dit ce qui s'est passé
      const l = one('SELECT * FROM leads WHERE account_id = ? AND phone = ?', a.id, normalPhone(b.phone, engine.profileOf(a).prefix)); if (!l) throw new HttpError(404, 'Personne inconnue.');
      return reply(res, 200, { sent: Boolean(await engine.setOutcome(a, l, b.status)) });
    }
    const r = engine.addLead(a, { name: b.name, phone: b.phone, email: b.email, note: b.note, source: b.source || 'api', campaign: b.campaign, consent: b.consent === true, consentText: b.consent_text });
    return reply(res, r.status === 'new' ? 201 : 200, { status: r.status });
  }
  if (m === 'POST' && req.headers.origin !== origin) throw new HttpError(403, `Ouvrez l'app à l'adresse ${config.publicUrl}`);
  if (m === 'GET' && path === '/api/start') return reply(res, 200, { signup: signupOpen(), logged: Boolean(session(req)), demo: config.demo, brand: team.brand() });
  if (m === 'POST' && (path === '/api/signup' || path === '/api/login')) {
    const b = await body(req), email = String(b.email || '').trim().toLowerCase(), pw = String(b.password || '');
    limit(`auth:${ipOf(req)}`, 15, HOUR / 4); limit(`auth:${email}`, 15, HOUR / 4);
    const joined = (userId) => (b.invite ? team.accept(userId, b.invite) : null);
    const open_ = (id, space) => { login(res, id, space); return reply(res, 200, state({ ...engine.account(space), user: { id, email }, role: team.accessOf(id, space) })); };
    if (path === '/api/login') {
      const u = one('SELECT * FROM users WHERE email = ?', email);
      if (!checkPassword(pw, u?.password || DUMMY) || !u) throw new HttpError(401, 'Mail ou mot de passe faux.');
      const space = joined(u.id) || team.spacesOf(u.id)[0]?.id; if (!space) throw new HttpError(403, 'Vous n\'avez plus accès à un espace. Demandez une invitation.');
      return open_(u.id, space);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Invalid("L'adresse mail est fausse.");
    const h = hashPassword(goodPassword(pw));
    const add = () => {
      if (one('SELECT 1 FROM users WHERE email = ?', email)) throw new HttpError(409, 'Ce compte existe déjà. Connectez-vous.');
      return Number(run('INSERT INTO users (email, password, created_at) VALUES (?, ?, ?)', email, h, Date.now()).lastInsertRowid);
    };
    if (b.invite) { // une invitation ouvre un compte sans créer d'espace
      if (!team.inviteOf(b.invite)) throw new Invalid('Cette invitation a expiré. Demandez-en une autre.');
      const id = add(); return open_(id, joined(id));
    }
    const [id, space] = tx(() => { if (!signupOpen()) throw new HttpError(403, 'Les inscriptions sont fermées.'); const u = add(); return [u, team.newSpace(u)]; });
    return open_(id, space);
  }
  const a = session(req); if (!a) throw new HttpError(401, 'Connectez-vous.');
  if (m === 'GET' && path === '/api/zernio/callback') {
    if (a.role !== 'owner') throw new HttpError(403, 'Réservé au responsable.');
    let err = url.searchParams.get('error') ? 'Vous avez refusé la connexion.' : null;
    if (!err && url.searchParams.has('iss') && url.searchParams.get('iss') !== config.zernioWeb) err = 'Réponse inattendue.';
    if (!err) try { await zernio.finishOauth(a.id, url.searchParams.get('state'), url.searchParams.get('code')); await afterConnect(a.id); } catch (e) { err = e.message; }
    res.writeHead(303, { location: err ? `/#reglages?erreur=${encodeURIComponent(err)}` : '/#reglages' }); return res.end();
  }
  const idm = path.match(/^\/api\/leads\/(\d+)(\/\w+)?$/);
  const name = `${m} ${idm ? `/api/leads/:id${idm[2] || ''}` : path}`;
  if (a.role !== 'owner' && !(a.role === 'member' ? MEMBER : READER).test(name)) throw new HttpError(403, a.role === 'reader' ? 'Votre accès permet seulement de lire.' : 'Réservé au responsable de cet espace.');
  if (name === 'POST /api/files') return reply(res, 200, await addFile(a, req, url.searchParams));
  if (!Object.hasOwn(routes, name)) throw new HttpError(404, 'Introuvable.');
  reply(res, 200, await routes[name](a, m === 'POST' ? await body(req) : {}, { id: idm?.[1], res, q: url.searchParams }));
}
const sentOnce = new Map();
const DUMMY = hashPassword(token());
const PLACE = sha(realpathSync(config.dataDir)); // pour que l'outil des skills reconnaisse cette app parmi d'autres, sans montrer le dossier
export const server = http.createServer((req, res) => handle(req, res).catch((e) => {
  if (res.headersSent) return res.end();
  if (e instanceof HttpError) return reply(res, e.status, { error: e.message });
  if (e instanceof Invalid) return reply(res, 400, { error: e.message });
  if (e instanceof zernio.ZernioError) return reply(res, 502, { error: e.status === 401 ? 'Zernio refuse l\'accès. Reconnectez-le.' : `Zernio : ${e.message}` });
  console.error(e); reply(res, 500, { error: 'Une erreur est arrivée. Réessayez.' });
}));
export function start() {
  if (!alone()) { console.error('Une autre app Setter by Kyan est déjà allumée sur ces données. Arrêtez-la d\'abord (Ctrl + C dans sa fenêtre), puis recommencez.'); process.exit(1); }
  return new Promise((ok) => server.listen(config.port, config.host, () => { console.log(`Setter by Kyan est prêt : ${config.publicUrl}`); ok(engine.startLoop(config.demo ? 1500 : 10e3)); }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await start();

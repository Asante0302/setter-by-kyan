// Le moteur : il lit les réponses, décide quoi faire, et envoie. Un seul passage à la fois par compte.
import { randomUUID } from 'node:crypto';
import { one, all, run, tx } from './db.js';
import { open, sha } from './crypto.js';
import { clock, MIN, HOUR, DAY } from './clock.js';
import { config } from './config.js';
import * as zernio from './zernio.js';
import { think, STOP, ASKS_AI, truth } from './brain.js';
import { freeSlots, shortlist, label, whenText, followupTime, local } from './slots.js';
import { EMPTY, templateSpecs, missing, normalPhone, Invalid } from './profile.js';

export const profileOf = (a) => ({ ...EMPTY, ...JSON.parse(a.profile) });
export const aiKeyOf = (a) => open(a.ai_key) || config.aiKey;
export const account = (id) => one('SELECT * FROM accounts WHERE id = ?', id);
export const lead = (id) => one('SELECT * FROM leads WHERE id = ?', id);
const history = (id) => all("SELECT * FROM messages WHERE lead_id = ? AND status IN ('sent', 'sending') ORDER BY at, id", id);
const bookingOf = (id) => one("SELECT * FROM bookings WHERE lead_id = ? AND status = 'booked' AND end_at > ? ORDER BY start_at LIMIT 1", id, clock.now());
const phoneHash = (accountId, phone) => sha(`${accountId}:${phone}`);
export const isStopped = (accountId, phone) => Boolean(one('SELECT 1 FROM stops WHERE account_id = ? AND phone_hash = ?', accountId, phoneHash(accountId, phone)));
const dayKey = (p) => { const l = local(clock.now(), p.tz); return `${l.y}-${l.m}-${l.d}`; };
const count = (id, p, field, n = 1) => run(`INSERT INTO usage (account_id, day, ${field}) VALUES (?, ?, ?) ON CONFLICT (account_id, day) DO UPDATE SET ${field} = ${field} + excluded.${field}`, id, dayKey(p), n);
const used = (id, p) => one('SELECT * FROM usage WHERE account_id = ? AND day = ?', id, dayKey(p)) || { ai: 0, sent: 0 };
const toYou = (p) => (p.tone === 'tu' ? 'te' : 'vous');

/** Mettre quelqu'un dans la liste « À rappeler ». */
export function askCall(l, reason) {
  const cur = lead(l.id);
  if (cur.no_call && !/écri/.test(reason)) reason = `Ne veut pas être appelé, à reprendre par écrit. ${reason}`;
  run('UPDATE leads SET call_reason = ?, call_since = ?, called = 0 WHERE id = ?', reason.slice(0, 400), clock.now(), l.id);
  notify(l.account_id, `${cur.name} : ${reason.slice(0, 400)}`);
}
/** Prévenir l'équipe sur Discord ou Slack, si une adresse est réglée. */
function notify(accountId, text) {
  const url = profileOf(account(accountId)).notifyUrl;
  if (url) fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { 'content-type': 'application/json' }, body: JSON.stringify(url.includes('slack') ? { text } : { content: text, allowed_mentions: { parse: [] } }) })
    .then((r) => { if (!r.ok) console.error(`[compte ${accountId}] alerte refusée : ${r.status}`); }).catch((e) => console.error(`[compte ${accountId}] alerte impossible : ${e.message}`));
}
export function stopLead(l) {
  tx(() => {
    run('INSERT OR IGNORE INTO stops VALUES (?, ?, ?)', l.account_id, phoneHash(l.account_id, l.phone), clock.now());
    run("UPDATE leads SET state = 'stopped', reply_due = NULL, call_reason = NULL WHERE id = ?", l.id);
    run("UPDATE messages SET status = 'cancelled' WHERE lead_id = ? AND status = 'sending'", l.id);
  });
}

/** Une nouvelle demande. Sans accord écrit, on refuse. */
export function addLead(a, input) {
  const p = profileOf(a);
  const name = String(input.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name) throw new Invalid('Il manque le nom.');
  if (input.consent !== true) throw new Invalid("Il manque l'accord de la personne pour être recontactée sur WhatsApp.");
  const consentText = String(input.consentText || '').trim().slice(0, 1000);
  if (consentText.length < 10) throw new Invalid("Il manque le texte exact de l'accord donné par la personne.");
  const phone = normalPhone(input.phone, p.prefix);
  const email = String(input.email || '').trim().slice(0, 200) || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Invalid("L'adresse mail est fausse.");
  if (isStopped(a.id, phone)) return { status: 'stopped' }; // un stop est définitif, même si le numéro revient
  const note = String(input.note || '').trim().slice(0, 1000) || null, now = clock.now();
  const old = one('SELECT * FROM leads WHERE account_id = ? AND phone = ?', a.id, phone);
  if (old) {
    run('UPDATE leads SET note = coalesce(?, note), email = coalesce(?, email) WHERE id = ?', note, email, old.id);
    if (old.state !== 'new' && old.state !== 'booked') askCall(old, 'A rempli le formulaire une nouvelle fois.');
    return { status: 'known', id: old.id };
  }
  const r = run('INSERT INTO leads (account_id, name, phone, email, note, source, consent_text, consent_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    a.id, name, phone, email, note, String(input.source || 'formulaire').slice(0, 60), consentText, now, now);
  return { status: 'new', id: Number(r.lastInsertRowid) };
}

/* ---------- Envoyer ---------- */

const windowOpen = (l) => l.last_in_at && clock.now() - l.last_in_at < DAY - 5 * MIN;

/** La seule porte de sortie. Rend la raison d'un refus, ou null si le message peut partir. */
function blocked(a, l, kind) {
  if (!a.live) return "l'agent est en pause";
  if (kind === 'stopped') return null; // la seule réponse permise après un stop : l'accusé de réception
  if (isStopped(a.id, l.phone)) return 'la personne a dit stop';
  if (kind !== 'human' && l.state === 'human') return 'un humain a pris la main';
  if (used(a.id, profileOf(a)).sent >= profileOf(a).dailyCap) return 'le plafond du jour est atteint';
  return null;
}
/** text = message libre (dans les 24 h) ; tpl = modèle accepté par WhatsApp (tout le temps). */
async function send(a, l, { text, tpl, values = [], kind = 'agent', action = null, reason = null }) {
  a = account(a.id); l = lead(l.id);
  if (blocked(a, l, kind)) return null;
  if (l.conversation_id && (tpl || kind === 'human')) { // relire juste avant : un stop a pu arriver pendant une coupure
    const before = l.last_in_at;
    await read(a, l); l = lead(l.id);
    if (blocked(a, l, kind) || (tpl?.startsWith('followup') && l.last_in_at !== before)) return null;
  }
  let payload, shown = text;
  if (tpl) {
    const t = JSON.parse(a.templates)[tpl]?.active;
    if (!t) return null;
    shown = values.reduce((s, v, i) => s.replace(`{{${i + 1}}}`, v), t.text);
    const template = { name: t.name, language: 'fr', ...(values.length ? { components: [{ type: 'body', parameters: values.map((v) => ({ type: 'text', text: v })) }] } : {}) };
    payload = l.conversation_id ? { conversationId: l.conversation_id, template } : { accountId: a.whatsapp_id, to: l.phone, template };
  } else {
    if (!windowOpen(l)) return null; // WhatsApp refuse un message libre après 24 h
    payload = { conversationId: l.conversation_id, message: text, linkPreview: false };
  }
  const r = run("INSERT INTO messages (lead_id, dir, author, text, action, reason, at, key, status, payload) VALUES (?, 'out', ?, ?, ?, ?, ?, ?, 'sending', ?)",
    l.id, kind === 'human' ? 'human' : 'agent', shown, action || tpl || null, reason, clock.now(), randomUUID(), JSON.stringify({ ...payload, _kind: kind }));
  await deliver(a, one('SELECT * FROM messages WHERE id = ?', r.lastInsertRowid));
  return one('SELECT * FROM messages WHERE id = ?', r.lastInsertRowid);
}
/** La même clé à chaque essai : Zernio n'envoie jamais deux fois le même message. */
async function deliver(a, m) {
  const l = lead(m.lead_id), { _kind, ...body } = JSON.parse(m.payload);
  if (blocked(account(a.id), l, _kind) || (!body.template && !windowOpen(l))) return run("UPDATE messages SET status = 'cancelled', error = 'annulé avant le départ' WHERE id = ?", m.id);
  try {
    const r = await zernio.send(a.id, body, m.key);
    tx(() => {
      run("UPDATE messages SET status = 'sent', remote_id = ?, at = ? WHERE id = ?", r.messageId || null, clock.now(), m.id);
      run('UPDATE leads SET conversation_id = coalesce(?, conversation_id), last_out_at = ?, opened_at = coalesce(opened_at, ?) WHERE id = ?', r.conversationId || null, clock.now(), clock.now(), l.id);
      count(a.id, profileOf(a), 'sent');
    });
  } catch (e) {
    if (!(e instanceof zernio.ZernioError)) throw e;
    run('UPDATE messages SET tries = tries + 1, error = ? WHERE id = ?', e.message.slice(0, 300), m.id);
    if (e.status === 401 || e.status === 402 || e.code === 'reconnect_required' || e.code === 'account_disconnected') throw e; // problème de compte : on garde le message
    if (e.retryable && m.tries < 4) return;
    run("UPDATE messages SET status = 'failed' WHERE id = ?", m.id);
    if (e.code === 'recipient_opted_out') return stopLead(l);
    run("UPDATE leads SET state = 'human', reply_due = NULL WHERE id = ?", l.id);
    askCall(l, `Le message n'est pas parti : ${e.message}`);
  }
}

/* ---------- Lire ---------- */

const when = (m) => Date.parse(m.sentAt || m.createdAt || '') || clock.now();
function bodyOf(m) {
  const t = (m.message || '').trim(), k = m.attachments?.[0]?.type;
  if (t) return t.slice(0, 4000);
  return k === 'audio' ? '[message vocal]' : k === 'image' ? '[image]' : k ? '[fichier]' : '[message illisible]';
}
async function read(a, l) {
  let msgs;
  try { msgs = await zernio.lastMessages(a.id, l.conversation_id); } catch (e) {
    if (e.status !== 404) throw e;
    run("UPDATE leads SET state = 'human', reply_due = NULL WHERE id = ? AND state != 'stopped'", l.id);
    if (l.state !== 'stopped' && l.state !== 'human') askCall(l, 'Sa discussion est introuvable dans Zernio.');
    return;
  }
  const known = new Set(all('SELECT remote_id FROM messages WHERE lead_id = ? AND remote_id IS NOT NULL', l.id).map((r) => r.remote_id));
  for (const m of msgs) {
    if (known.has(m.id) || when(m) < l.opened_at - MIN) continue; // jamais l'historique d'avant l'accord
    if (m.direction === 'incoming') { await incoming(a, lead(l.id), m); continue; }
    // Un message parti sans que l'on connaisse son numéro : est-ce le nôtre ?
    const ours = one("SELECT id FROM messages WHERE lead_id = ? AND dir = 'out' AND remote_id IS NULL AND (text = ? OR (? = 'api' AND abs(at - ?) < 180000)) ORDER BY id LIMIT 1", l.id, m.message || '', m.sentVia || '', when(m));
    if (ours) { run("UPDATE messages SET remote_id = ?, status = 'sent' WHERE id = ?", m.id, ours.id); continue; }
    run("INSERT OR IGNORE INTO messages (lead_id, dir, author, text, at, remote_id) VALUES (?, 'out', 'human', ?, ?, ?)", l.id, bodyOf(m), when(m), m.id);
    if (!['stopped', 'human'].includes(lead(l.id).state)) run("UPDATE leads SET state = 'human', reply_due = NULL, call_reason = NULL WHERE id = ?", l.id);
  }
}
async function incoming(a, l, m) {
  const text = bodyOf(m), at = when(m), p = profileOf(a);
  const r = run("INSERT OR IGNORE INTO messages (lead_id, dir, author, text, at, remote_id) VALUES (?, 'in', 'person', ?, ?, ?)", l.id, text, at, m.id);
  if (!r.changes) return;
  run('UPDATE leads SET last_in_at = max(coalesce(last_in_at, 0), ?) WHERE id = ?', at, l.id);
  if (l.state === 'stopped') return;
  if (STOP.test(text)) return confirmStop(a, l, text);
  if (/pas de r[ée]ponse depuis/i.test(l.call_reason || '')) run('UPDATE leads SET call_reason = NULL WHERE id = ?', l.id);
  if (l.state === 'human') return askCall(l, `A écrit : « ${text.slice(0, 200)} »`);
  // Entre 30 secondes et 1 min 30, compté depuis son dernier message : elle a le temps de finir sa phrase.
  const wait = config.demo ? 3000 : 30e3 + Math.random() * 60e3;
  run("UPDATE leads SET state = CASE WHEN state = 'booked' THEN 'booked' ELSE 'talking' END, reply_due = ?, failures = 0 WHERE id = ?", clock.now() + wait, l.id);
}
async function confirmStop(a, l, text) {
  stopLead(l);
  await send(a, l, { text: profileOf(a).tone === 'tu' ? "C'est noté, tu ne recevras plus rien." : "C'est noté, vous ne recevrez plus rien.", kind: 'stopped', action: 'stop', reason: `A écrit : « ${text.slice(0, 200)} »` });
}

/* ---------- Répondre ---------- */

const MAX_REPLIES = 25, MAX_AI_DAY = 600;
async function handOver(a, l, reason, text) {
  const p = profileOf(a);
  await send(a, l, { text: text || `Je préviens l'équipe, on ${toYou(p)} répond directement.`, action: 'passer', reason });
  run("UPDATE leads SET state = 'human', reply_due = NULL WHERE id = ? AND state != 'stopped'", l.id);
  askCall(l, reason);
}
async function reply(a, l) {
  const p = profileOf(a), booking = bookingOf(l.id), cutoff = l.last_in_at;
  if (blocked(a, l, 'agent')) return; // plafond du jour atteint : on répondra au prochain passage possible
  if (!windowOpen(l)) { // l'app était éteinte trop longtemps : WhatsApp ne permet plus de répondre librement
    run("UPDATE leads SET state = 'human', reply_due = NULL WHERE id = ?", l.id);
    return askCall(l, "A écrit il y a plus de 24 h sans réponse : WhatsApp ne permet plus de lui répondre librement.");
  }
  if (l.replies >= MAX_REPLIES || used(a.id, p).ai >= MAX_AI_DAY) return handOver(a, l, 'La discussion est trop longue pour l\'agent.');
  let slots, out;
  try {
    slots = shortlist(await freeSlots(a, p, { ignoreLead: l.id }));
    out = await think({ key: aiKeyOf(a), profile: p, history: history(l.id), slots, offered: JSON.parse(l.offered), booking, lead: l });
    count(a.id, p, 'ai', out.calls);
  } catch (e) {
    count(a.id, p, 'ai');
    console.error(`[compte ${a.id}] réponse impossible :`, e.message);
    await read(a, l); l = lead(l.id);
    if (!l.reply_due) return; // elle a dit stop, ou un humain a répondu
    if (l.failures < 2) return run('UPDATE leads SET failures = failures + 1, reply_due = ? WHERE id = ?', clock.now() + 2 * MIN, l.id);
    return handOver(a, l, `L'agent est en panne : ${String(e.message).slice(0, 150)}`, `${ASKS_AI.test(history(l.id).findLast((m) => m.dir === 'in')?.text || '') ? truth(p) : 'Bien reçu, merci.'} On ${toYou(p)} répond directement.`);
  }
  // Elle a pu écrire pendant que l'IA réfléchissait : on relit avant d'envoyer.
  await read(a, l);
  l = lead(l.id);
  if (!l.reply_due || l.last_in_at !== cutoff) return;
  run('UPDATE leads SET reply_due = NULL, replies = replies + 1 WHERE id = ?', l.id);
  const { action, message, raison, intro } = out;
  if (action === 'stop') return confirmStop(a, l, raison || 'demande lue par l\'agent');
  if (action === 'passer') return handOver(a, l, raison || 'L\'agent passe la main.', intro && `${intro} Je préviens l'équipe, on ${toYou(p)} répond directement.`);
  if (action === 'fixer') return book(a, l, slots.find((s) => s.code === out.creneau), booking, intro ? `${intro} ` : '');
  await send(a, l, { text: message, action, reason: raison || null });
  if (out.proposes.length) run('UPDATE leads SET offered = ? WHERE id = ?', JSON.stringify([...new Set([...JSON.parse(l.offered), ...out.proposes])].slice(-20)), l.id);
  if (action === 'sans_appel') run('UPDATE leads SET no_call = 1, call_reason = NULL WHERE id = ?', l.id);
  if (action === 'refus' || action === 'ecarter') {
    run("UPDATE leads SET state = 'closed' WHERE id = ?", l.id);
    askCall(l, `${action === 'refus' ? 'Refuse le rendez-vous.' : 'Pas la bonne cible.'} ${raison || ''}`.trim());
  }
}
/** L'agenda d'abord, le message ensuite : on n'annonce jamais un rendez-vous qui n'existe pas. */
async function book(a, l, slot, old, intro) {
  const p = profileOf(a), all_ = await freeSlots(a, p, { ignoreLead: l.id });
  if (!all_.some((s) => s.start === slot.start)) return slotGone(a, l, all_, intro);
  let id;
  try {
    if (old && old.start_at === slot.start) return send(a, l, { text: `${intro}C'est toujours bon pour ${label(slot.start, p.tz)}.`, action: 'fixer' });
    id = Number(run('INSERT INTO bookings (account_id, lead_id, start_at, end_at, calendar_id) VALUES (?, ?, ?, ?, ?)', a.id, l.id, slot.start, slot.end, a.calendar_id).lastInsertRowid);
  } catch { return slotGone(a, l, all_, intro); }
  if (a.calendar_id) {
    try {
      const ev = await zernio.createEvent(a.id, {
        accountId: a.calendar_id, title: `${l.name} x ${p.company}`, start: new Date(slot.start).toISOString(), end: new Date(slot.end).toISOString(), timezone: p.tz,
        description: [`Rendez-vous pris sur WhatsApp. ${p.meeting}.`, `Téléphone : ${l.phone}`, l.note ? `Sa demande : ${l.note}` : ''].filter(Boolean).join('\n'),
        ...(l.email ? { participants: [{ email: l.email, name: l.name }], notifyParticipants: 'all' } : {}),
        ...(p.meet && a.calendar_name?.startsWith('google') ? { conferencing: 'google_meet' } : {}),
      }, `rdv-${sha(`${a.whatsapp_id}:${l.id}:${id}:${slot.start}`).slice(0, 40)}`);
      run('UPDATE bookings SET event_id = ?, link = ? WHERE id = ?', ev.id, ev.conferencing?.url || ev.htmlLink || null, id);
    } catch (e) {
      run('DELETE FROM bookings WHERE id = ?', id);
      return handOver(a, l, `A dit oui pour ${slot.label}, mais l'agenda a refusé : ${e.message}. À poser à la main.`);
    }
  }
  if (old) {
    run("UPDATE bookings SET status = 'moved' WHERE id = ?", old.id);
    if (old.event_id) await zernio.deleteEvent(a.id, old.event_id, old.calendar_id).catch((e) => askCall(l, `Ancien rendez-vous à enlever de l'agenda (${label(old.start_at, p.tz)}) : ${e.message}`));
  }
  run("UPDATE leads SET state = 'booked', call_reason = NULL, offered = '[]' WHERE id = ?", l.id);
  notify(a.id, `Rendez-vous avec ${l.name} : ${label(slot.start, p.tz)}. ${l.phone}`);
  await send(a, l, { text: `${intro}C'est noté, ${label(slot.start, p.tz)}.${l.email && a.calendar_id ? ` L'invitation part sur ${l.email}. C'est la bonne adresse ?` : ''}`, action: 'fixer' });
}
async function slotGone(a, l, slots, intro) {
  const p = profileOf(a), n = slots[0];
  if (!n) return handOver(a, l, 'Plus aucun créneau libre.');
  await send(a, l, { text: `${intro}Mince, ce créneau vient de partir. ${n.label.replace(/^./, (c) => c.toUpperCase())}, ça ${p.tone === 'tu' ? "t'" : 'vous '}irait ?`, action: 'repondre' });
  run('UPDATE leads SET offered = ? WHERE id = ?', JSON.stringify([...JSON.parse(l.offered), n.code]), l.id);
}

/* ---------- Le premier message, les relances, les rappels ---------- */

const GAPS = [DAY, 2 * DAY, 4 * DAY]; // le lendemain, 3 jours après, 7 jours après
async function openings(a) {
  const p = profileOf(a), now = clock.now(), delay = config.demo ? 2000 : MIN;
  for (const l of all("SELECT * FROM leads WHERE account_id = ? AND state = 'new' AND call_reason IS NULL AND created_at <= ? ORDER BY created_at LIMIT 20", a.id, now - delay)) {
    if (now - l.created_at > 2 * DAY) { askCall(l, "Sa demande a plus de 2 jours : l'agent ne lui écrit pas, à rappeler."); continue; }
    if (one("SELECT 1 FROM messages WHERE lead_id = ? AND status = 'sending'", l.id)) continue;
    const m = await send(a, l, { tpl: 'opening' });
    if (m?.status === 'sent') run("UPDATE leads SET state = 'talking' WHERE id = ?", l.id);
  }
}
async function followups(a) {
  const p = profileOf(a), now = clock.now();
  for (const l of all("SELECT * FROM leads WHERE account_id = ? AND state = 'talking' AND reply_due IS NULL AND opened_at IS NOT NULL", a.id)) {
    if (!l.last_in_at && !l.call_reason && !l.called && !l.no_call && now - l.opened_at >= 8 * HOUR && officeTime(now, p)) askCall(l, 'Pas de réponse depuis 8 h.');
    if (l.called || l.followups >= 3 || !followupTime(now, p) || now - Math.max(l.last_out_at, l.last_in_at || 0) < GAPS[l.followups]) continue;
    const m = await send(a, l, { tpl: `followup${l.followups + 1}` });
    if (m) run('UPDATE leads SET followups = followups + 1 WHERE id = ?', l.id);
  }
}
const officeTime = (ts, p) => { const l = local(ts, p.tz), t = `${String(l.h).padStart(2, '0')}:${String(l.min).padStart(2, '0')}`; return p.days.includes(l.wd) && t >= p.start && t < p.end; };
async function reminders(a) {
  const p = profileOf(a), now = clock.now();
  for (const b of all("SELECT * FROM bookings WHERE account_id = ? AND status = 'booked' AND start_at > ? AND start_at < ? AND (reminded_eve = 0 OR reminded_hour = 0)", a.id, now, now + 2 * DAY)) {
    const l = lead(b.lead_id), left = b.start_at - now, today = local(now, p.tz), then = local(b.start_at, p.tz);
    const eve = whenText(b.start_at, p.tz).startsWith('demain') && today.h >= 10 && today.h < 20;
    const field = !b.reminded_hour && left <= 65 * MIN ? 'reminded_hour' : !b.reminded_eve && eve ? 'reminded_eve' : null;
    if (!field) continue;
    run(`UPDATE bookings SET ${field} = 1 WHERE id = ?`, b.id); // marqué d'abord : un rappel en double est pire qu'un rappel perdu
    if (l.last_out_at && now - l.last_out_at < 3 * HOUR) continue; // on vient de se parler
    await send(a, l, { tpl: 'reminder', values: [whenText(b.start_at, p.tz)], action: 'rappel' });
  }
}

/* ---------- Les modèles WhatsApp ---------- */

/** Envoie à WhatsApp les messages qui manquent. Le modèle accepté reste en service pendant la relecture du nouveau. */
export async function submitTemplates(accountId) {
  const a = account(accountId), specs = templateSpecs(profileOf(a)), saved = JSON.parse(a.templates);
  for (const [k, s] of Object.entries(specs)) {
    const cur = saved[k] || {};
    if (cur.active?.name === s.name) { delete cur.pending; saved[k] = cur; continue; }
    const found = (await zernio.listTemplates(a.id, a.whatsapp_id, s.name)).find((t) => t.language === 'fr');
    const t = found || await zernio.createTemplate(a.id, a.whatsapp_id, { name: s.name, category: s.category, language: 'fr', components: s.components }, `${s.name}-${a.whatsapp_id}`.slice(0, 200));
    settle(saved, k, { name: s.name, text: s.text }, t);
    run('UPDATE accounts SET templates = ? WHERE id = ?', JSON.stringify(saved), a.id);
  }
  run('UPDATE accounts SET templates = ? WHERE id = ?', JSON.stringify(saved), a.id);
}
function settle(saved, k, base, t) {
  const cur = (saved[k] ||= {}), item = { ...base, status: t.status, reason: t.rejectedReason && t.rejectedReason !== 'NONE' ? t.rejectedReason : null };
  if (t.status === 'APPROVED') { cur.active = item; delete cur.pending; } else cur.pending = item;
}
const checked = new Map();
export async function refreshTemplates(accountId, force = false) {
  const a = account(accountId), saved = JSON.parse(a.templates), wait = config.demo ? 0 : 10 * MIN;
  if (!force && clock.now() - (checked.get(accountId) || 0) < wait) return;
  checked.set(accountId, clock.now());
  let live = null;
  for (const [k, cur] of Object.entries(saved)) for (const slot of ['pending', 'active']) {
    if (!cur[slot]) continue;
    live ??= new Map((await zernio.listTemplates(a.id, a.whatsapp_id)).map((t) => [t.name, t]));
    const t = live.get(cur[slot].name) || (await zernio.listTemplates(a.id, a.whatsapp_id, cur[slot].name))[0];
    if (!t) { delete cur[slot]; continue; }
    if (slot === 'active' && t.status !== 'APPROVED') { if (!cur.pending) cur.pending = { ...cur.active, status: t.status }; delete cur.active; } else if (slot === 'pending') settle(saved, k, { name: cur.pending.name, text: cur.pending.text }, t);
  }
  run('UPDATE accounts SET templates = ? WHERE id = ?', JSON.stringify(saved), a.id);
}

/** Ce qui manque avant d'allumer. */
export function checklist(a) {
  const p = profileOf(a), t = JSON.parse(a.templates), miss = missing(p);
  return {
    zernio: Boolean(a.zernio), whatsapp: Boolean(a.whatsapp_id), ai: Boolean(aiKeyOf(a)) || config.demo,
    profile: !miss.length, missing: miss, tested: Boolean(a.tested), templates: Boolean(t.opening?.active),
  };
}
export const ready = (a) => { const c = checklist(a); return c.zernio && c.whatsapp && c.ai && c.profile && c.tested && c.templates; };

/* ---------- Le passage ---------- */

const locks = new Map();
/** Une seule chose à la fois par compte : jamais deux réponses au même message. */
export function locked(id, fn) {
  const p = (locks.get(id) || Promise.resolve()).catch(() => {}).then(fn);
  locks.set(id, p);
  return p;
}
const pausedUntil = new Map();
export const tick = (id) => locked(id, async () => {
  let a = account(id);
  if (!a?.live || !a.zernio || !a.whatsapp_id || (pausedUntil.get(id) || 0) > clock.now()) return;
  try {
    // 1. Lire d'abord : un stop doit toujours passer avant un envoi.
    const since = a.cursor || new Date(clock.now() - 5 * MIN).toISOString();
    const { ids, next } = await zernio.changedConversations(id, a.whatsapp_id, since);
    // Après une coupure, on relit toutes nos discussions : un stop a pu arriver entre-temps.
    if (!a.cursor) ids.push(...all("SELECT conversation_id AS c FROM leads WHERE account_id = ? AND conversation_id IS NOT NULL AND state != 'stopped'", id).map((r) => r.c));
    for (const c of new Set(ids)) {
      const l = one('SELECT * FROM leads WHERE account_id = ? AND conversation_id = ?', id, c);
      if (l) await read(a, l); // les autres discussions du numéro sont ignorées, sans être ouvertes
    }
    if (next) run('UPDATE accounts SET cursor = ? WHERE id = ?', next, id);
    // 2. Finir ce qui était en route.
    for (const m of all("SELECT m.* FROM messages m JOIN leads l ON l.id = m.lead_id WHERE l.account_id = ? AND m.status = 'sending' ORDER BY m.id", id)) await deliver(a, m);
    run("UPDATE leads SET state = 'talking' WHERE account_id = ? AND state = 'new' AND opened_at IS NOT NULL", id);
    // 3. Envoyer.
    for (const l of all('SELECT * FROM leads WHERE account_id = ? AND reply_due <= ? ORDER BY reply_due LIMIT 10', id, clock.now())) await reply(a, l);
    await refreshTemplates(id);
    await openings(a); await followups(a); await reminders(a);
    if (a.problem) run('UPDATE accounts SET problem = NULL WHERE id = ?', id);
  } catch (e) {
    const known = e instanceof zernio.ZernioError;
    if (!known) console.error(`[compte ${id}]`, e);
    pausedUntil.set(id, clock.now() + Math.max((e.retryAfter || 0) * 1000, e.retryable ? 30e3 : 60e3));
    const text = known && (e.status === 401 || e.code === 'reconnect_required') ? 'Zernio a coupé l\'accès : reconnectez-le dans les réglages.' : known ? `Zernio : ${e.message}` : 'Un problème interne empêche l\'agent de travailler.';
    run('UPDATE accounts SET problem = ? WHERE id = ?', text.slice(0, 300), id);
  }
});
export function startLoop(every = 10e3) {
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return; busy = true;
    try { await Promise.all(all('SELECT id FROM accounts WHERE live = 1').map((r) => tick(r.id))); } finally { busy = false; }
  }, every);
  return () => clearInterval(t);
}
export const humanSend = (a, l, text) => locked(a.id, async () => {
  const m = await send(a, l, { text, kind: 'human' });
  if (m && lead(l.id).state !== 'stopped') run("UPDATE leads SET state = 'human', reply_due = NULL WHERE id = ?", l.id);
  return m;
});
export { windowOpen, history, bookingOf };

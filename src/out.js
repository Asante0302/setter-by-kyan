// Ce qui sort vers l'équipe et vers le CRM. Rien ici ne parle à un prospect.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { createHmac, randomUUID } from 'node:crypto';
import { one, all, run } from './db.js';
import { open } from './crypto.js';
import { clock, MIN } from './clock.js';
import { EMPTY, Invalid } from './profile.js';
import * as zernio from './zernio.js';

const profileOf = (a) => ({ ...EMPTY, ...JSON.parse(a.profile) });

/** Prévenir l'équipe : Discord ou Slack, et par mail si une boîte est branchée. */
export function notify(accountId, text) {
  const a = one('SELECT * FROM accounts WHERE id = ?', accountId), p = profileOf(a), url = p.notifyUrl;
  const oops = (e) => console.error(`[compte ${accountId}] alerte impossible : ${e.message}`);
  if (url) fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { 'content-type': 'application/json' }, body: JSON.stringify(url.includes('slack') ? { text } : { content: text, allowed_mentions: { parse: [] } }) })
    .then((r) => { if (!r.ok) console.error(`[compte ${accountId}] alerte refusée : ${r.status}`); }).catch(oops);
  if (p.notifyEmail && a.mailbox_id) alertMail(a, p, text).catch(oops);
}
export const alertMail = (a, p, text) => zernio.sendEmail(a.id, { accountId: a.mailbox_id, to: [{ email: p.notifyEmail }], subject: text.replace(/\s+/g, ' ').slice(0, 90), text }, randomUUID());

/* ---------- Le CRM ---------- */

/** Une adresse de la machine ou du réseau privé : on refuse d'y envoyer quoi que ce soit. */
const LOCAL = new net.BlockList();
for (const [ip, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) LOCAL.addSubnet(ip, n, 'ipv4');
export function privateIp(ip) {
  const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1] || (net.isIPv4(ip) ? ip : null);
  if (v4) return LOCAL.check(v4, 'ipv4');
  return !/^[23][0-9a-f]{3}:/i.test(ip) || /^2002:|^2001:0?0?0?0?:|^64:ff9b:/i.test(ip); // en IPv6, seulement les adresses publiques
}
const guarded = (host, opts, cb) => dns.lookup(host, { ...opts, all: true }, (e, list) => {
  if (e) return cb(e);
  if (!list.length || list.some((x) => privateIp(x.address))) return cb(new Error('adresse privée refusée'));
  opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
});
export function checkHookUrl(raw) {
  let u; try { u = new URL(raw); } catch { throw new Invalid("L'adresse du CRM est fausse."); }
  if (u.protocol !== 'https:' || u.username || u.password) throw new Invalid("L'adresse du CRM doit commencer par https://");
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) ? privateIp(host) : !host.includes('.') || /\.(local|internal|localhost)$/i.test(host)) throw new Invalid("L'adresse du CRM doit être sur internet.");
  return u.href;
}
export const hookPost = {
  /** Remplaçable dans les essais. */
  send(url, headers, body) {
    return new Promise((ok, no) => {
      const req = https.request(url, { method: 'POST', lookup: guarded, timeout: 10000, headers: { ...headers, 'content-length': Buffer.byteLength(body) } }, (res) => { res.resume(); res.statusCode < 300 ? ok() : no(new Error(`réponse ${res.statusCode}`)); });
      req.on('timeout', () => req.destroy(new Error('pas de réponse'))); req.on('error', no); req.end(body);
    });
  },
};
/** Range un événement pour le CRM. Il part au prochain passage, et il est réessayé en cas de panne. */
export function emit(accountId, event, leadId, extra = {}) {
  const a = one('SELECT hook_url FROM accounts WHERE id = ?', accountId); if (!a.hook_url) return;
  const l = one('SELECT * FROM leads WHERE id = ?', leadId);
  const body = { id: randomUUID(), event, at: new Date(clock.now()).toISOString(), lead: { id: l.id, name: l.name, phone: l.phone, email: l.email, note: l.note, source: l.source, campaign: l.campaign, state: l.state, outcome: l.outcome }, ...extra };
  run('INSERT INTO hooks (account_id, body, next_at) VALUES (?, ?, ?)', accountId, JSON.stringify(body), clock.now());
}
const WAIT = [1, 5, 30, 120, 720]; // minutes entre deux essais
export async function flushHooks(accountId) {
  for (const h of all('SELECT * FROM hooks WHERE account_id = ? AND next_at <= ? ORDER BY id LIMIT 20', accountId, clock.now())) {
    const a = one('SELECT hook_url, hook_secret FROM accounts WHERE id = ?', accountId);
    if (!a?.hook_url) { run('DELETE FROM hooks WHERE account_id = ?', accountId); return; }
    try {
      await hookPost.send(a.hook_url, { 'content-type': 'application/json', 'x-setter-signature': `sha256=${createHmac('sha256', open(a.hook_secret)).update(h.body).digest('hex')}` }, h.body);
      run('DELETE FROM hooks WHERE id = ?', h.id); run('UPDATE accounts SET hook_error = NULL WHERE id = ?', accountId);
    } catch (e) {
      run('UPDATE accounts SET hook_error = ? WHERE id = ?', String(e.message).slice(0, 200), accountId);
      if (h.tries >= WAIT.length) run('DELETE FROM hooks WHERE id = ?', h.id);
      else run('UPDATE hooks SET tries = tries + 1, next_at = ? WHERE id = ?', clock.now() + WAIT[h.tries] * MIN, h.id);
      return; // dans l'ordre : on n'envoie pas la suite avant celui-ci
    }
  }
}

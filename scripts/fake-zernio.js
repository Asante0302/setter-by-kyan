// Un faux Zernio, pour les essais et la démo. Il suit les formes de l'API v2 et n'envoie rien à personne.
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { clock, DAY } from '../src/clock.js';

export async function fakeZernio() {
  const z = {
    accounts: [
      { id: 'wa_1', platform: 'whatsapp', username: '+33600000000', displayName: 'Cuisines Martin', isActive: true, needsReconnection: false },
      { id: 'cal_1', platform: 'googlecalendar', username: 'agenda@exemple.test', displayName: 'Agenda', isActive: true, needsReconnection: false },
    ],
    convs: new Map(), templates: [], events: new Map(), busy: [], sent: [], keys: new Map(), calls: [], approve: true,
    tokens: new Map([['sk_test', Infinity]]), refresh: new Set(), clients: new Map(), codes: new Map(), revoked: 0, leads: [], mails: [], uploads: new Map(),
    fail: [], // [{ on: 'POST /messages', status, code, retryable, after }] : after = le travail est fait, mais la réponse se perd
    onSend: null,
    push(conv, m) { const t = new Date(clock.now()).toISOString(); const x = { id: randomUUID(), createdAt: t, sentAt: t, attachments: [], ...m }; conv.messages.push(x); conv.updatedAt = clock.now(); return x; },
    conv(phone) { let c = [...z.convs.values()].find((x) => x.phone === phone); if (!c) { c = { id: `conv_${randomUUID().slice(0, 8)}`, phone, messages: [], updatedAt: clock.now() }; z.convs.set(c.id, c); } return c; },
    /** La personne écrit. */
    say(phone, message, extra = {}) { return z.push(z.conv(phone), { direction: 'incoming', message, ...extra }); },
    /** Quelqu'un de l'équipe écrit depuis le téléphone. */
    phoneWrites(phone, message) { return z.push(z.conv(phone), { direction: 'outgoing', message, sentVia: 'phone' }); },
  };
  const err = (status, code, message, retryable = false) => Object.assign(new Error(message), { status, code, retryable });

  async function api(key, path, q, body, headers) {
    const token = (headers.authorization || '').replace('Bearer ', '');
    if (!(z.tokens.get(token) > clock.now())) throw err(401, 'unauthorized', 'Invalid token');
    if (key === 'GET /accounts') return { data: z.accounts, pagination: { nextCursor: null } };
    if (key === 'GET /conversations') {
      const since = Date.parse(q.get('updatedSince')); if (!since) throw err(400, 'invalid_request', 'updatedSince');
      return { data: [...z.convs.values()].filter((c) => c.updatedAt >= since).map((c) => ({ id: c.id, accountId: 'wa_1', participantId: c.phone.slice(1), participantName: c.name || c.phone, ...(q.get('include') === 'referral' ? { referral: c.referral || null } : {}) })), pagination: { nextCursor: null }, sync: { nextUpdatedSince: new Date(clock.now()).toISOString() } };
    }
    let m = path.match(/^\/conversations\/([^/]+)\/messages$/);
    if (key.startsWith('GET') && m) { const c = z.convs.get(m[1]); if (!c) throw err(404, 'not_found', 'Conversation'); return { data: c.messages.slice(-50).reverse(), pagination: { nextCursor: null } }; }
    if (key === 'GET /leads') return { data: z.leads.filter((l) => Date.parse(l.createdTime) / 1000 >= Number(q.get('since'))).reverse(), pagination: { nextCursor: null } };
    if (key === 'POST /email/messages') { z.mails.push(body); return { id: randomUUID() }; }
    if (key === 'POST /media/uploads') { const id = randomUUID(); z.uploads.set(id, body); return { id, url: `https://media.exemple.test/${id}`, uploadUrl: `${z.url}/depot/${id}`, expiresIn: 600 }; }
    if (/^POST \/media\/uploads\/[^/]+\/complete$/.test(key)) { const id = path.split('/')[3]; if (!z.uploads.get(id)?.done) throw err(404, 'not_found', 'Upload'); return { id, url: `https://media.exemple.test/${id}`, status: 'completed' }; }
    if (key === 'POST /messages') {
      const c = body.conversationId ? z.convs.get(body.conversationId) : z.conv(body.to); if (!c) throw err(404, 'not_found', 'Conversation');
      let text = body.message;
      if (body.template) {
        const t = z.templates.find((x) => x.name === body.template.name && x.language === body.template.language);
        if (t?.status !== 'APPROVED') throw err(400, 'template_not_approved', 'Template is not approved');
        const head = t.components.find((x) => x.type === 'header'), sentHead = body.template.components?.find((x) => x.type === 'header');
        if (Boolean(head) !== Boolean(sentHead)) throw err(400, 'invalid_field_value', 'Header does not match the template');
        text = t.components.find((x) => x.type === 'body').text; (body.template.components?.find((x) => x.type === 'body')?.parameters || []).forEach((p, i) => { text = text.replace(`{{${i + 1}}}`, p.text); });
      } else {
        const last = c.messages.findLast((x) => x.direction === 'incoming');
        if (!last || clock.now() - Date.parse(last.sentAt) > DAY) throw err(400, 'messaging_window_closed', 'Outside the 24 hour window');
      }
      if (!body.template && Boolean(body.message) === Boolean(body.attachmentUrl)) throw err(400, 'invalid_content', 'message or attachment');
      const x = z.push(c, { direction: 'outgoing', message: text || '', sentVia: 'api' });
      z.sent.push({ phone: c.phone, text, template: body.template?.name || null, file: body.attachmentUrl || body.template?.components?.find((x) => x.type === 'header')?.parameters[0] || null, at: clock.now() });
      z.onSend?.(c.phone, text, body);
      return { conversationId: c.id, messageId: x.id };
    }
    m = path.match(/^\/channels\/whatsapp\/([^/]+)\/templates$/);
    if (m && key.startsWith('GET')) return { data: z.templates.filter((t) => !q.get('name') || t.name === q.get('name')), pagination: { nextCursor: null } };
    if (m) { const t = { id: randomUUID(), ...body, status: z.approve ? 'APPROVED' : 'PENDING', rejectedReason: 'NONE' }; z.templates.push(t); return t; }
    if (key === 'POST /calendars/free-busy-queries') return { data: body.accountIds.map((accountId) => ({ accountId, busy: [...z.busy, ...[...z.events.values()].map((e) => ({ start: e.start, end: e.end }))] })) };
    if (key === 'POST /calendars/events') { const e = { id: `evt_${randomUUID().slice(0, 8)}`, ...body, conferencing: body.conferencing ? { url: 'https://meet.google.com/abc-defg-hij' } : null }; z.events.set(e.id, e); return e; }
    m = path.match(/^\/calendars\/events\/([^/]+)$/);
    if (m && key.startsWith('DELETE')) { z.events.delete(m[1]); return {}; }
    throw err(404, 'not_found', key);
  }
  function oauth(path, body) {
    if (path === '/api/oauth/register') { const c = { client_id: randomUUID(), client_secret: randomUUID(), ...body }; z.clients.set(c.client_id, c); return [201, c]; }
    if (path === '/api/oauth/revoke') { z.revoked++; z.refresh.delete(body.token); return [200, {}]; }
    const c = z.clients.get(body.client_id);
    if (!c || c.client_secret !== body.client_secret) return [401, { error: 'invalid_client' }];
    if (body.grant_type === 'authorization_code') {
      const code = z.codes.get(body.code); z.codes.delete(body.code);
      if (!code || createHash('sha256').update(body.code_verifier).digest('base64url') !== code.challenge) return [400, { error: 'invalid_grant' }];
    } else { if (!z.refresh.delete(body.refresh_token)) return [400, { error: 'invalid_grant' }]; }
    const t = { access_token: `at_${randomUUID()}`, refresh_token: `rt_${randomUUID()}`, expires_in: 3600, scope: z.scope || 'accounts:read messaging:write calendar:write posts:write automations:read' };
    z.tokens.set(t.access_token, clock.now() + 3600e3); z.refresh.add(t.refresh_token);
    return [200, t];
  }
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'); let raw = ''; for await (const c of req) raw += c;
    const out = (status, j) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (url.pathname === '/oauth/authorize') { // la personne clique sur « Authorize »
      const code = randomUUID(); z.codes.set(code, { challenge: url.searchParams.get('code_challenge') });
      res.writeHead(302, { location: `${url.searchParams.get('redirect_uri')}?code=${code}&state=${url.searchParams.get('state')}` }); return res.end();
    }
    if (req.method === 'PUT' && url.pathname.startsWith('/depot/')) { z.uploads.get(url.pathname.slice(7)).done = true; res.writeHead(200); return res.end(); }
    if (url.pathname === '/v2/media/uploads' && !/json/.test(req.headers['content-type'])) raw = '';
    const body = !raw ? {} : /json/.test(req.headers['content-type']) ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
    if (url.pathname.startsWith('/api/oauth/')) return out(...oauth(url.pathname, body));
    const path = url.pathname.replace(/^\/v2/, ''), key = `${req.method} ${path}`; z.calls.push({ key, body, idem: req.headers['idempotency-key'] });
    const i = z.fail.findIndex((x) => key.startsWith(x.on)), f = i >= 0 ? z.fail.splice(i, 1)[0] : null;
    try {
      if (f && !f.after) throw err(f.status, f.code, f.message || f.code, f.retryable);
      const idem = req.headers['idempotency-key']; let r = idem && z.keys.get(idem);
      if (!r) { r = await api(key, path, url.searchParams, body, req.headers); if (idem) z.keys.set(idem, r); }
      if (f) throw err(f.status, f.code, f.code, f.retryable);
      out(200, r);
    } catch (e) { out(e.status || 500, { error: { code: e.code || 'internal', message: e.message, retryable: e.retryable ?? true } }); }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  z.url = `http://127.0.0.1:${server.address().port}`; z.close = () => { server.closeAllConnections(); server.close(); };
  return z;
}

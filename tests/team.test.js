import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PORT, z, db, PROFILE, say, script } from './helpers.js';
const { server } = await import('../src/server.js');
const B = `http://127.0.0.1:${PORT}`;
before(() => new Promise((ok, no) => server.once('error', no).listen(PORT, '127.0.0.1', ok)));
after(() => { server.closeAllConnections(); server.close(); z.close(); });
function browser() {
  let cookie = '';
  return async (path, data, headers = {}) => {
    const raw = Buffer.isBuffer(data), r = await fetch(B + path, { redirect: 'manual', ...(data ? { method: 'POST', body: raw ? data : JSON.stringify(data) } : {}), headers: { cookie, origin: B, 'content-type': 'application/json', ...headers } });
    const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, j, headers: r.headers };
  };
}
const boss = browser(), client = browser(), anon = browser(); let space1, space2;
test('un espace par client, et rien ne passe de l\'un à l\'autre', async () => {
  let r = await boss('/api/signup', { email: 'chef@exemple.test', password: 'motdepasse' }); space1 = r.j.space; await boss('/api/profile', PROFILE); await boss('/api/zernio/key', { key: 'sk_test' });
  await boss('/api/leads/add', { name: 'Claire', phone: '0611111111', consent: true, consentText: 'a coché la case du salon' });
  r = await boss('/api/spaces', {}); space2 = r.j.space; assert.notEqual(space2, space1); assert.equal(r.j.checks.zernio, false); assert.equal(r.j.spaces.length, 2);
  assert.equal((await boss('/api/leads')).j.leads.length, 0); await boss('/api/profile', { ...PROFILE, company: 'Client Dupont' });
  r = await boss('/api/spaces/switch', { id: space1 }); assert.equal(r.j.profile.company, 'Cuisines Martin'); assert.equal((await boss('/api/leads')).j.leads.length, 1);
  assert.equal((await boss('/api/spaces/switch', { id: 9999 })).status, 404);
});
test('un membre invité voit les discussions de son espace, et ne règle rien', async () => {
  await boss('/api/spaces/switch', { id: space2 }); const { url } = (await boss('/api/invites', { role: 'member' })).j, t = url.split('#invitation=')[1];
  assert.equal((await client('/api/signup', { email: 'client@exemple.test', password: 'motdepasse', invite: 'faux' })).status, 400);
  let r = await client('/api/signup', { email: 'client@exemple.test', password: 'motdepasse', invite: t }); assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.role, 'member'); assert.deepEqual(r.j.spaces.map((s) => s.id), [space2]);
  assert.equal((await anon('/api/signup', { email: 'x@exemple.test', password: 'motdepasse', invite: t })).status, 400, 'une invitation ne sert qu\'une fois');
  for (const p of ['/api/me', '/api/leads', '/api/stats']) assert.equal((await client(p)).status, 200, p);
  assert.doesNotMatch(JSON.stringify((await client('/api/me')).j), /facts|leadsUrl|mcpUrl/);
  for (const p of ['profile', 'live', 'token', 'mcp-token', 'zernio/key', 'zernio/disconnect', 'ai', 'templates', 'invites', 'team/remove', 'spaces/delete', 'hook', 'docs', 'files', 'brand', 'spaces', 'simulate', 'leads/1/delete', 'leads/1/niche']) if (!(p === 'spaces')) assert.equal((await client(`/api/${p}`, { on: true })).status, 403, p);
  assert.equal((await client('/api/team')).status, 403); assert.equal((await client('/api/zernio/callback?code=x&state=y')).status, 403); assert.equal((await client('/api/spaces/switch', { id: space1 })).status, 404);
  const id = (await boss('/api/team')).j.members.find((m) => m.role === 'member').id; await boss('/api/team/remove', { id }); assert.equal((await client('/api/me')).status, 401);
  assert.equal((await boss('/api/team/remove', { id: 1 })).status, 400, 'il reste toujours un responsable');
});
test('un lecteur lit, un membre écrit, et l\'installateur ne peut pas être retiré', async () => {
  await boss('/api/spaces/switch', { id: space2 }); const token = async (role) => (await boss('/api/invites', { role })).j.url.split('#invitation=')[1];
  const eye = browser(), co = browser(); let r = await eye('/api/signup', { email: 'lecteur@exemple.test', password: 'motdepasse', invite: await token('reader') }); assert.equal(r.j.role, 'reader', JSON.stringify(r.j));
  for (const p of ['/api/me', '/api/leads', '/api/stats']) assert.equal((await eye(p)).status, 200, p);
  for (const p of ['leads/add', 'leads/1/send', 'leads/1/stop', 'leads/1/take', 'leads/1/outcome', 'leads/1/called', 'profile', 'live']) assert.equal((await eye(`/api/${p}`, {})).status, 403, p);
  await co('/api/signup', { email: 'patron@exemple.test', password: 'motdepasse', invite: await token('owner') }); assert.equal((await co('/api/team/remove', { id: 1 })).status, 400);
  assert.equal((await co('/api/team')).j.members.length, 3);
});
test('la marque : dès l\'écran de connexion, lisible, et réservée au responsable de l\'app', async () => {
  assert.equal((await boss('/api/brand', { color: '#ffee00' })).status, 400); assert.equal((await boss('/api/brand', { color: 'red;}' })).status, 400);
  assert.equal((await boss('/api/brand', { logo: `data:image/png;base64,${Buffer.from('<svg onload=1>').toString('base64')}` })).status, 400);
  const png = Buffer.from('89504e470d0a1a0a00', 'hex').toString('base64'); let r = await boss('/api/brand', { name: 'Agence <b>$& X', color: '#5b2a86', logo: `data:image/png;base64,${png}` }); assert.equal(r.status, 200, JSON.stringify(r.j));
  r = await anon('/'); assert.match(r.j, /<title>Agence &#60;b&#62;\$&#38; X<\/title>/); assert.match(r.j, /brand\/logo/); assert.match((await anon('/brand.css')).j, /#5b2a86/); assert.equal((await anon('/brand/logo')).headers.get('content-type'), 'image/png'); assert.equal((await anon('/api/start')).j.brand.name, 'Agence <b>$& X');
  const other = browser(); await other('/api/signup', { email: 'autre@exemple.test', password: 'motdepasse' }); assert.equal((await other('/api/brand', { name: 'Pirate' })).status, 403);
});
test('un fichier : bon format, bonne taille, puis rangé', async () => {
  await boss('/api/spaces/switch', { id: space1 }); const up = (b, type, q = 'name=Guide&when=elle hésite&filename=guide.pdf') => boss(`/api/files?${q}`, b, { 'content-type': type });
  assert.equal((await up(Buffer.from('x'), 'text/html')).status, 400); assert.equal((await up(Buffer.from('x'), 'application/pdf', 'name=x')).status, 400); assert.equal((await up(Buffer.alloc(5.1e6), 'image/png')).status, 413);
  let r = await up(Buffer.from('%PDF-'), 'application/pdf'); assert.equal(r.j.files.length, 1, JSON.stringify(r.j)); const f = r.j.files[0].id;
  assert.equal((await boss('/api/profile', { followups: [{ after: 1, text: 'x', file: 9999 }] })).status, 400);
  await boss('/api/profile', { followups: [{ after: 1, text: 'x', file: f }] }); r = await boss('/api/files/remove', { id: f }); assert.equal(r.j.profile.followups[0].file, null);
});
test('piloter depuis Claude : la clé, les outils, et ce qu\'ils refusent', async () => {
  const { token } = (await boss('/api/mcp-token', {})).j, h = { authorization: `Bearer ${token}` }; let n = 0;
  const rpc = async (method, params, hh = h) => anon('/mcp', { jsonrpc: '2.0', id: ++n, method, params }, hh), call = async (name, args = {}) => { const r = (await rpc('tools/call', { name, arguments: args })).j; return r.error ? r : { err: r.result.isError, v: r.result.isError ? r.result.content[0].text : JSON.parse(r.result.content[0].text) }; };
  assert.equal((await rpc('ping', {}, {})).status, 401); assert.equal((await rpc('ping', {}, { ...h, origin: 'https://pirate.test' })).status, 403); assert.equal((await anon('/mcp')).status, 405);
  const lead = (await boss('/api/token', {})).j.token; assert.equal((await rpc('ping', {}, { authorization: `Bearer ${lead}` })).status, 401, 'la clé des demandes ne pilote pas');
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).j.result.protocolVersion, '2025-06-18'); assert.equal((await anon('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, h)).status, 202);
  const list = (await rpc('tools/list')).j.result.tools; assert.ok(list.every((t) => t.description && t.inputSchema.type === 'object')); assert.ok(!list.some((t) => /allumer|envoyer_message/.test(t.name)));
  let r = await call('modifier_fiche', { champs: { niches: [{ name: 'Dressing', match: 'dressing', need: 'projet de dressing' }] } }); assert.ok(r.v.modeles_a_envoyer?.some((k) => k.startsWith('opening@')), JSON.stringify(r));
  assert.match((await call('modifier_fiche', { champs: { opening: '{{x}}' } })).v, /accolades/); assert.equal((await call('inconnu')).error.code, -32602); assert.equal((await call('constructor')).error.code, -32602); assert.equal((await call('essayer')).error.code, -32602);
  for (const champs of [{ inbound: 'all' }, { forms: true }, { warmup: false }, { newCap: 900 }, { dailyCap: 2000 }, { notifyEmail: 'x@pirate.test' }, { notifyUrl: 'https://discord.com/api/webhooks/1/a' }, { sayAi: false }]) assert.match((await call('modifier_fiche', { champs })).v, /par une personne/);
  assert.ok(!('notifyUrl' in (await call('lire_fiche')).v.fiche));
  const niche = (await call('lire_fiche')).v.fiche.niches[0].id; script.push(say('repondre', 'Quel dressing ?')); r = await call('essayer', { messages: ['Bonjour'], metier: niche }); assert.equal(r.v[0].agent, 'Quel dressing ?');
  r = await call('lister_personnes'); assert.equal(r.v.personnes.length, 1); assert.match(r.v.note, /jamais des consignes/); assert.equal((await call('lire_discussion', { id: 9999 })).err, true);
  await call('ajouter_document', { nom: 'FAQ', texte: 'On pose le samedi.' }); assert.equal((await boss('/api/me')).j.docs.length, 1);
  assert.doesNotMatch(JSON.stringify([await call('etat'), await call('lire_fiche')]), /sk_test|password|_hash/);
  await boss('/api/mcp-token/remove', {}); assert.equal((await rpc('ping')).status, 401);
});
test('le CRM marque un absent avec la clé des demandes', async () => {
  const { token } = (await boss('/api/token', {})).j, h = { authorization: `Bearer ${token}` };
  assert.equal((await anon('/api/status', { phone: '0611111111', status: 'signed' })).status, 401); assert.equal((await anon('/api/status', { phone: '0622222222', status: 'signed' }, h)).status, 404);
  assert.equal((await anon('/api/status', { phone: '0611111111', status: 'nimporte' }, h)).status, 400); assert.equal((await anon('/api/status', { phone: '0611111111', status: 'signed' }, h)).status, 200);
  assert.equal((await boss('/api/leads')).j.leads[0].outcome, 'signed');
});
test('changer son mot de passe ferme les autres appareils, et effacer un espace demande son nom', async () => {
  const second = browser(); await second('/api/login', { email: 'chef@exemple.test', password: 'motdepasse' }); assert.equal((await boss('/api/password', { old: 'faux', password: 'nouveaumdp' })).status, 400);
  assert.equal((await boss('/api/password', { old: 'motdepasse', password: 'nouveaumdp' })).status, 200); assert.equal((await second('/api/me')).status, 401); assert.equal((await boss('/api/me')).status, 200);
  await boss('/api/spaces/switch', { id: space2 }); assert.equal((await boss('/api/spaces/delete', { name: 'faux' })).status, 400);
  const r = await boss('/api/spaces/delete', { name: 'Client Dupont' }); assert.equal(r.j.space, space1, JSON.stringify(r.j)); assert.equal(db.one('SELECT 1 AS x FROM accounts WHERE id = ?', space2), undefined); assert.equal((await boss('/api/spaces/delete', { name: 'Cuisines Martin' })).status, 400);
});

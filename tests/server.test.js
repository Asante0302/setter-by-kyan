import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { z, clock, HOUR, pass, at, db, engine, PROFILE, script, say } from './helpers.js';
at(Date.now()); // le serveur compare les sessions à la vraie heure
const { server } = await import('../src/server.js');
const B = 'http://127.0.0.1:3999';
before(() => new Promise((ok) => server.listen(3999, '127.0.0.1', ok)));
after(() => { server.closeAllConnections(); server.close(); z.close(); });
function browser() {
  let cookie = '';
  return async (path, data, headers = {}) => {
    const r = await fetch(path.startsWith('http') ? path : B + path, { redirect: 'manual', ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}), headers: { cookie, origin: B, 'content-type': 'application/json', ...headers } });
    const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, j, location: r.headers.get('location'), headers: r.headers };
  };
}
const one = browser(), two = browser();
let lead1;

test('de zéro à allumé : compte, Zernio en un clic, fiche, IA, essai, messages', async () => {
  let r = await one('/api/signup', { email: 'a@exemple.test', password: 'motdepasse' }); assert.equal(r.status, 200);
  assert.equal((await one('/api/live', { on: true })).status, 400, "on n'allume pas avant la fin");
  const { j } = await one('/api/zernio/connect', {}); const auth = await fetch(j.url, { redirect: 'manual' });
  r = await one(auth.headers.get('location')); assert.equal(r.location, '/#reglages');
  r = await one('/api/me'); assert.equal(r.j.checks.zernio, true); assert.equal(r.j.whatsapp.id, 'wa_1', 'le seul WhatsApp est choisi tout seul');
  r = await one('/api/zernio/accounts'); assert.equal(r.j.calendars.length, 1);
  await one('/api/zernio/choose', { calendar: 'cal_1' });
  r = await one('/api/profile', PROFILE); assert.equal(r.j.checks.profile, true);
  script.push(say('repondre', "Ok. Qu'est-ce qui vous gêne le plus ?")); r = await one('/api/simulate', { history: [{ dir: 'in', text: 'Bonjour' }] }); assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(z.sent.length, 0, 'le simulateur n\'envoie rien');
  await one('/api/templates', {}); r = await one('/api/live', { on: true }); assert.equal(r.j.live, true, JSON.stringify(r.j));
});
test('le jeton Zernio se renouvelle une seule fois, même avec deux appels en même temps', async () => {
  const id = db.one("SELECT account_id AS id FROM access LIMIT 1").id, { seal, open } = await import('../src/crypto.js');
  const c = JSON.parse(open(db.one('SELECT zernio FROM accounts WHERE id = ?', id).zernio)); db.run('UPDATE accounts SET zernio = ? WHERE id = ?', seal(JSON.stringify({ ...c, until: 0 })), id);
  const rs = await Promise.all([one('/api/zernio/accounts'), one('/api/zernio/accounts')]); assert.deepEqual(rs.map((r) => r.status), [200, 200]);
  assert.equal(z.refresh.size, 1);
});
test('aucune clé ne sort : ni dans les réponses, ni en clair dans la base', async () => {
  const c = db.one("SELECT zernio FROM accounts WHERE id = 1").zernio; assert.doesNotMatch(c, /at_|rt_/);
  for (const p of ['/api/me', '/api/leads']) assert.doesNotMatch(JSON.stringify((await one(p)).j), /at_[\da-f]|rt_[\da-f]|sk_/);
});
test('le formulaire public demande la case, et ne dit pas qui est déjà connu', async () => {
  const slug = (await one('/api/me')).j.formUrl.split('/f/')[1], anon = browser(), page = await anon(`/f/${slug}`);
  assert.equal(page.status, 200); assert.match(page.j, /assistant IA/);
  assert.equal((await anon(`/f/${slug}`, { name: 'Claire', phone: '0611223344' })).status, 400);
  const a = await anon(`/f/${slug}`, { name: 'Claire', phone: '0611223344', consent: true }), b = await anon(`/f/${slug}`, { name: 'Claire', phone: '0611223344', consent: true });
  assert.deepEqual([a.status, a.j], [b.status, b.j]);
  const l = (await one('/api/leads')).j.leads; assert.equal(l.length, 1); assert.match(l[0].consentText, /assistant IA/); lead1 = l[0].id;
});
test('une entreprise ne voit ni ne touche les personnes d\'une autre', async () => {
  await two('/api/signup', { email: 'b@exemple.test', password: 'motdepasse' });
  assert.equal((await two('/api/leads')).j.leads.length, 0);
  assert.equal((await two(`/api/leads/${lead1}`)).status, 404);
  for (const x of ['take', 'release', 'called', 'stop', 'delete']) assert.equal((await two(`/api/leads/${lead1}/${x}`, {})).status, 404, x);
  assert.equal((await two(`/api/leads/${lead1}/send`, { text: 'x' })).status, 404); assert.equal((await one(`/api/leads/${lead1}`)).status, 200);
});
test("l'arrivée par un autre outil : clé obligatoire, accord obligatoire", async () => {
  const { token } = (await one('/api/token', {})).j, anon = browser(), h = { authorization: `Bearer ${token}` }, d = { name: 'Paul', phone: '0611223355', consent: true, consent_text: "J'accepte d'être recontacté" };
  assert.equal((await anon('/api/leads', d)).status, 401); assert.equal((await anon('/api/leads', { ...d, consent: false }, h)).status, 400); assert.equal((await anon('/api/leads', { ...d, consent_text: '' }, h)).status, 400); assert.equal((await anon('/api/leads', d, h)).status, 201);
});
test('les portes : session, origine, format, essais répétés', async () => {
  const anon = browser();
  assert.equal((await anon('/api/me')).status, 401); assert.equal((await one('/api/live', { on: false }, { origin: 'https://pirate.test' })).status, 403);
  assert.equal((await one('/api/live', { on: false }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await anon('/../src/config.js')).status, 404);
  let r; for (let i = 0; i < 20; i++) r = await anon('/api/login', { email: 'a@exemple.test', password: 'faux-faux' }); assert.equal(r.status, 429);
});
test('déconnecter Zernio éteint l\'agent et rend l\'accès', async () => { const r = await one('/api/zernio/disconnect', {}); assert.equal(r.j.live, false); assert.equal(r.j.checks.zernio, false); assert.equal(z.revoked, 1); });

test("un onglet n'écrase pas ce qu'un autre a changé, et l'écran sait qu'il doit se relire", async () => {
  const was = (await one('/api/me')).j, rev = (await one('/api/leads')).j.rev; assert.equal(rev, was.rev);
  assert.equal((await one('/api/profile', { other: 'un guide', seen: { other: was.profile.other } })).status, 200); assert.notEqual((await one('/api/leads')).j.rev, rev);
  const r = await one('/api/profile', { other: 'autre chose', seen: { other: was.profile.other } }); assert.equal(r.status, 409); assert.match(r.j.error, /changé ailleurs/); assert.equal((await one('/api/me')).j.profile.other, 'un guide');
  assert.equal((await one('/api/profile', { days: [1, 2], seen: { days: JSON.stringify(was.profile.days) } })).status, 200); assert.equal((await one('/api/profile', { days: was.profile.days, other: '' })).status, 200);
});

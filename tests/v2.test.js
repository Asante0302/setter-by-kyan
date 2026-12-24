import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { z, db, engine, zernio, clock, at, pass, T0, MIN, HOUR, DAY, company, person, opened, exchange, say, script, asked, first, fix, cleanProfile } from './helpers.js';
const { pickNiche, forNiche } = await import('../src/profile.js');
const { privateIp, checkHookUrl, hookPost, flushHooks } = await import('../src/out.js');
const { stats } = await import('../src/stats.js');

const set = (id, x) => db.run('UPDATE accounts SET profile = ? WHERE id = ?', JSON.stringify(cleanProfile(x, engine.profileOf(engine.account(id)))), id);
const file = (id, type = 'file', filename = 'guide.pdf') => Number(db.run('INSERT INTO files (account_id, name, use_when, type, url, filename, size, created_at) VALUES (?, ?, ?, ?, ?, ?, 10, 0)', id, 'Le guide', 'elle demande des exemples', type, `https://media.exemple.test/${filename}`, filename).lastInsertRowid);
after(() => z.close());
const conv = (phone) => [...z.convs.values()].find((c) => c.phone === phone);

test('fiche métier : choisie par la campagne, avec son premier message et ses faits', async () => {
  at(T0); const id = await company({ niches: [{ name: 'Salle de bain', match: 'sdb, 120987', need: 'projet de salle de bain', question: 'Quelle douche ?', facts: 'Pose en 4 jours.' }] });
  const p = engine.profileOf(engine.account(id)), n = p.niches[0].id;
  assert.equal(pickNiche(p, 'Hiver | SDB Nantes'), n); assert.equal(pickNiche(p, 'cuisine'), null); assert.equal(pickNiche(p, null, 'x | 120987'), n);
  assert.match(forNiche(p, n).facts, /40 km[\s\S]*4 jours/);
  const a = await opened(id, { campaign: 'SDB Nantes' }), b = await opened(id, { campaign: 'Autre' });
  assert.match(a.sent()[0].text, /salle de bain/); assert.match(b.sent()[0].text, /projet de cuisine/);
  await exchange(id, a, 'Un vrai projet', say('repondre', 'Merci. Quelle douche ?'));
  assert.match(asked.at(-1).system, /Quelle douche/); assert.match(asked.at(-1).system, /4 jours/);
});
test('un modèle de métier pas encore accepté : on attend, on n\'envoie pas le mauvais texte', async () => {
  at(T0); const id = await company(); set(id, { niches: [{ name: 'Toiture', match: 'toit', need: 'projet de toiture' }] });
  z.approve = false; await engine.submitTemplates(id); z.approve = true;
  const p = await opened(id, { campaign: 'toit 44' }); assert.equal(p.sent().length, 0); assert.equal(p.row.state, 'new');
});
test('la chauffe : 10 nouvelles personnes par jour pendant 3 jours, puis 20, 40 et le plafond', async () => {
  at(T0); const id = await company({ newCap: 100 }), ps = Array.from({ length: 12 }, () => person(id)); pass(4 * MIN); await engine.tick(id); await engine.tick(id);
  assert.equal(ps.filter((p) => p.sent().length).length, 10); assert.ok(engine.account(id).warm_since);
  pass(DAY); await engine.tick(id); assert.equal(ps.filter((p) => p.sent().some((s) => /coordonnées/.test(s.text))).length, 12);
  const cap = (d) => { at(T0 + d * DAY + 4 * MIN); return engine.newPeopleCap(engine.account(id)).cap; };
  assert.deepEqual([0, 2, 3, 4, 5, 6, 7].map(cap), [10, 10, 20, 20, 40, 40, 100]);
});
test('le premier message part entre 1 et 3 minutes', async () => {
  at(T0); const id = await company(), p = person(id), d = p.row.open_after - T0; assert.ok(d >= MIN && d <= 3 * MIN);
  pass(50e3); await engine.tick(id); assert.equal(p.sent().length, 0);
});
test('relances réglables : nombre, délai, jours et vidéo jointe', async () => {
  at(T0); const id = await company(), f = file(id, 'video', 'cas.mp4');
  set(id, { followups: [{ after: 2, text: 'Une vidéo pour vous.', file: f }], followDays: [6], followStart: 10, followEnd: 12 }); await engine.submitTemplates(id);
  const p = await opened(id); for (let i = 0; i < 24 * 12; i++) { pass(HOUR); await engine.tick(id); }
  const s = p.sent(); assert.equal(s.length, 2); assert.equal(s[1].text, 'Une vidéo pour vous.'); assert.equal(s[1].file.video.link, 'https://media.exemple.test/cas.mp4');
  assert.equal(new Date(s[1].at).getUTCDay(), 6);
});
test('les relances du milieu ne se répètent pas, et 5 au plus', () => {
  assert.throws(() => cleanProfile({ followups: [1, 1, 1, 1].map((after) => ({ after })) }), /milieu/); assert.throws(() => cleanProfile({ followups: Array(6).fill({ after: 1, text: 'x' }) }), /5 relances/);
  assert.throws(() => cleanProfile({ opening: 'Bonjour, je suis bien un humain.' }), /humain/); assert.throws(() => cleanProfile({ sayAi: true, opening: 'Bonjour.' }), /assistant IA/);
});
test('un fichier part dans la discussion, une seule fois, et jamais un fichier inventé', async () => {
  at(T0); const id = await company(), f = file(id), p = await opened(id);
  await exchange(id, p, 'Vous avez des exemples ?', say('repondre', 'Regardez ce guide.', { fichier: 'F9999' }), say('repondre', 'Regardez ce guide. Votre cuisine est comment ?', { fichier: `F${f}` }));
  assert.equal(p.sent().at(-1).file, 'https://media.exemple.test/guide.pdf'); assert.equal(p.sent().length, 3);
  await exchange(id, p, 'Encore', say('repondre', 'Le voici.', { fichier: `F${f}` }), say('repondre', 'Elle est comment ?'));
  assert.equal(p.sent().filter((s) => s.file).length, 1); assert.match(asked.at(-1).user, /déjà envoyé/);
});
test('elle écrit en premier : ignorée par défaut, suivie avec le texte du bouton, et l\'IA se présente', async () => {
  at(T0); const id = await company(), n = () => db.one('SELECT count(*) AS n FROM leads WHERE account_id = ?', id).n;
  z.say('+33700000001', 'Bonjour, je viens de votre site'); pass(20e3); await engine.tick(id); assert.equal(n(), 0);
  set(id, { inbound: 'site' }); db.run('UPDATE accounts SET inbound_since = ? WHERE id = ?', clock.now(), id);
  pass(MIN); z.say('+33700000002', 'On mange ensemble dimanche ?'); z.say('+33700000003', 'bonjour je viens de votre site, une question');
  z.say('+33700000004', 'Bonjour, je viens de votre site'); z.phoneWrites('+33700000004', 'Salut !');
  z.say('+33700000005', 'Hello'); Object.assign(conv('+33700000005'), { referral: { kind: 'ad', adId: '9', headline: 'Promo cuisine', capturedAt: new Date(clock.now()).toISOString() } });
  script.push(say('repondre', 'Bonjour, dites-moi tout.'), say('repondre', "Je suis l'assistant IA de Julien, chez Cuisines Martin. Dites-moi tout."), say('repondre', "Je suis l'assistant IA de Julien, chez Cuisines Martin. Quel projet ?"));
  await engine.tick(id); assert.equal(n(), 2); pass(2 * MIN); await engine.tick(id);
  for (const t of ['+33700000003', '+33700000005']) assert.match(z.sent.findLast((s) => s.phone === t).text, /^Je suis l'assistant IA de Julien/);
  assert.equal(db.one("SELECT campaign FROM leads WHERE phone = '+33700000005'").campaign, 'Promo cuisine');
  assert.equal(z.sent.filter((s) => ['+33700000002', '+33700000004', '+33700000001'].includes(s.phone)).length, 0);
});
test('elle écrit en premier puis se tait : jamais relancée, à rappeler une fois', async () => {
  at(T0 + 60 * DAY); // loin des faux clients des autres essais, qui partagent le même numéro
  const id = await company(); set(id, { inbound: 'all' }); db.run('UPDATE accounts SET inbound_since = ? WHERE id = ?', clock.now(), id); pass(MIN);
  z.say('+33700000021', 'Bonjour, vous faites les cuisines ?'); script.push(say('repondre', "Je suis l'assistant IA de Julien, chez Cuisines Martin. Quel projet ?"));
  await engine.tick(id); pass(2 * MIN); await engine.tick(id); const n = z.sent.filter((s) => s.phone === '+33700000021').length; assert.equal(n, 1);
  for (let i = 0; i < 30; i++) { pass(12 * HOUR); await engine.tick(id); }
  assert.equal(z.sent.filter((s) => s.phone === '+33700000021').length, n);
  assert.match(db.one("SELECT call_reason FROM leads WHERE phone = '+33700000021'").call_reason, /ne relance pas/);
});
test('un stop écrit avant le premier message arrête tout, même si l\'accueil est éteint', async () => {
  for (const inbound of ['off', 'site', 'all']) {
    at(T0 + 80 * DAY); const id = await company({ inbound }), p = person(id); pass(30e3); z.say(p.phone, 'STOP, ne me contactez pas');
    await engine.tick(id); pass(5 * MIN); await engine.tick(id); assert.equal(p.row.state, 'stopped', inbound);
    assert.deepEqual(p.sent().map((s) => s.text), ["C'est noté, vous ne recevrez plus rien."], inbound);
  }
});
test('elle écrit avant le premier message : on lui répond, sans envoyer le premier message en plus', async () => {
  at(T0 + 90 * DAY); const id = await company(), p = person(id); pass(20e3); z.say(p.phone, 'Bonjour, je viens de remplir le formulaire'); script.push(say('repondre', 'Bonjour, quel projet ?'));
  await engine.tick(id); pass(4 * MIN); await engine.tick(id); assert.deepEqual(p.sent().map((s) => s.text), ['Bonjour, quel projet ?']);
});
test('refus dans la pub, puis elle écrit : réponse possible, aucune relance, et absente = à rappeler', async () => {
  at(T0 + 100 * DAY); const id = await company({ inbound: 'all' }); db.run('UPDATE accounts SET inbound_since = ? WHERE id = ?', clock.now(), id);
  const r = engine.addLead(engine.account(id), { name: 'Paul', phone: '+33699999991', consent: 'refused', consentText: "J'accepte WhatsApp (non coché)", source: 'pub Meta' });
  pass(MIN); z.say('+33699999991', 'Bonjour, une question'); await engine.tick(id); assert.equal(engine.lead(r.id).source, 'whatsapp'); assert.ok(engine.lead(r.id).consent_at);
  db.run("UPDATE leads SET state = 'talking', called = 0, call_reason = NULL WHERE id = ?", r.id); for (let i = 0; i < 40; i++) { pass(6 * HOUR); await engine.tick(id); }
  assert.equal(z.sent.filter((s) => s.phone === '+33699999991').length, 0);
  db.run("INSERT INTO bookings (lead_id, account_id, start_at, end_at, status) VALUES (?, ?, ?, ?, 'booked')", r.id, id, clock.now() - HOUR, clock.now() - HOUR / 2);
  await engine.setOutcome(engine.account(id), engine.lead(r.id), 'noshow'); assert.equal(z.sent.filter((s) => s.phone === '+33699999991').length, 0); assert.match(engine.lead(r.id).call_reason, /Absent/);
});
test('la phrase pour passer la main se règle', async () => {
  at(T0 + 110 * DAY); const id = await company({ hand: 'Je reviens vers vous.' }), p = await opened(id);
  await exchange(id, p, 'Je veux un humain', say('passer', 'x', { raison: 'Veut un humain.' })); assert.equal(p.sent().at(-1).text, 'Je reviens vers vous.');
});
test('toute nouvelle discussion : une ancienne discussion reste à l\'humain', async () => {
  at(T0 + 120 * DAY); const id = await company(); z.say('+33700000011', 'Salut c\'est Marc'); pass(HOUR);
  set(id, { inbound: 'all' }); db.run('UPDATE accounts SET inbound_since = ? WHERE id = ?', clock.now(), id); pass(MIN);
  z.say('+33700000011', 'Tu es là ?'); z.say('+33700000012', 'Bonjour, vous faites les cuisines ?'); await engine.tick(id);
  assert.deepEqual(db.all('SELECT phone FROM leads WHERE account_id = ?', id).map((l) => l.phone), ['+33700000012']);
});
test('formulaires de pub : lus une fois, avec le métier, et un refus n\'est jamais contacté', async () => {
  at(T0); const id = await company({ forms: true, formsConsent: "J'accepte d'être recontacté sur WhatsApp." }); db.run('UPDATE accounts SET forms_since = ? WHERE id = ?', T0, id);
  const lead = (n, x = {}) => z.leads.push({ platform: 'meta', leadgenId: `lg${n}`, formName: 'Cuisine 44', createdTime: new Date(clock.now()).toISOString(), consents: null, fields: { full_name: `Anne ${n}`, phone_number: `+3371111110${n}`, email: 'a@b.fr', votre_budget: 'je ne sais pas' }, ...x });
  pass(1000); lead(1); lead(2, { consents: [{ key: 'whatsapp', is_checked: false }] }); lead(3, { fields: { full_name: 'Sans numéro' } });
  await engine.tick(id); pass(2 * MIN); await engine.tick(id); pass(2 * MIN); await engine.tick(id);
  const ls = db.all('SELECT * FROM leads WHERE account_id = ? ORDER BY id', id); assert.equal(ls.length, 2);
  assert.equal(ls[0].campaign, 'Cuisine 44'); assert.match(ls[0].note, /budget/); assert.equal(ls[0].call_reason, null);
  assert.equal(z.sent.filter((s) => s.phone === '+33711111101').length, 1); assert.equal(z.sent.filter((s) => s.phone === '+33711111102').length, 0); assert.match(ls[1].call_reason, /pas accepté WhatsApp/);
  db.run("UPDATE leads SET state = 'new', call_reason = NULL WHERE id = ?", ls[1].id); await engine.tick(id); assert.equal(z.sent.filter((s) => s.phone === '+33711111102').length, 0);
  z.fail.push({ on: 'GET /leads', status: 403, code: 'insufficient_scope' }); pass(2 * MIN); const q = person(id); pass(4 * MIN); await engine.tick(id);
  assert.match(engine.account(id).problem || '', /Formulaires de pub/); assert.equal(q.sent().length, 1, 'le reste continue');
});
test('absent : un seul message pour reprendre, puis l\'agent recale', async () => {
  at(T0); const id = await company(), p = await opened(id);
  await exchange(id, p, 'Un vrai projet', first); await exchange(id, p, 'Oui parfait', fix); assert.equal(p.row.state, 'booked');
  await assert.rejects(engine.setOutcome(engine.account(id), p.row, 'noshow'), /Aucun rendez-vous passé/);
  pass(3 * DAY); const m = await engine.setOutcome(engine.account(id), p.row, 'noshow'); assert.equal(m.status, 'sent'); assert.match(p.sent().at(-1).text, /manqué/);
  const n = p.sent().length; await engine.setOutcome(engine.account(id), p.row, 'noshow'); for (let i = 0; i < 20; i++) { pass(12 * HOUR); await engine.tick(id); } assert.equal(p.sent().length, n);
  await exchange(id, p, 'Oui je veux bien', first); await exchange(id, p, 'Oui', fix); assert.equal(p.row.state, 'booked');
  const s = stats(id, engine.profileOf(engine.account(id)), 30).total; assert.deepEqual([s.received, s.replied, s.booked, s.noshow], [1, 1, 1, 1]);
});
test('signé après un stop : rien ne part', async () => {
  at(T0); const id = await company(), p = await opened(id); engine.stopLead(p.row); const n = p.sent().length;
  assert.equal(await engine.setOutcome(engine.account(id), p.row, 'signed'), null); assert.equal(p.sent().length, n); assert.equal(p.row.state, 'stopped');
});
test('sans relance ni rappel pour une personne', async () => {
  at(T0); const id = await company(), p = await opened(id); db.run('UPDATE leads SET quiet = 1 WHERE id = ?', p.id);
  for (let i = 0; i < 20; i++) { pass(12 * HOUR); await engine.tick(id); } assert.equal(p.sent().length, 1);
});
test('le CRM : signé, dans l\'ordre, réessayé, et jamais vers une adresse privée', async () => {
  for (const ip of ['127.0.0.1', '10.1.1.1', '169.254.169.254', '192.168.1.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '100.64.0.1']) assert.ok(privateIp(ip), ip);
  for (const ip of ['93.184.216.34', '2606:2800:220:1::1']) assert.ok(!privateIp(ip), ip);
  for (const u of ['http://crm.fr/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://a:b@crm.fr', 'https://2130706433/x', 'pas une adresse']) assert.throws(() => checkHookUrl(u), undefined, u);
  await assert.rejects(hookPost.send('https://localtest.me/x', {}, '{}'));
  at(T0); const { seal } = await import('../src/crypto.js'), id = await company(), got = []; let down = true;
  hookPost.send = async (url, h, body) => { if (down) throw new Error('réponse 500'); got.push([h['x-setter-signature'], JSON.parse(body)]); };
  db.run("UPDATE accounts SET hook_url = 'https://crm.exemple.test/x', hook_secret = ? WHERE id = ?", seal('secret'), id);
  const p = await opened(id); assert.equal(engine.account(id).hook_error, 'réponse 500'); down = false; pass(2 * MIN); await exchange(id, p, 'Stop');
  await flushHooks(id); assert.deepEqual(got.map((g) => g[1].event), ['lead.created', 'lead.replied', 'lead.stopped']); assert.match(got[0][0], /^sha256=[0-9a-f]{64}$/);
});
test('alerte par mail quand il faut rappeler', async () => {
  at(T0); const id = await company({ notifyEmail: 'chef@exemple.test' }); db.run("UPDATE accounts SET mailbox_id = 'mail_1' WHERE id = ?", id);
  const p = await opened(id); await exchange(id, p, 'Je veux signer', say('passer', "Je préviens l'équipe.", { raison: 'Veut signer.' })); await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(z.mails.at(-1).to[0].email, 'chef@exemple.test'); assert.match(z.mails.at(-1).text, /Veut signer/);
});
test('un gros fichier se dépose en deux temps', async () => {
  const id = await company(); assert.match(await zernio.upload(id, { bytes: Buffer.alloc(5e6, 1), type: 'video/mp4', filename: 'é.mp4' }, 'k1'), /^https:\/\/media/); assert.match(await zernio.upload(id, { bytes: Buffer.from('x'), type: 'application/pdf', filename: 'é.pdf' }, 'k2'), /^https:\/\/media/);
});

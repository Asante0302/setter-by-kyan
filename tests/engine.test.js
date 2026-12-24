import test, { after, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { z, clock, MIN, HOUR, DAY, T0, at, pass, db, engine, script, asked, say, company, person, opened, exchange, first, fix } from './helpers.js';

after(() => z.close());
beforeEach(() => { at(Math.max(clock.now() + 30 * DAY, T0)); while (new Date(clock.now()).getUTCDay() !== 2) pass(DAY); at(Math.floor(clock.now() / DAY) * DAY + 9 * HOUR); z.busy = []; z.events.clear(); z.fail = []; });
afterEach(() => { db.run('UPDATE accounts SET live = 0'); assert.equal(script.length, 0, "l'IA n'a pas été appelée comme prévu"); });
const last = (p) => p.sent().at(-1)?.text;

test('le parcours complet : demande, question, créneau, agenda, confirmation, rappels', async () => {
  const id = await company(), p = person(id, { email: 'claire@exemple.test', note: 'Refaire ma cuisine' });
  await engine.tick(id); assert.equal(p.sent().length, 0, 'pas avant une minute');
  pass(2 * MIN); await engine.tick(id);
  assert.match(last(p), /^Bonjour, je suis Julien, de Cuisines Martin\./); assert.doesNotMatch(last(p), /IA|assistant/);
  await exchange(id, p, 'Un vrai projet', say('repondre', "Ok, merci. Qu'est-ce qui vous gêne le plus ?"));
  await exchange(id, p, 'Trop sombre', first);
  await exchange(id, p, 'Oui parfait', fix);
  assert.match(last(p), /^C'est noté, .* à \d+ h.*claire@exemple\.test/);
  assert.equal(p.row.state, 'booked'); assert.equal(z.events.size, 1);
  const e = [...z.events.values()][0]; assert.equal(e.conferencing.url.startsWith('https://meet'), true); assert.equal(e.participants[0].email, 'claire@exemple.test');
  const b = engine.bookingOf(p.id); assert.equal(Date.parse(e.start), b.start_at);
});
test('rappels : la veille et une heure avant, une seule fois chacun', async () => {
  const id = await company(), p = await opened(id);
  await exchange(id, p, 'Un vrai projet', ({ slots }) => { const s = slots.findLast((x) => x.morning); return say('repondre', `${s.label}, ça vous va ?`, { proposes: [s.code] }); });
  await exchange(id, p, 'Oui', fix);
  const b = engine.bookingOf(p.id), n = p.sent().length;
  at(b.start_at - DAY + 2 * HOUR); await engine.tick(id); pass(MIN); await engine.tick(id);
  assert.equal(p.sent().length, n + 1); assert.match(last(p), /c'est demain à/);
  at(b.start_at - HOUR); await engine.tick(id); pass(MIN); await engine.tick(id);
  assert.equal(p.sent().length, n + 2); assert.match(last(p), /c'est aujourd'hui à/);
});
test('stop : un seul accusé de réception, puis plus rien, même si le numéro revient', async () => {
  const id = await company(), p = await opened(id);
  z.say(p.phone, 'STOP'); pass(1000); await engine.tick(id);
  assert.equal(last(p), "C'est noté, vous ne recevrez plus rien."); assert.equal(p.row.state, 'stopped');
  const n = p.sent().length;
  z.say(p.phone, 'Et sinon ?'); for (let i = 0; i < 10; i++) { pass(DAY); await engine.tick(id); }
  assert.equal(p.sent().length, n);
  assert.equal(engine.addLead(engine.account(id), { name: 'X', phone: p.phone, consent: true, consentText: 'accord écrit ici' }).status, 'stopped');
  db.run('DELETE FROM leads WHERE id = ?', p.id);
  assert.equal(engine.addLead(engine.account(id), { name: 'X', phone: p.phone, consent: true, consentText: 'accord écrit ici' }).status, 'stopped', 'le stop survit à la suppression');
  assert.equal(await engine.humanSend(engine.account(id), { id: p.id }, 'coucou').catch(() => null), null);
});
test("un stop écrit pendant que l'IA réfléchit bloque sa réponse", async () => {
  const id = await company(), p = await opened(id);
  await exchange(id, p, 'Un vrai projet', () => { z.say(p.phone, 'stop'); return say('repondre', "Ok. Qu'est-ce qui vous gêne le plus ?"); });
  assert.equal(p.sent().length, 2); assert.match(last(p), /vous ne recevrez plus rien/);
});
test('deux messages de suite : une seule réponse', async () => {
  const id = await company(), p = await opened(id);
  z.say(p.phone, 'Bonjour'); pass(5000); await engine.tick(id); z.say(p.phone, 'Un vrai projet'); pass(5000); await engine.tick(id);
  script.push(say('repondre', "Ok. Qu'est-ce qui vous gêne le plus ?")); pass(2 * MIN); await engine.tick(id); pass(MIN); await engine.tick(id);
  assert.equal(p.sent().length, 2);
});
test("un humain écrit depuis le téléphone : l'agent se tait", async () => {
  const id = await company(), p = await opened(id);
  z.phoneWrites(p.phone, 'Bonjour, ici Julien en direct'); pass(MIN); await engine.tick(id);
  assert.equal(p.row.state, 'human');
  z.say(p.phone, 'Ah super'); pass(MIN); await engine.tick(id); pass(8 * DAY); await engine.tick(id);
  assert.equal(p.sent().length, 1); assert.match(p.row.call_reason, /A écrit/);
});
test('la réponse de Zernio se perd : le même message ne part pas deux fois', async () => {
  const id = await company(), p = person(id); pass(2 * MIN);
  z.fail.push({ on: 'POST /messages', status: 503, code: 'unavailable', retryable: true, after: true });
  await engine.tick(id); pass(MIN); await engine.tick(id); pass(MIN); await engine.tick(id);
  assert.equal(p.sent().length, 1); assert.equal(p.row.state, 'talking');
  assert.equal(db.all("SELECT * FROM messages WHERE lead_id = ? AND dir = 'out'", p.id).length, 1);
});
test("un message refusé pour de bon : la personne passe dans « à rappeler »", async () => {
  const id = await company(), p = person(id); pass(2 * MIN);
  z.fail.push({ on: 'POST /messages', status: 400, code: 'invalid_recipient', message: 'Not on WhatsApp', retryable: false });
  await engine.tick(id); assert.equal(p.row.state, 'human'); assert.match(p.row.call_reason, /Not on WhatsApp/);
});

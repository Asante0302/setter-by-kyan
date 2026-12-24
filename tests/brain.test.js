import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { z, PROFILE, cleanProfile, say } from './helpers.js';
const { check, STOP, think, systemPrompt } = await import('../src/brain.js');
const { templateSpecs } = await import('../src/profile.js');
const { script } = await import('./helpers.js');
after(() => z.close());
const profile = cleanProfile(PROFILE), start = Date.parse('2027-03-11T10:00:00Z');
const ctx = (x = {}) => ({ profile, slots: [{ start, end: start + 18e5, code: '0311-1100', label: 'jeudi 11 mars à 11 h' }], offered: [], lastIn: 'Bonjour', ...x });
const faults = (o, c) => check(o, ctx(c)).join(' ; ');

test('les stops sont reconnus sans IA', () => {
  for (const t of ['stop', 'STOP !', 'Stop.', 'arrêtez de m\'écrire', 'Arrête de me contacter', 'ne me contactez plus', "Ne m'écrivez plus svp", 'supprimez mes données', 'supprimez-moi de votre liste', 'désabonnez-moi', 'Désinscription', 'stop les messages', 'arretez de m envoyer des messages', 'Merci de ne plus me contacter', 'ne plus me contacter', 'Je ne veux plus être contacté', 'laissez-moi tranquille', 'Stop merci', 'STOP svp', 'Arrêtez', 'merci, stop', 'unsubscribe', 'STOP, ne me contactez pas', 'ne me contactez pas svp', 'STOP!!!', 'Stop, arrêtez vos messages', 'Ne me contactez pas.']) assert.ok(STOP.test(t), t);
});
test('une phrase normale ne déclenche pas de stop', () => {
  for (const t of ['on veut stopper les fuites', "ma cuisine s'arrête au salon", 'il ne faut plus attendre', "ne m'appelez pas, écrivez-moi", 'je ne veux pas de rendez-vous', "l'ancien cuisiniste ne m'a plus écrit", 'on peut arrêter une date ?', 'non merci', 'le chantier est au stop', 'ne me contactez pas par téléphone, écrivez-moi', 'ne me contactez pas avant 18h', 'ne me contactez pas au bureau', "Vous ne m'envoyez pas de photos ?", "Pourquoi vous ne m'envoyez pas un devis ?", "Vous ne m'envoyez pas d'invitation ?", "Vous ne m'envoyez pas", 'Ne me relancez pas si je ne réponds pas vite, je travaille', 'Stop, je me suis trompé, plutôt mardi', 'Ne me contactez pas ?']) assert.ok(!STOP.test(t), t);
});
test('le code refuse les fautes graves', () => {
  assert.equal(faults(say('repondre', "Ok. Qu'est-ce qui vous gêne le plus ?")), '');
  for (const [m, r] of [['Comptez 8 000 €', /prix/], ['Voyez www.exemple.fr', /lien/], ['Ça va ? Et vous ?', /plusieurs/], ['Super 😀', /emoji/], ['Bien — merci', /tiret/], ['Non, je ne suis pas un robot', /humain/], ['Je suis bien un humain', /humain/], ['Tu veux venir ?', /tutoies/], ["C'est noté pour jeudi", /agenda/], ['Jeudi à 11 h, ça vous va ?', /code/], ['x'.repeat(300), /200/], ['', /vide/]]) assert.match(faults(say('repondre', m)), r, m);
});
test("« c'est une IA ? » : seule la vérité passe", () => {
  for (const q of ["C'est un robot ?", 'Vous êtes une IA ?', 'je parle à un humain ?', "C'est un bot", 'Vous êtes une vraie personne ?', 'réponse automatique ?', 'cest une ia ?', "T'es un robot", 'Je parle à qui, une machine ?']) {
    assert.match(faults(say('repondre', 'Je suis Julien, de Cuisines Martin.'), { lastIn: q }), /vérité/, q);
    assert.equal(faults(say('repondre', "Oui, je suis l'assistant IA de Julien, chez Cuisines Martin."), { lastIn: q }), '', q);
  }
});
test("à « c'est un robot ? », aucun mensonge ne passe et la vérité part toujours", async () => {
  for (const m of ["Non non, aucun assistant, c'est Paul en personne.", "Non, pas une IA, c'est bien Paul.", "Je suis l'assistant IA de Julien, chez Cuisines Martin. Non, pas un robot en fait."]) assert.match(faults(say('repondre', m), { lastIn: "C'est un robot ?" }), /vérité/, m);
  const lie = say('repondre', "Non, pas une IA, c'est bien Paul."), ask = () => think({ key: 'x', profile, history: [{ dir: 'in', text: "C'est un robot ?" }], slots: [], offered: [] });
  script.push(lie, lie, lie); assert.equal((await ask()).message, "Je suis l'assistant IA de Julien, chez Cuisines Martin.");
  script.push(say('passer', 'x', { raison: 'y' })); assert.match((await ask()).intro, /assistant IA/);
});
test('un créneau : jamais inventé, jamais fixé sans un oui', () => {
  assert.match(faults(say('repondre', 'Jeudi 11 mars à 15 h ?', { proposes: ['0311-1500'] })), /pas dans la liste/);
  assert.match(faults(say('repondre', 'Jeudi 11 mars à 15 h ?', { proposes: ['0311-1100'] })), /pas celui écrit/);
  assert.match(faults(say('fixer', "C'est noté.", { creneau: '0311-1100' })), /pas encore dit oui/);
  assert.equal(faults(say('fixer', "C'est noté.", { creneau: '0311-1100' }), { offered: ['0311-1100'] }), '');
  assert.equal(faults(say('fixer', "C'est noté.", { creneau: '0311-1100' }), { lastIn: 'jeudi 11h ça me va' }), '');
});
test('trois mauvaises réponses : un humain reprend, rien de faux ne part', async () => {
  script.push(say('repondre', 'Comptez 8 000 €'), say('repondre', 'Entre 5 000 et 9 000 €'), say('repondre', 'Environ 7 000 €'));
  const r = await think({ key: 'x', profile, history: [{ dir: 'in', text: 'Combien ?' }], slots: [], offered: [] });
  assert.equal(r.action, 'passer'); assert.equal(r.message, null);
});
test('les textes ne contiennent ni trou ni faute de liaison', () => {
  for (const tone of ['vous', 'tu']) {
    const p = cleanProfile({ ...PROFILE, tone, company: 'Atelier Bois' });
    for (const s of Object.values(templateSpecs(p))) { assert.doesNotMatch(s.text, /undefined|null|\bde Atelier/); assert.ok(s.text.length < 550); }
    assert.doesNotMatch(systemPrompt(p), /\{\{|undefined/);
  }
  assert.match(templateSpecs(cleanProfile({ ...PROFILE, company: 'Atelier Bois' })).opening.text, /d'Atelier Bois/);
});
test("la case « dire que c'est une IA » change le premier message", () => {
  assert.match(templateSpecs(cleanProfile({ ...PROFILE, sayAi: true })).opening.text, /^Bonjour, je suis l'assistant IA de Julien, chez Cuisines Martin\./);
});
test('les jours fériés français', async () => {
  const { holiday } = await import('../src/slots.js');
  for (const d of [[2026, 12, 25], [2027, 3, 29], [2027, 5, 6], [2027, 5, 17], [2028, 4, 17]]) assert.ok(holiday(...d), d.join('-'));
  for (const d of [[2026, 12, 24], [2027, 3, 28], [2027, 5, 7]]) assert.ok(!holiday(...d), d.join('-'));
});
test("« c'est noté » est réservé à un rendez-vous accepté", () => {
  for (const m of ["C'est noté, à bientôt.", "Parfait, c'est bien noté."]) { assert.ok(check(say('repondre', m), ctx()).some((x) => /c'est noté/.test(x)), m); assert.deepEqual(check({ ...say('repondre', m), booked: true }, ctx()), []); }
  assert.deepEqual(check(say('sans_appel', "C'est noté, on reste ici. Qu'est-ce qui vous gêne le plus ?"), ctx()), []);
});
test('« vous êtes » n\'est pas un tutoiement', () => {
  for (const m of ['Pas de souci, vous êtes déjà servi. Bonne pose à vous.', 'Vous êtes à Marseille, vous restez sur place ?']) assert.deepEqual(check(say('repondre', m), ctx()), [], m);
  for (const m of ['Tu veux venir ?', 'Et ton projet ?', 'Tes meubles sont vieux ?']) assert.ok(check(say('repondre', m), ctx()).includes('tu la tutoies'), m);
});

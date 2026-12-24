// La démo : tout tourne sur cette machine, avec un faux Zernio, une IA de théâtre et de faux prospects.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeZernio } from './fake-zernio.js';

const z = await fakeZernio();
process.env.DEMO = '1'; process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'setter-demo-'));
process.env.ZERNIO_API = `${z.url}/v2`; process.env.ZERNIO_WEB = z.url;
const { ai, ASKS_AI, STOP } = await import('../src/brain.js');
const { run } = await import('../src/db.js');
const { hashPassword } = await import('../src/crypto.js');
const { cleanProfile, consentText } = await import('../src/profile.js');
const zernio = await import('../src/zernio.js'), engine = await import('../src/engine.js');

const out = (action, message, x = {}) => ({ action, message, proposes: [], creneau: '', raison: '', ...x });
ai.ask = async ({ context: { profile: p, history, slots, offered } }) => {
  await new Promise((ok) => setTimeout(ok, 700));
  const last = history.at(-1).text, asked = history.some((m) => m.dir === 'out' && m.text.includes(p.question)), s = slots.find((x) => !offered.includes(x.code));
  const propose = (start) => out('repondre', `${start} ${s.label.replace(/^./, (c) => c.toUpperCase())}, ça vous va ?`, { proposes: [s.code] });
  if (STOP.test(last)) return out('stop', "C'est noté, vous ne recevrez plus rien.", { raison: last });
  if (ASKS_AI.test(last)) return out('repondre', `Oui, je suis l'assistant IA de ${p.sender}, chez ${p.company}. ${p.host} sera bien là au rendez-vous.`);
  if (/remboursement|avocat|col[èe]re|plainte/i.test(last)) return out('passer', "Je préviens l'équipe, on vous répond directement.", { raison: `Se plaint : « ${last} »` });
  if (/combien|prix|tarif/i.test(last)) return propose('Ça dépend de votre pièce, on vous le donne au rendez-vous.');
  if (/^(oui|ok|parfait|ça me va|d'accord)/i.test(last) && offered.length) return out('fixer', "C'est noté.", { creneau: offered.at(-1) });
  if (/pas int[ée]ress|non merci/i.test(last)) return out('refus', "Pas de souci, merci de me l'avoir dit.", { raison: last });
  return asked ? propose("Le plus simple, c'est de venir voir sur place.") : out('repondre', `Merci, je comprends mieux.\n${p.question}`);
};
const a = Number(run('INSERT INTO accounts (email, password, created_at, slug, tested) VALUES (?, ?, ?, ?, 1)', 'demo@exemple.test', hashPassword('demo-demo'), Date.now(), 'demo').lastInsertRowid);
const profile = cleanProfile({ company: 'Cuisines Martin', sender: 'Julien', role: 'fondateur', offer: 'On dessine, on fabrique et on pose des cuisines, avec la même équipe du début à la fin.', need: 'projet de cuisine', question: "Qu'est-ce qui vous gêne le plus dans votre cuisine aujourd'hui ?", meeting: 'une visite de 30 minutes chez la personne', facts: 'On se déplace à 40 km autour de Nantes.\nLa pose dure une semaine en moyenne.', notForUs: 'habite à plus de 40 km' });
run('UPDATE accounts SET profile = ? WHERE id = ?', JSON.stringify(profile), a);
await zernio.useKey(a, 'sk_test');
run("UPDATE accounts SET whatsapp_id = 'wa_1', whatsapp_name = 'Cuisines Martin', calendar_id = 'cal_1', calendar_name = 'google Agenda' WHERE id = ?", a);
await engine.submitTemplates(a);
run('UPDATE accounts SET live = 1 WHERE id = ?', a);

// Chaque faux prospect a son texte, et une personne ajoutée par le formulaire suit le premier.
const SCRIPTS = { '+33611111101': ['Un vrai projet', 'Elle est trop sombre et on se marche dessus', 'Oui parfait'], '+33611111102': ['Je regarde un peu', "C'est combien une cuisine chez vous ?", 'Je vais réfléchir'], '+33611111103': ['Vous avez posé ma cuisine en mars et je veux un remboursement'], '+33611111104': ["C'est un robot ?", 'Ah ok. Un vrai projet alors'], '+33611111105': ['Stop'] };
const step = new Map();
z.onSend = (phone) => { const i = step.get(phone) || 0, line = (SCRIPTS[phone] || SCRIPTS['+33611111101'])[i]; if (!line) return; step.set(phone, i + 1); setTimeout(() => z.say(phone, line), 2500 + Math.random() * 2500); };
const acc = engine.account(a);
for (const [name, phone, note] of [['Claire Petit', '+33611111101', 'Refaire ma cuisine de 12 m²'], ['Hugo Leroy', '+33611111102', null], ['Nadia Morel', '+33611111103', null], ['Paul Girard', '+33611111104', 'Une cuisine ouverte'], ['Sophie Blanc', '+33611111105', null]]) engine.addLead(acc, { name, phone, note, email: name === 'Claire Petit' ? 'claire@exemple.test' : '', consent: true, consentText: consentText(profile) });
const { start } = await import('../src/server.js');
await start();
console.log('Démo : connectez-vous avec demo@exemple.test et demo-demo. Rien ne part pour de vrai.');

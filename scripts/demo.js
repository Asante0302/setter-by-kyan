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

const out = (action, message, x = {}) => ({ action, message, proposes: [], creneau: '', fichier: '', raison: '', ...x });
ai.ask = async ({ context: { profile: p, history, slots, offered, files, sentFiles, introduce } }) => {
  await new Promise((ok) => setTimeout(ok, 700));
  const last = history.at(-1).text, asked = history.some((m) => m.dir === 'out' && m.text.includes(p.question)), s = slots.find((x) => !offered.includes(x.code));
  const propose = (start) => out('repondre', `${start} ${s.label.replace(/^./, (c) => c.toUpperCase())}, ça vous va ?`, { proposes: [s.code] });
  if (introduce) return out('repondre', `Je suis l'assistant IA de ${p.sender}, chez ${p.company}. ${p.question}`);
  if (STOP.test(last)) return out('stop', "C'est noté, vous ne recevrez plus rien.", { raison: last });
  if (ASKS_AI.test(last)) return out('repondre', `Oui, je suis l'assistant IA de ${p.sender}, chez ${p.company}. ${p.host} sera bien là au rendez-vous.`);
  if (/remboursement|avocat|col[èe]re|plainte/i.test(last)) return out('passer', "Je préviens l'équipe, on vous répond directement.", { raison: `Se plaint : « ${last} »` });
  const f = files.find((x) => !sentFiles.includes(x.id));
  if (f && /exemple|photo|r[ée]alisation/i.test(last)) return out('repondre', `Bien sûr, voici une cuisine posée cet automne.\n${p.question}`, { fichier: `F${f.id}` });
  if (/combien|prix|tarif/i.test(last)) return propose('Ça dépend de votre pièce, on vous le donne au rendez-vous.');
  if (/^(oui|ok|parfait|ça me va|d'accord)/i.test(last) && offered.length) return out('fixer', "C'est noté.", { creneau: offered.at(-1) });
  if (/pas int[ée]ress|non merci/i.test(last)) return out('refus', "Pas de souci, merci de me l'avoir dit.", { raison: last });
  return asked ? propose("Le plus simple, c'est de venir voir sur place.") : out('repondre', `Merci, je comprends mieux.\n${p.question}`);
};
const a = Number(run('INSERT INTO accounts (created_at, slug, tested) VALUES (?, ?, 1)', Date.now(), 'demo').lastInsertRowid);
run("INSERT INTO users (id, email, password, created_at) VALUES (1, 'demo@exemple.test', ?, ?)", hashPassword('demo-demo'), Date.now()); run("INSERT INTO access VALUES (1, ?, 'owner')", a);
const profile = cleanProfile({ company: 'Cuisines Martin', sender: 'Julien', role: 'fondateur', offer: 'On dessine, on fabrique et on pose des cuisines, avec la même équipe du début à la fin.', need: 'projet de cuisine', question: "Qu'est-ce qui vous gêne le plus dans votre cuisine aujourd'hui ?", meeting: 'une visite de 30 minutes chez la personne', facts: 'On se déplace à 40 km autour de Nantes.\nLa pose dure une semaine en moyenne.', notForUs: 'habite à plus de 40 km', other: 'le guide gratuit des mesures', niches: [{ name: 'Dressing', match: 'dressing', need: 'projet de dressing', question: "Qu'est-ce qui ne rentre pas aujourd'hui ?" }] });
run('UPDATE accounts SET profile = ? WHERE id = ?', JSON.stringify(profile), a);
await zernio.useKey(a, 'sk_test');
run("UPDATE accounts SET whatsapp_id = 'wa_1', whatsapp_name = 'Cuisines Martin', calendar_id = 'cal_1', calendar_name = 'google Agenda' WHERE id = ?", a);
run("INSERT INTO files (account_id, name, use_when, type, url, filename, size, created_at) VALUES (?, 'Avant et après', 'la personne demande des exemples', 'file', 'https://exemple.test/avant-apres.pdf', 'avant-apres.pdf', 240000, ?)", a, Date.now());
await engine.submitTemplates(a);
run('UPDATE accounts SET live = 1 WHERE id = ?', a);

// Trois semaines d'histoire inventée, pour voir les chiffres et les résultats à noter.
const DAY = 864e5, day = (n) => Date.now() - n * DAY, add = (i, name, campaign, x) => {
  const t = day(x.ago), l = Number(run("INSERT INTO leads (account_id, name, phone, source, campaign, consent_text, consent_at, created_at, state, outcome, opened_at, last_in_at, last_out_at, followups) VALUES (?, ?, ?, 'pub Meta', ?, ?, ?, ?, ?, ?, ?, ?, ?, 99)", a, name, `+3361111${2000 + i}`, campaign, consentText(profile), t, t, x.state || (x.outcome ? 'closed' : 'talking'), x.outcome || null, t, x.replied ? t + 36e5 : null, t + 37e5).lastInsertRowid);
  run("INSERT INTO messages (lead_id, dir, author, text, action, at) VALUES (?, 'out', 'agent', ?, 'opening', ?)", l, `Bonjour, je suis Julien, de Cuisines Martin. Vous regardez par curiosité, ou vous avez un vrai projet ?`, t);
  if (x.replied) run("INSERT INTO messages (lead_id, dir, author, text, at) VALUES (?, 'in', 'person', 'Un vrai projet, oui', ?)", l, t + 36e5);
  if (x.rdv) { const s = Math.floor((t + 2 * DAY) / 36e5) * 36e5; run("INSERT INTO bookings (account_id, lead_id, start_at, end_at, outcome, reminded_eve, reminded_hour) VALUES (?, ?, ?, ?, ?, 1, 1)", a, l, s, s + 18e5, x.rdv === true ? null : x.rdv); }
};
[['Inès Fabre', 'Cuisine Nantes', { ago: 20, replied: 1, rdv: 'came', outcome: 'signed' }], ['Louis Garnier', 'Cuisine Nantes', { ago: 17, replied: 1, rdv: 'came', outcome: 'lost' }], ['Emma Roche', 'Cuisine Nantes', { ago: 15, replied: 1 }], ['Karim Haddad', 'Dressing hiver', { ago: 12, replied: 1, rdv: 'noshow', outcome: 'noshow' }], ['Julie Blin', 'Dressing hiver', { ago: 11 }], ['Marc Aubry', 'Cuisine Nantes', { ago: 9, replied: 1, rdv: 'came', outcome: 'signed' }], ['Zoé Lambert', 'Dressing hiver', { ago: 8 }], ['Thomas Weber', 'Cuisine Nantes', { ago: 5, replied: 1, rdv: true, state: 'booked' }]].forEach(([n, c, x], i) => add(i, n, c, x));
run("UPDATE leads SET niche = ? WHERE campaign LIKE 'Dressing%'", profile.niches[0].id);

// Chaque faux prospect a son texte, et une personne ajoutée par le formulaire suit le premier.
const SCRIPTS = { '+33611111101': ['Un vrai projet', 'Elle est trop sombre et on se marche dessus', 'Oui parfait'], '+33611111102': ['Je regarde un peu', 'Vous avez des exemples ?', "C'est combien une cuisine chez vous ?", 'Je vais réfléchir'], '+33611111103': ['Vous avez posé ma cuisine en mars et je veux un remboursement'], '+33611111104': ["C'est un robot ?", 'Ah ok. Un vrai projet alors'], '+33611111105': ['Stop'] };
const step = new Map();
z.onSend = (phone, text, body) => { if (body.attachmentUrl) return; const i = step.get(phone) || 0, line = (SCRIPTS[phone] || SCRIPTS['+33611111101'])[i]; if (!line) return; step.set(phone, i + 1); setTimeout(() => z.say(phone, line), 2500 + Math.random() * 2500); };
const acc = engine.account(a);
for (const [name, phone, note] of [['Claire Petit', '+33611111101', 'Refaire ma cuisine de 12 m²'], ['Hugo Leroy', '+33611111102', null], ['Nadia Morel', '+33611111103', null], ['Paul Girard', '+33611111104', 'Une cuisine ouverte'], ['Sophie Blanc', '+33611111105', null]]) engine.addLead(acc, { name, phone, note, campaign: 'Cuisine Nantes', email: name === 'Claire Petit' ? 'claire@exemple.test' : '', consent: true, consentText: consentText(profile) });
const { start } = await import('../src/server.js');
await start();
console.log('Démo : connectez-vous avec demo@exemple.test et demo-demo. Rien ne part pour de vrai.');

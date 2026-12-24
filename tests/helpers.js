import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeZernio } from '../scripts/fake-zernio.js';

export const z = await fakeZernio();
// Les fichiers d'essai tournent en même temps : chacun son port.
export const PORT = String(process.argv[1]).includes('team') ? '3998' : '3999';
Object.assign(process.env, { DATA_DIR: mkdtempSync(join(tmpdir(), 'setter-test-')), ZERNIO_API: `${z.url}/v2`, ZERNIO_WEB: z.url, ANTHROPIC_API_KEY: 'faux', PUBLIC_URL: `http://127.0.0.1:${PORT}`, PORT, DEMO: '0', SIGNUPS: 'open' });
// Garde-fou : un essai qui charge src/ avant ce fichier parlerait au vrai Zernio. On s'arrête net.
if ((await import('../src/config.js')).config.zernioApi !== `${z.url}/v2`) throw new Error("importez src/ après helpers.js, avec await import()");
export const { clock, MIN, HOUR, DAY } = await import('../src/clock.js');
export const db = await import('../src/db.js');
export const engine = await import('../src/engine.js');
export const zernio = await import('../src/zernio.js');
export const { ai } = await import('../src/brain.js');
export const { cleanProfile } = await import('../src/profile.js');

// Mardi 9 mars 2027, 10 h à Paris.
export const T0 = Date.parse('2027-03-09T09:00:00Z');
let now = T0; clock.now = () => now;
export const at = (t) => { now = t; };
export const pass = (ms) => { now += ms; };

export const PROFILE = { company: 'Cuisines Martin', sender: 'Julien', offer: 'On pose des cuisines.', need: 'projet de cuisine', question: "Qu'est-ce qui vous gêne le plus ?", facts: 'On se déplace à 40 km.' };
export const say = (action, message, x = {}) => ({ action, message, proposes: [], creneau: '', fichier: '', raison: '', ...x });
/** Les réponses de l'IA, dans l'ordre. Une fonction reçoit le contexte. */
export const script = []; export const asked = [];
ai.ask = async ({ context, user, system }) => { asked.push({ user, system }); const n = script.shift(); if (!n) throw new Error("l'IA n'était pas attendue ici"); return typeof n === 'function' ? n(context) : n; };

let n = 0;
export async function company(profile = {}, { calendar = true, live = true } = {}) {
  const id = Number(db.run('INSERT INTO accounts (created_at, slug, tested) VALUES (?, ?, 1)', now, `slug${++n}`).lastInsertRowid);
  db.run('UPDATE accounts SET profile = ? WHERE id = ?', JSON.stringify(cleanProfile({ ...PROFILE, ...profile })), id);
  await zernio.useKey(id, 'sk_test');
  db.run("UPDATE accounts SET whatsapp_id = 'wa_1', whatsapp_name = 'WA', live = ? WHERE id = ?", live ? 1 : 0, id);
  if (calendar) db.run("UPDATE accounts SET calendar_id = 'cal_1', calendar_name = 'googlecalendar Agenda' WHERE id = ?", id);
  await engine.submitTemplates(id);
  return id;
}
let tel = 0;
export function person(id, x = {}) {
  const phone = `+336${String(10000000 + ++tel)}`;
  const r = engine.addLead(engine.account(id), { name: 'Claire Petit', phone, consent: true, consentText: "J'accepte d'être recontactée sur WhatsApp.", ...x });
  return { id: r.id, phone, get row() { return engine.lead(r.id); }, sent: () => z.sent.filter((s) => s.phone === phone) };
}
/** Du premier message à la première réponse de la personne. */
export async function opened(id, x) { const p = person(id, x); pass(3 * MIN); await engine.tick(id); return p; }
export async function exchange(id, p, text, ...answers) { z.say(p.phone, text); script.push(...answers); pass(1000); await engine.tick(id); pass(2 * MIN); await engine.tick(id); }
export const first = ({ slots }) => say('repondre', `On regarde ça ensemble. ${slots[0].label}, ça vous va ?`, { proposes: [slots[0].code] });
export const fix = ({ offered }) => say('fixer', "C'est noté.", { creneau: offered.at(-1) });

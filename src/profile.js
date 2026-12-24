// La fiche de l'entreprise : tout ce que l'agent a le droit de savoir et de dire.
import { sha } from './crypto.js';

export const EMPTY = {
  company: '', sender: '', host: '', role: 'fondateur', tone: 'vous', offer: '', audience: '', need: '',
  question: '', meeting: 'un appel de 30 minutes', facts: '', notForUs: '', proof: '', idea: '', words: '',
  tz: 'Europe/Paris', prefix: '33', days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', breakStart: '12:00', breakEnd: '14:00',
  duration: 30, notice: 3, meet: true, dailyCap: 200, notifyUrl: '', sayAi: false,
};
const MAX = { company: 60, sender: 30, host: 30, role: 40, offer: 600, audience: 300, need: 60, question: 160, meeting: 80, facts: 4000, notForUs: 500, proof: 200, idea: 200, words: 300 };
export const REQUIRED = { company: "le nom de l'entreprise", sender: 'le prénom qui signe', offer: 'ce que vous faites', need: 'le besoin', question: 'la question' };

export class Invalid extends Error {}
export function cleanProfile(input, old = EMPTY) {
  const p = { ...EMPTY, ...old };
  for (const [k, max] of Object.entries(MAX)) if (k in input) {
    p[k] = String(input[k] ?? '').trim();
    if (p[k].length > max) throw new Invalid(`Un texte est trop long (${max} signes au plus).`);
    if (k !== 'facts' && k !== 'offer' && /[\r\n]/.test(p[k])) p[k] = p[k].replace(/\s+/g, ' ');
    if (/[{}]/.test(p[k])) throw new Invalid('Les accolades { } ne sont pas acceptées.');
  }
  if ('tone' in input) p.tone = input.tone === 'tu' ? 'tu' : 'vous';
  if ('tz' in input) { try { new Intl.DateTimeFormat('fr', { timeZone: input.tz }); p.tz = input.tz; } catch { throw new Invalid('Ce fuseau horaire est inconnu.'); } }
  if ('prefix' in input) { p.prefix = String(input.prefix).replace(/\D/g, ''); if (!/^[1-9]\d{0,2}$/.test(p.prefix)) throw new Invalid("L'indicatif du pays est faux (33 pour la France)."); }
  if ('days' in input) { p.days = [...new Set([].concat(input.days).map(Number))].filter((d) => d >= 0 && d <= 6).sort(); if (!p.days.length) throw new Invalid('Choisissez au moins un jour.'); }
  for (const k of ['start', 'end', 'breakStart', 'breakEnd']) if (k in input) {
    const v = String(input[k] || ''); if (v && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new Invalid('Une heure est mal écrite.'); p[k] = v;
  }
  if (!p.start || !p.end || p.start >= p.end) throw new Invalid("L'heure de fin doit être après l'heure de début.");
  for (const [k, a, b] of [['duration', 10, 240], ['notice', 0, 72], ['dailyCap', 1, 2000]]) if (k in input) {
    const n = Math.round(Number(input[k])); if (!(n >= a && n <= b)) throw new Invalid(`Un nombre est hors limites (${a} à ${b}).`); p[k] = n;
  }
  if ('notifyUrl' in input) {
    p.notifyUrl = String(input.notifyUrl || '').trim();
    if (p.notifyUrl && !/^https:\/\/(discord\.com\/api\/webhooks|hooks\.slack\.com\/services)\/[\w/-]+$/.test(p.notifyUrl)) throw new Invalid("L'adresse d'alerte doit être un webhook Discord ou Slack.");
  }
  for (const k of ['meet', 'sayAi']) if (k in input) p[k] = Boolean(input[k]);
  if (!p.host) p.host = p.sender;
  return p;
}
export const missing = (p) => Object.entries(REQUIRED).filter(([k]) => !p[k]).map(([, v]) => v);

const dot = (s) => s.replace(/[\s.!?]+$/, '');
const de = (s) => (/^[aeiouyhàâéèêëîïôûü]/i.test(s) ? "d'" : 'de ') + s;
/** Les 5 messages qui ouvrent une discussion ou la reprennent. WhatsApp les relit avant le premier envoi. */
export function templateSpecs(p) {
  const tu = p.tone === 'tu', stop = 'Répondez STOP pour ne plus recevoir de message.'.replace('Répondez', tu ? 'Réponds' : 'Répondez');
  const who = p.sayAi ? `l'assistant IA de ${p.sender}, chez ${p.company}` : `${p.sender}, ${de(p.company)}`;
  const list = [
    ['opening', 'MARKETING', tu
      ? `Bonjour, je suis ${who}. Tu as laissé tes coordonnées sur notre formulaire. Tu regardes par curiosité, ou tu as un vrai ${p.need} ?`
      : `Bonjour, je suis ${who}. Vous avez laissé vos coordonnées sur notre formulaire. Vous regardez par curiosité, ou vous avez un vrai ${p.need} ?`],
    ['followup1', 'MARKETING', tu ? `On n'a pas fini notre échange. Ton ${p.need}, c'est toujours d'actualité ?` : `On n'a pas fini notre échange. Votre ${p.need}, c'est toujours d'actualité ?`, stop],
    ['followup2', 'MARKETING', p.idea ? `Une idée en passant : ${dot(p.idea)}. Ça ${tu ? 'te' : 'vous'} parle ?` : `Je reviens vers ${tu ? 'toi pour ton' : 'vous pour votre'} ${p.need}. On prend quelques minutes pour en parler ?`, stop],
    ['followup3', 'MARKETING', `Dernier message de ma part.${p.proof ? ` ${dot(p.proof)}.` : ''} Si ${tu ? 'ton' : 'votre'} ${p.need} revient, ${tu ? 'réponds-moi' : 'répondez-moi'} ici. Je ${tu ? 'te' : 'vous'} laisse tranquille après ça.`, stop],
    ['reminder', 'UTILITY', `Petit rappel : notre rendez-vous, c'est {{1}}. Toujours bon pour ${tu ? 'toi' : 'vous'} ?`, null, 'demain à 11 h'],
  ];
  return Object.fromEntries(list.map(([k, category, text, footer, example]) => {
    const components = [{ type: 'body', text, ...(example ? { example: { body_text: [[example]] } } : {}) }];
    if (footer) components.push({ type: 'footer', text: footer });
    return [k, { category, text, footer: footer || null, name: `setter_${k}_${sha(JSON.stringify([category, components])).slice(0, 10)}`, components }];
  }));
}
export function consentText(p) {
  return `J'accepte que ${p.company || "l'entreprise"} me recontacte sur WhatsApp et par téléphone, avec l'aide d'un assistant IA. Je peux dire STOP à tout moment.`;
}
export function normalPhone(raw, prefix) {
  let s = String(raw || '').replace(/[^\d+]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (!s.startsWith('+')) s = `+${prefix}${s.replace(/^0/, '')}`;
  if (s.startsWith(`+${prefix}0`) && prefix !== '39') s = `+${prefix}${s.slice(prefix.length + 2)}`;
  if (!/^\+[1-9]\d{7,14}$/.test(s) || (s.startsWith('+33') && !/^\+33[1-9]\d{8}$/.test(s))) throw new Invalid('Ce numéro de téléphone est faux.');
  return s;
}

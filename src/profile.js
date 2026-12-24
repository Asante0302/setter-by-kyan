// La fiche de l'entreprise : tout ce que l'agent a le droit de savoir et de dire.
import { sha } from './crypto.js';

export const EMPTY = {
  company: '', sender: '', host: '', role: 'fondateur', tone: 'vous', offer: '', audience: '', need: '',
  question: '', meeting: 'un appel de 30 minutes', facts: '', notForUs: '', other: '', avoid: '', style: '', proof: '', idea: '', words: '',
  opening: '', hand: '', origin: 'sur notre formulaire',
  tz: 'Europe/Paris', prefix: '33', days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', breakStart: '12:00', breakEnd: '14:00',
  duration: 30, notice: 3, meet: true, dailyCap: 200, notifyUrl: '', notifyEmail: '', sayAi: false,
  warmup: true, newCap: 100,
  followups: [{ after: 1, text: '', file: null }, { after: 2, text: '', file: null }, { after: 4, text: '', file: null }],
  followDays: [1, 2, 3, 4, 5], followStart: 9, followEnd: 19,
  inbound: 'off', inboundText: 'Bonjour, je viens de votre site',
  forms: false, formsConsent: '',
  niches: [],
};
const MAX = { company: 60, sender: 30, host: 30, role: 40, offer: 600, audience: 300, need: 60, question: 160, meeting: 80, facts: 4000, notForUs: 500, other: 300, avoid: 500, style: 800, proof: 200, idea: 200, words: 300, opening: 500, hand: 200, origin: 80, inboundText: 80, formsConsent: 500 };
const LONG = ['facts', 'offer', 'style', 'avoid', 'opening'];
/** Ce qu'une fiche métier peut remplacer. Un champ vide garde le texte de la fiche générale. */
export const NICHE = ['need', 'question', 'offer', 'audience', 'words', 'facts', 'proof', 'idea', 'notForUs', 'other', 'avoid', 'opening', 'origin'];
export const REQUIRED = { company: "le nom de l'entreprise", sender: 'le prénom qui signe', offer: 'ce que vous faites', need: 'le besoin', question: 'la question' };
const HUMAN = /je (ne )?suis pas (du tout )?(un |une )?(robot|bot|ia|machine|assistant)|je suis (bien |vraiment )?(un humain|une vraie personne)/i;

export class Invalid extends Error {}
function text(k, raw) {
  let v = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
  if (v.length > MAX[k]) throw new Invalid(`Un texte est trop long (${MAX[k]} signes au plus).`);
  if (!LONG.includes(k)) v = v.replace(/\s+/g, ' ');
  if (/[{}]/.test(v)) throw new Invalid('Les accolades { } ne sont pas acceptées.');
  if (['opening', 'idea', 'proof', 'hand'].includes(k) && HUMAN.test(v)) throw new Invalid("L'agent ne peut pas dire qu'il est un humain.");
  if (k === 'opening') v = v.replace(/\n{3,}/g, '\n\n');
  return v;
}
const int = (raw, a, b) => { const n = Math.round(Number(raw)); if (!(n >= a && n <= b)) throw new Invalid(`Un nombre est hors limites (${a} à ${b}).`); return n; };
const weekdays = (raw) => { const d = [...new Set([].concat(raw).map(Number))].filter((x) => x >= 0 && x <= 6).sort(); if (!d.length) throw new Invalid('Choisissez au moins un jour.'); return d; };

export function cleanProfile(input, old = EMPTY) {
  const p = { ...EMPTY, ...old };
  for (const k of Object.keys(MAX)) if (k in input) p[k] = text(k, input[k]);
  if ('tone' in input) p.tone = input.tone === 'tu' ? 'tu' : 'vous';
  if ('tz' in input) { try { new Intl.DateTimeFormat('fr', { timeZone: input.tz }); p.tz = input.tz; } catch { throw new Invalid('Ce fuseau horaire est inconnu.'); } }
  if ('prefix' in input) { p.prefix = String(input.prefix).replace(/\D/g, ''); if (!/^[1-9]\d{0,2}$/.test(p.prefix)) throw new Invalid("L'indicatif du pays est faux (33 pour la France)."); }
  for (const k of ['days', 'followDays']) if (k in input) p[k] = weekdays(input[k]);
  for (const k of ['start', 'end', 'breakStart', 'breakEnd']) if (k in input) {
    const v = String(input[k] || ''); if (v && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new Invalid('Une heure est mal écrite.'); p[k] = v;
  }
  if (!p.start || !p.end || p.start >= p.end) throw new Invalid("L'heure de fin doit être après l'heure de début.");
  for (const [k, a, b] of [['duration', 10, 240], ['notice', 0, 72], ['dailyCap', 1, 2000], ['newCap', 1, 1000], ['followStart', 8, 19], ['followEnd', 9, 20]]) if (k in input) p[k] = int(input[k], a, b);
  if (p.followStart >= p.followEnd) throw new Invalid('Les relances : la fin doit être après le début.');
  if ('notifyUrl' in input) {
    p.notifyUrl = String(input.notifyUrl || '').trim();
    if (p.notifyUrl && !/^https:\/\/(discord\.com\/api\/webhooks|hooks\.slack\.com\/services)\/[\w/-]+$/.test(p.notifyUrl)) throw new Invalid("L'adresse d'alerte doit être un webhook Discord ou Slack.");
  }
  if ('notifyEmail' in input) { p.notifyEmail = String(input.notifyEmail || '').trim().slice(0, 200); if (p.notifyEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.notifyEmail)) throw new Invalid("L'adresse mail est fausse."); }
  for (const k of ['meet', 'sayAi', 'warmup', 'forms']) if (k in input) p[k] = Boolean(input[k]);
  if ('inbound' in input) p.inbound = ['site', 'all'].includes(input.inbound) ? input.inbound : 'off';
  if (p.inbound === 'site' && p.inboundText.length < 8) throw new Invalid('Le texte du bouton WhatsApp est trop court (8 signes au moins).');
  if (p.forms && !/whatsapp/i.test(p.formsConsent)) throw new Invalid("Collez la phrase d'accord de votre formulaire de pub. Elle doit parler de WhatsApp.");
  if ('followups' in input) {
    if (!Array.isArray(input.followups) || input.followups.length > 5) throw new Invalid('5 relances au plus.');
    p.followups = input.followups.map((f) => {
      const t = String(f?.text ?? '').replace(/\s+/g, ' ').trim();
      if (t.length > 500) throw new Invalid('Une relance est trop longue (500 signes au plus).');
      if (/[{}]/.test(t)) throw new Invalid('Les accolades { } ne sont pas acceptées.');
      if (HUMAN.test(t)) throw new Invalid("L'agent ne peut pas dire qu'il est un humain.");
      return { after: int(f?.after, 1, 60), text: t, file: Number(f?.file) || null };
    });
    if (p.followups.slice(1, -1).filter((f) => !f.text).length > 1) throw new Invalid('Écrivez le texte des relances du milieu, sinon elles se répètent.');
  }
  if ('niches' in input) {
    if (!Array.isArray(input.niches) || input.niches.length > 20) throw new Invalid('20 fiches métier au plus.');
    const ids = new Set();
    p.niches = input.niches.map((n) => {
      const o = { id: /^[a-z0-9]{4,12}$/.test(n?.id || '') && !ids.has(n.id) ? n.id : sha(`${Math.random()}`).slice(0, 8), name: String(n?.name || '').replace(/\s+/g, ' ').trim().slice(0, 40), match: String(n?.match || '').replace(/\s+/g, ' ').trim().slice(0, 300) };
      if (!o.name) throw new Invalid('Une fiche métier n\'a pas de nom.');
      ids.add(o.id);
      for (const k of NICHE) { const v = text(k, n[k]); if (v) o[k] = v; }
      return o;
    });
  }
  if (p.sayAi) for (const o of [p, ...p.niches]) if (o.opening && !/\bIA\b/.test(o.opening)) throw new Invalid('Vous avez coché « dire que c\'est une IA » : écrivez « assistant IA » dans le premier message.');
  if (!p.host) p.host = p.sender;
  return p;
}
/** Ce que l'agent écrit quand il passe la main. */
export const handText = (p) => p.hand || `Je préviens l'équipe, on ${p.tone === 'tu' ? 'te' : 'vous'} répond directement.`;
export const missing = (p) => Object.entries(REQUIRED).filter(([k]) => !p[k]).map(([, v]) => v);

const plain = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** La fiche métier qui va avec une campagne, un formulaire ou un identifiant de pub. */
export function pickNiche(p, ...hints) {
  const all = plain(hints.filter(Boolean).join(' | '));
  if (!all) return null;
  let best = null, size = 0;
  for (const n of p.niches) for (const w of [n.name, ...n.match.split(',')].map((x) => plain(x).trim())) if (w.length > 1 && w.length > size && all.includes(w)) { best = n.id; size = w.length; }
  return best;
}
/** La fiche générale, complétée par la fiche métier. */
export function forNiche(p, id) {
  const n = p.niches.find((x) => x.id === id);
  if (!n) return p;
  const { name, match, id: _, facts, ...rest } = n;
  return { ...p, ...rest, facts: [p.facts, facts].filter(Boolean).join('\n'), nicheName: name };
}

const dot = (s) => s.replace(/[\s.!?]+$/, '');
const de = (s) => (/^[aeiouyhàâéèêëîïôûü]/i.test(s) ? "d'" : 'de ') + s;
/** Les messages d'une fiche : le premier et les relances. */
function talk(p) {
  const tu = p.tone === 'tu', stop = `${tu ? 'Réponds' : 'Répondez'} STOP pour ne plus recevoir de message.`;
  const who = p.sayAi ? `l'assistant IA de ${p.sender}, chez ${p.company}` : `${p.sender}, ${de(p.company)}`;
  const last = p.followups.length - 1;
  const auto = (i) => (i === 0 ? `On n'a pas fini notre échange. ${tu ? 'Ton' : 'Votre'} ${p.need}, c'est toujours d'actualité ?`
    : i === last ? `Dernier message de ma part.${p.proof ? ` ${dot(p.proof)}.` : ''} Si ${tu ? 'ton' : 'votre'} ${p.need} revient, ${tu ? 'réponds-moi' : 'répondez-moi'} ici. Je ${tu ? 'te' : 'vous'} laisse tranquille après ça.`
      : p.idea ? `Une idée en passant : ${dot(p.idea)}. Ça ${tu ? 'te' : 'vous'} parle ?` : `Je reviens vers ${tu ? 'toi pour ton' : 'vous pour votre'} ${p.need}. On prend quelques minutes pour en parler ?`);
  return [
    ['opening', p.opening || (tu
      ? `Bonjour, je suis ${who}. Tu as laissé tes coordonnées ${p.origin}. Tu regardes par curiosité, ou tu as un vrai ${p.need} ?`
      : `Bonjour, je suis ${who}. Vous avez laissé vos coordonnées ${p.origin}. Vous regardez par curiosité, ou vous avez un vrai ${p.need} ?`), null, null],
    ...p.followups.map((f, i) => [`followup${i + 1}`, f.text || auto(i), stop, f.file]),
  ];
}
const HEADER = { image: 'image', video: 'video', file: 'document' };
/** Tous les messages que WhatsApp relit avant le premier envoi. files = les fichiers de l'entreprise. */
export function templateSpecs(p, files = []) {
  const tu = p.tone === 'tu', out = {};
  const add = (k, category, body, footer, fileId, example, label) => {
    const f = files.find((x) => x.id === fileId && HEADER[x.type]), components = [];
    if (f) components.push({ type: 'header', format: HEADER[f.type], example: { header_handle: [f.url] } });
    components.push({ type: 'body', text: body, ...(example ? { example: { body_text: [[example]] } } : {}) });
    if (footer) components.push({ type: 'footer', text: footer });
    out[k] = { category, text: body, footer: footer || null, label, media: f ? { type: HEADER[f.type], link: f.url, filename: f.filename, name: f.name } : null, name: `setter_${k.split('@')[0]}_${sha(JSON.stringify([category, components])).slice(0, 10)}`, components };
  };
  const base = talk(p);
  for (const [k, t, foot, file] of base) add(k, 'MARKETING', t, foot, file, null, null);
  add('reminder', 'UTILITY', `Petit rappel : notre rendez-vous, c'est {{1}}. Toujours bon pour ${tu ? 'toi' : 'vous'} ?`, null, null, 'demain à 11 h');
  add('noshow', 'MARKETING', `On s'est manqué pour notre rendez-vous. ${tu ? 'Tu veux' : 'Vous voulez'} qu'on en reprenne un autre ?`, `${tu ? 'Réponds' : 'Répondez'} STOP pour ne plus recevoir de message.`);
  // Une fiche métier n'ajoute un modèle que si son texte change vraiment.
  for (const n of p.niches) talk(forNiche(p, n.id)).forEach(([k, t, foot, file], i) => { if (t !== base[i][1]) add(`${k}@${n.id}`, 'MARKETING', t, foot, file, null, n.name); });
  return out;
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

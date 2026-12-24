// Les dates qu'une personne écrit : « le 14 janvier », « lundi prochain », « la semaine prochaine », « pas avant février ».
import { DAY } from './clock.js';

const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const WD = `(?:${DAYS.join('|')})`, D = '(1er|\\d{1,2})', M = `(${MONTHS.join('|')})`, NUM = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, quinze: 15 };
const plain = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’]/g, "'");

/** Rend des périodes [premier jour, dernier jour], en dates UTC à minuit. today = la date du jour, dans le même format. */
export function datesIn(text, today) {
  const out = [], now = new Date(today), y = now.getUTCFullYear(), m0 = now.getUTCMonth(), wd = now.getUTCDay();
  let s = plain(text).replace(/\b\d{1,2}\s?(h|heures?)\s?(\d\d)?\b/g, ' ').replace(/\b\d{1,2}\s?:\s?\d\d\b|\b24\s?\/\s?7\b/g, ' ');
  const add = (a, b = a) => { if (b >= today && a - today < 300 * DAY) out.push([Math.max(a, today), b]); };
  const eat = (re, f) => { s = s.replace(new RegExp(re, 'g'), (...x) => (f(x) === false ? x[0] : ' ')); };
  /** Le prochain jour d du mois m. Un jour qui n'existe pas (31 février) est ignoré. */
  const date = (d, m) => { const n = d === '1er' ? 1 : Number(d); for (const yy of [y, y + 1]) { const t = Date.UTC(yy, m, n); if (new Date(t).getUTCMonth() === m && n > 0 && t >= today) return t; } return null; };
  const one = (d, m) => { const t = m >= 0 && m < 12 ? date(d, m) : null; if (t === null) return false; add(t); };
  const month = (m, a = 1, b = 0) => { const yy = m < m0 ? y + 1 : y; add(Date.UTC(yy, m, a), b ? Date.UTC(yy, m, b) : Date.UTC(yy, m + 1, 0)); };
  const monday = today + ((8 - wd) % 7 || 7) * DAY; // le lundi de la semaine prochaine

  eat(`\\bsemaine du ${D}(?: ${M})?\\b`, ([, d, mo]) => { const t = date(d, mo ? MONTHS.indexOf(mo) : Number(d) >= now.getUTCDate() ? m0 : (m0 + 1) % 12); if (t !== null) add(t, t + 6 * DAY); });
  eat(`\\b(?:${WD} )?(?:le )?${D} ${M}\\b`, ([, d, mo]) => { one(d, MONTHS.indexOf(mo)); });
  eat(`\\b(?:${WD} )?(?:le )?${D}\\s?/\\s?(\\d{1,2})(?:\\s?/\\s?\\d{2,4})?\\b`, ([, d, n]) => one(d, Number(n) - 1));
  eat(`\\b(debut|mi|fin)[ -](?:de )?${M}\\b`, ([, part, mo]) => month(MONTHS.indexOf(mo), ...{ debut: [1, 10], mi: [11, 20], fin: [21] }[part]));
  eat(`\\b${M}\\b`, ([, mo]) => month(MONTHS.indexOf(mo)));
  eat('\\b(debut|fin) du mois prochain|\\ble mois prochain|\\bapres les (?:fetes|vacances de noel)', ([x, part]) => (/fetes|noel/.test(x) ? add(Date.UTC(m0 > 8 ? y + 1 : y, 0, 2), Date.UTC(m0 > 8 ? y + 1 : y, 0, 12)) : month((m0 + 1) % 12, ...(part === 'debut' ? [1, 10] : part === 'fin' ? [21] : []))));
  eat('\\bdans (\\d{1,2}|une?|deux|trois|quatre|cinq|six|quinze) (jours?|semaines?|mois)\\b', ([, n, u]) => { const k = NUM[n] || Number(n), t = today + k * (u[0] === 'j' ? 1 : u[0] === 's' ? 7 : 30) * DAY; add(t, u[0] === 'j' ? t : t + 6 * DAY); });
  eat(`\\b(${DAYS.join('|')}) (?:de la semaine prochaine|en huit)\\b`, ([, d]) => add(monday + ((DAYS.indexOf(d) + 6) % 7) * DAY));
  eat('\\b(?:la )?semaine prochaine\\b', () => add(monday, monday + 6 * DAY));
  eat(`\\b(${DAYS.join('|')})( prochain)?\\b(?: ${D}\\b)?`, ([, d, next, n]) => {
    if (n) for (const mo of [m0, (m0 + 1) % 12]) { const t = date(n, mo); if (t !== null && new Date(t).getUTCDay() === DAYS.indexOf(d)) return add(t); }
    const t = today + ((DAYS.indexOf(d) - wd + 7) % 7 || 7) * DAY; add(t); if (next && t < monday) add(t + 7 * DAY);
  });
  eat(`\\ble ${D}(?=\\s*(?:$|[,.!?;)]|(?:a|vers|au|matin|apres|plutot|alors|me|ca|c'est|si|ou|et|je|on|serait|fin|en)\\b))`, ([, d]) => (date(d, m0) !== null && date(d, m0) - today < 32 * DAY ? one(d, m0) : one(d, (m0 + 1) % 12)));
  eat("\\bapres[ -]?demain\\b", () => add(today + 2 * DAY)); eat('\\bdemain\\b', () => add(today + DAY)); eat("\\baujourd'hui\\b|\\bce soir\\b", () => add(today));
  return out;
}

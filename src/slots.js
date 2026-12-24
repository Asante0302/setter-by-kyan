import { clock, MIN, HOUR, DAY } from './clock.js';
import { all } from './db.js';
import * as zernio from './zernio.js';

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** L'heure locale d'un instant dans un fuseau. */
export function local(ts, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ts)).map((x) => [x.type, Number(x.value)]));
  return { y: p.year, m: p.month, d: p.day, h: p.hour, min: p.minute, wd: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() };
}
/** L'instant qui correspond à une heure locale (les changements d'heure sont pris en compte). */
export function instant(y, m, d, h, min, tz) {
  const want = Date.UTC(y, m - 1, d, h, min);
  let ts = want;
  for (let i = 0; i < 3; i++) { const l = local(ts, tz); ts += want - Date.UTC(l.y, l.m - 1, l.d, l.h, l.min); }
  return ts;
}
export const hourText = (l) => `${l.h} h${l.min ? ` ${String(l.min).padStart(2, '0')}` : ''}`;
export function label(ts, tz) {
  const l = local(ts, tz);
  return `${JOURS[l.wd]} ${l.d === 1 ? '1er' : l.d} ${MOIS[l.m - 1]} à ${hourText(l)}`;
}
export function whenText(ts, tz) {
  const a = local(clock.now(), tz), b = local(ts, tz);
  const days = Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / DAY);
  return days === 0 ? `aujourd'hui à ${hourText(b)}` : days === 1 ? `demain à ${hourText(b)}` : label(ts, tz);
}
export const codeOf = (ts, tz) => { const l = local(ts, tz), z = (n) => String(n).padStart(2, '0'); return `${z(l.m)}${z(l.d)}-${z(l.h)}${z(l.min)}`; };
const mins = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

/** Les jours fériés en France. Ailleurs, on bloque ses jours dans l'agenda. */
export function holiday(y, m, d) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, k = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * k + 114;
  const easter = Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1), days = Math.round((Date.UTC(y, m - 1, d) - easter) / DAY);
  return ['1-1', '5-1', '5-8', '7-14', '8-15', '11-1', '11-11', '12-25'].includes(`${m}-${d}`) || [1, 39, 50].includes(days);
}

/** Les créneaux libres : heures d'ouverture, moins l'agenda, moins les rendez-vous déjà pris ici. */
export async function freeSlots(account, profile, { ignoreLead } = {}) {
  const { tz, days, start, end, breakStart, breakEnd, duration, notice } = profile;
  const now = clock.now(), from = now + notice * HOUR, to = now + 14 * DAY, len = duration * MIN;
  const taken = all("SELECT start_at, end_at, lead_id FROM bookings WHERE account_id = ? AND status = 'booked' AND end_at > ?", account.id, now)
    .filter((b) => b.lead_id !== ignoreLead).map((b) => [b.start_at, b.end_at]);
  if (account.calendar_id) {
    for (const b of await zernio.busyTimes(account.id, account.calendar_id, new Date(now).toISOString(), new Date(to + DAY).toISOString())) {
      taken.push([Date.parse(b.from ?? b.start), Date.parse(b.to ?? b.end)]);
    }
  }
  const step = Math.max(30, duration), out = [];
  for (let i = 0; i <= 14; i++) {
    const noon = local(now, tz), ref = new Date(Date.UTC(noon.y, noon.m - 1, noon.d + i));
    if (!days.includes(ref.getUTCDay()) || (profile.prefix === '33' && holiday(ref.getUTCFullYear(), ref.getUTCMonth() + 1, ref.getUTCDate()))) continue;
    for (let t = mins(start); t + duration <= mins(end); t += step) {
      if (breakStart && breakEnd && t < mins(breakEnd) && t + duration > mins(breakStart)) continue;
      const s = instant(ref.getUTCFullYear(), ref.getUTCMonth() + 1, ref.getUTCDate(), Math.floor(t / 60), t % 60, tz);
      if (s < from || taken.some(([a, b]) => s < b && s + len > a)) continue;
      out.push({ start: s, end: s + len, code: codeOf(s, tz), label: label(s, tz), morning: t < 12 * 60 });
    }
  }
  return out;
}
/** Ce que l'agent voit : 5 jours, avec le premier et le dernier créneau de chaque demi-journée. */
export function shortlist(slots) {
  const halves = new Map(), days = new Set();
  for (const s of slots) {
    const day = s.code.slice(0, 4); days.add(day); if (days.size > 5) break;
    const k = day + s.morning; if (!halves.has(k)) halves.set(k, []); halves.get(k).push(s);
  }
  return [...halves.values()].flatMap((h) => (h.length > 1 ? [h[0], h.at(-1)] : h));
}
/** Le seul moment où une relance peut partir : par défaut du lundi au vendredi, de 9 h à 19 h, jamais un jour férié. */
export function followupTime(ts, { tz, prefix, followDays, followStart, followEnd }) { const l = local(ts, tz); return !(prefix === '33' && holiday(l.y, l.m, l.d)) && followDays.includes(l.wd) && l.h >= followStart && l.h < followEnd; }

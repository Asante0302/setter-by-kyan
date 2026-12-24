import { clock, MIN, HOUR, DAY } from './clock.js';
import { all } from './db.js';
import * as zernio from './zernio.js';
import { datesIn } from './dates.js';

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

/** On prend rendez-vous jusqu'à 60 jours à l'avance. Sans date demandée, on lit seulement les 14 prochains jours. */
export const HORIZON = 60, NEAR = 14;
/** Les créneaux libres : heures d'ouverture, moins l'agenda, moins les rendez-vous déjà pris ici. */
export async function freeSlots(account, profile, { ignoreLead, ahead = NEAR } = {}) {
  const { tz, days, start, end, breakStart, breakEnd, duration, notice } = profile;
  const now = clock.now(), from = now + notice * HOUR, to = now + ahead * DAY, len = duration * MIN;
  const taken = all("SELECT start_at, end_at, lead_id FROM bookings WHERE account_id = ? AND status = 'booked' AND end_at > ?", account.id, now)
    .filter((b) => b.lead_id !== ignoreLead).map((b) => [b.start_at, b.end_at]);
  if (account.calendar_id) {
    const parts = []; for (let t = now; t < to + DAY; t += 30 * DAY) parts.push([t, Math.min(t + 30 * DAY, to + DAY)]); // 30 jours à la fois
    for (const b of (await Promise.all(parts.map(([a, z]) => zernio.busyTimes(account.id, account.calendar_id, new Date(a).toISOString(), new Date(z).toISOString())))).flat()) taken.push([Date.parse(b.from ?? b.start), Date.parse(b.to ?? b.end)]);
  }
  const step = Math.max(30, duration), out = [];
  for (let i = 0; i <= ahead; i++) {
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
const dayOf = (s) => s.code.slice(0, 4), edges = (list) => (list.length > 1 ? [list[0], list.at(-1)] : list);
/** Ce que l'agent voit : 5 jours, avec le premier et le dernier créneau de chaque demi-journée. Les veilles de fête restent libres, mais on ne les propose pas de nous-mêmes. */
export function shortlist(slots) {
  const halves = new Map(), days = new Set();
  for (const s of slots) {
    const day = dayOf(s); if (day === '1224' || day === '1231') continue; days.add(day); if (days.size > 5) break;
    const k = day + s.morning; if (!halves.has(k)) halves.set(k, []); halves.get(k).push(s);
  }
  return [...halves.values()].flatMap(edges);
}
/** La liste habituelle, plus les jours dont la personne parle, avec une phrase pour l'IA sur chacun. */
export async function slotsFor(account, profile, history, { ignoreLead, offered = [] } = {}) {
  const { tz } = profile, now = clock.now(), dayAt = (ts) => { const l = local(ts, tz); return Date.UTC(l.y, l.m - 1, l.d); }, today = dayAt(now);
  const asked = [], seen = new Set();
  for (const m of history.filter((x) => x.dir === 'in').slice(-6).reverse()) for (const r of datesIn(m.text, dayAt(m.at || now))) if (r[1] >= today && !seen.has(String(r))) { seen.add(String(r)); asked.push(r); }
  const wanted = asked.slice(0, 4), off = (t) => Math.round((t - today) / DAY);
  const codeDay = (c) => { const m = Number(c.slice(0, 2)) - 1, d = Number(c.slice(2, 4)), y = new Date(today).getUTCFullYear(), t = Date.UTC(y, m, d); return t >= today ? t : Date.UTC(y + 1, m, d); };
  const far = Math.max(NEAR, ...wanted.map((r) => off(r[0]) + 7), ...offered.map((c) => off(codeDay(c))).filter((n) => n <= HORIZON));
  const free = await freeSlots(account, profile, { ignoreLead, ahead: Math.min(HORIZON, far) }), keep = new Set([...shortlist(free).map((s) => s.code), ...offered]), notes = [];
  const byDay = new Map(); for (const s of free) { const t = codeDay(s.code); if (!byDay.has(t)) byDay.set(t, []); byDay.get(t).push(s); }
  const name = (t) => { const d = new Date(t); return `${JOURS[d.getUTCDay()]} ${d.getUTCDate() === 1 ? '1er' : d.getUTCDate()} ${MOIS[d.getUTCMonth()]}`; };
  const add = (list) => { for (const s of list) keep.add(s.code); };
  for (const [a, b] of wanted) {
    const title = a === b ? name(a) : `du ${name(a)} au ${name(b)}`;
    if (off(a) > HORIZON) { notes.push(`${title} : trop loin, l'agenda s'arrête au ${name(today + HORIZON * DAY)}`); continue; }
    const inside = [...byDay].filter(([t]) => t >= a && t <= b);
    if (a === b && inside.length) { add(inside[0][1]); notes.push(`${title} : il y a de la place`); continue; } // un jour précis : toutes ses heures
    if (inside.length) { for (const [, list] of inside.slice(0, 5)) add([...edges(list.filter((s) => s.morning)), ...edges(list.filter((s) => !s.morning))]); notes.push(`${title} : il y a de la place`); continue; }
    const d = new Date(a), closed = a === b && (!profile.days.includes(d.getUTCDay()) ? 'pas de rendez-vous ce jour de la semaine' : profile.prefix === '33' && holiday(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) && 'jour férié');
    const close = [[...byDay].findLast(([t]) => t < a), [...byDay].find(([t]) => t > b)].filter(Boolean);
    for (const [, list] of close) add([...edges(list.filter((s) => s.morning)), ...edges(list.filter((s) => !s.morning))]);
    notes.push(`${title} : ${closed || 'plus rien de libre'}${close.length ? `. Le plus proche : ${close.map(([t]) => name(t)).join(' ou ')}` : ''}`);
  }
  return { slots: free.filter((s) => keep.has(s.code)), dates: notes };
}
/** Le seul moment où une relance peut partir : par défaut du lundi au vendredi, de 9 h à 19 h, jamais un jour férié. */
export function followupTime(ts, { tz, prefix, followDays, followStart, followEnd }) { const l = local(ts, tz); return !(prefix === '33' && holiday(l.y, l.m, l.d)) && followDays.includes(l.wd) && l.h >= followStart && l.h < followEnd; }

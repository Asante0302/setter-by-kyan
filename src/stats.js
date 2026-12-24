// Les chiffres : on suit les personnes arrivées pendant la période, jusqu'à leur résultat.
import { all } from './db.js';
import { clock, DAY } from './clock.js';

const COUNTS = `count(*) AS received,
  sum(l.opened_at IS NOT NULL OR l.last_in_at IS NOT NULL) AS contacted,
  sum(l.last_in_at IS NOT NULL) AS replied,
  sum(EXISTS (SELECT 1 FROM bookings b WHERE b.lead_id = l.id AND b.status = 'booked')) AS booked,
  sum(EXISTS (SELECT 1 FROM bookings b WHERE b.lead_id = l.id AND b.status = 'booked' AND b.outcome = 'came')) AS came,
  sum(EXISTS (SELECT 1 FROM bookings b WHERE b.lead_id = l.id AND b.status = 'booked' AND b.outcome = 'noshow')) AS noshow,
  sum(l.outcome = 'signed') AS signed, sum(l.state = 'stopped') AS stopped`;
const zero = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v ?? (k === 'label' ? null : 0)]));

export function stats(accountId, profile, days = 30) {
  days = [7, 30, 90, 365].includes(Number(days)) ? Number(days) : 30;
  const since = clock.now() - days * DAY;
  const total = zero(all(`SELECT ${COUNTS} FROM leads l WHERE l.account_id = ? AND l.created_at >= ?`, accountId, since)[0]);
  const by = (col) => all(`SELECT ${col} AS label, ${COUNTS} FROM leads l WHERE l.account_id = ? AND l.created_at >= ? GROUP BY ${col} ORDER BY received DESC LIMIT 30`, accountId, since).map(zero);
  const names = new Map(profile.niches.map((n) => [n.id, n.name]));
  return { days, total, campaigns: by('coalesce(l.campaign, l.source)'), niches: profile.niches.length ? by('l.niche').map((r) => ({ ...r, label: names.get(r.label) || 'Fiche générale' })) : [] };
}

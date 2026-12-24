// Les personnes, les espaces (un par client) et la marque de l'app.
import { one, all, run, tx, getApp, setApp } from './db.js';
import { token, sha } from './crypto.js';
import { clock, DAY } from './clock.js';
import { Invalid } from './profile.js';

export const adminId = () => one('SELECT min(id) AS id FROM users')?.id;
export const accessOf = (userId, accountId) => one('SELECT role FROM access WHERE user_id = ? AND account_id = ?', userId, accountId)?.role;
export const spacesOf = (userId) => all('SELECT a.id, a.profile, a.live, x.role FROM access x JOIN accounts a ON a.id = x.account_id WHERE x.user_id = ? ORDER BY a.id', userId).map((r) => ({ id: r.id, name: JSON.parse(r.profile).company || 'Nouvel espace', role: r.role, live: Boolean(r.live) }));
export function newSpace(userId) {
  const id = Number(run('INSERT INTO accounts (created_at, slug) VALUES (?, ?)', clock.now(), token(8)).lastInsertRowid);
  run("INSERT INTO access VALUES (?, ?, 'owner')", userId, id);
  return id;
}
export const members = (accountId) => all('SELECT u.id, u.email, x.role FROM access x JOIN users u ON u.id = x.user_id WHERE x.account_id = ? ORDER BY u.id', accountId);
export function invite(accountId, role) {
  const t = token(24);
  run('DELETE FROM invites WHERE expires_at < ?', Date.now());
  run('INSERT INTO invites VALUES (?, ?, ?, ?)', sha(t), accountId, ['owner', 'member'].includes(role) ? role : 'reader', Date.now() + 7 * DAY);
  return t;
}
export const inviteOf = (t) => (t ? one('SELECT * FROM invites WHERE hash = ? AND expires_at > ?', sha(String(t)), Date.now()) : null);
/** Une invitation ne sert qu'une fois, et ne retire jamais un droit. Rend l'espace. */
export const accept = (userId, t) => tx(() => {
  const i = inviteOf(t); if (!i) throw new Invalid('Cette invitation a expiré. Demandez-en une autre.');
  run('DELETE FROM invites WHERE hash = ?', i.hash);
  run("INSERT INTO access VALUES (?, ?, ?) ON CONFLICT (user_id, account_id) DO UPDATE SET role = CASE WHEN role = 'owner' OR excluded.role = 'reader' THEN role ELSE excluded.role END", userId, i.account_id, i.role);
  return i.account_id;
});
export function removeMember(accountId, userId) {
  const role = accessOf(userId, accountId); if (!role) throw new Invalid('Cette personne n\'est pas dans l\'équipe.');
  if (userId === adminId()) throw new Invalid('La personne qui a installé l\'app garde son accès.');
  if (role === 'owner' && one("SELECT count(*) AS n FROM access WHERE account_id = ? AND role = 'owner'", accountId).n < 2) throw new Invalid('Il faut garder au moins un responsable.');
  tx(() => { run('DELETE FROM access WHERE user_id = ? AND account_id = ?', userId, accountId); run('DELETE FROM sessions WHERE user_id = ? AND account_id = ?', userId, accountId); });
}

/* ---------- La marque ---------- */
export const brand = () => ({ name: 'Setter by Kyan', color: '', logo: false, ...JSON.parse(getApp('brand') || '{}') });
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const light = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const LOGO = { 'image/png': '89504e47', 'image/jpeg': 'ffd8ff', 'image/webp': '52494646' };
export function saveBrand(b) {
  const cur = brand();
  if ('name' in b) cur.name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Setter by Kyan';
  if ('color' in b) {
    cur.color = String(b.color || '').toLowerCase();
    if (cur.color && !/^#[0-9a-f]{6}$/.test(cur.color)) throw new Invalid('Cette couleur est fausse.');
    if (cur.color && 1.05 / (light(cur.color) + 0.05) < 4.5) throw new Invalid('Cette couleur est trop claire : le texte blanc ne se lirait pas dessus.');
  }
  if ('logo' in b) {
    if (!b.logo) { cur.logo = false; run("DELETE FROM app WHERE k = 'logo'"); } else {
      const m = String(b.logo).match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/), bytes = m && Buffer.from(m[2], 'base64');
      if (!bytes || bytes.length > 200_000 || !bytes.toString('hex', 0, 4).startsWith(LOGO[m[1]])) throw new Invalid('Le logo doit être une image PNG, JPEG ou WebP de 200 Ko au plus.');
      setApp('logo', JSON.stringify({ type: m[1], data: m[2] })); cur.logo = sha(m[2]).slice(0, 8);
    }
  }
  setApp('brand', JSON.stringify(cur));
}
export const logo = () => { const l = JSON.parse(getApp('logo') || 'null'); return l && { type: l.type, bytes: Buffer.from(l.data, 'base64') }; };
export function brandCss() {
  const c = brand().color; if (!c) return '';
  const deep = `#${rgb(c).map((v) => Math.round(v * 0.72).toString(16).padStart(2, '0')).join('')}`;
  return `:root{--petrol:${c};--deep:${deep}}`;
}

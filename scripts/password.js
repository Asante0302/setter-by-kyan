// Mot de passe oublié : npm run password -- adresse@mail.fr
import { randomBytes } from 'node:crypto';
import { one, run } from '../src/db.js';
import { hashPassword } from '../src/crypto.js';
const email = String(process.argv[2] || '').trim().toLowerCase(), u = one('SELECT id FROM users WHERE email = ?', email);
if (!u) { console.error('Aucun compte avec cette adresse.'); process.exit(1); }
const pw = randomBytes(9).toString('base64url');
run('UPDATE users SET password = ? WHERE id = ?', hashPassword(pw), u.id); run('DELETE FROM sessions WHERE user_id = ?', u.id);
console.log(`Nouveau mot de passe : ${pw}\nChangez-le ensuite dans les réglages.`);

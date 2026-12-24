import { randomBytes, scryptSync, timingSafeEqual, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.js';

let key;
/** La clé qui chiffre les accès (Zernio, Claude) : créée au premier démarrage, à côté de la base. */
function secretKey() {
  if (key) return key;
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const file = join(config.dataDir, 'secret.key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  key = Buffer.from(readFileSync(file, 'utf8').trim(), 'hex');
  if (key.length !== 32) throw new Error('data/secret.key est abîmé');
  return key;
}
export function seal(text) {
  if (!text) return null;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', secretKey(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function open(sealed) {
  if (!sealed) return null;
  const b = Buffer.from(sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', secretKey(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
export const token = (n = 24) => randomBytes(n).toString('base64url');
export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const challenge = (v) => createHash('sha256').update(v).digest('base64url');
export function hashPassword(p) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(p, salt, 32).toString('hex')}`;
}
export function checkPassword(p, stored) {
  const [salt, h] = stored.split(':');
  return timingSafeEqual(Buffer.from(h, 'hex'), scryptSync(p, salt, 32));
}

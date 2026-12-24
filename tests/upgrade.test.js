import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('une base 0.1 passe en 0.2 sans rien perdre', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'setter-01-')); process.env.DATA_DIR = dir;
  const old = new DatabaseSync(join(dir, 'setter.db'));
  old.exec(`PRAGMA foreign_keys = ON; ${readFileSync(new URL('./fixtures/v0.1.sql', import.meta.url), 'utf8')}
    INSERT INTO accounts (id, email, password, created_at, slug, api_token_hash, profile, zernio, whatsapp_id, live, templates) VALUES (3, 'a@b.fr', 'mdp', 5, 'abc', 'h', '{"company":"Martin","followups":null}', 'secret', 'wa', 1, '{"opening":{"active":{"name":"x","text":"Bonjour"}}}'), (4, 'c@d.fr', 'mdp2', 6, 'def', NULL, '{}', NULL, NULL, 0, '{}');
    INSERT INTO sessions VALUES ('s', 3, 9);
    INSERT INTO leads (id, account_id, name, phone, source, consent_text, consent_at, created_at, state) VALUES (1, 3, 'Claire', '+33611111111', 'formulaire', 'oui', 1, 1, 'talking'), (2, 4, 'Paul', '+33611111112', 'formulaire', 'oui', 1, 1, 'new');
    INSERT INTO messages (lead_id, dir, author, text, at) VALUES (1, 'in', 'person', 'Bonjour', 2);
    INSERT INTO bookings (account_id, lead_id, start_at, end_at) VALUES (3, 1, 1, 2); INSERT INTO stops VALUES (3, 'z', 1); INSERT INTO usage VALUES (3, 'j', 1, 2);`);
  old.close();
  const { one, all, run } = await import('../src/db.js');
  assert.deepEqual({ ...one('SELECT slug, zernio, whatsapp_id, live, api_token_hash FROM accounts WHERE id = 3') }, { slug: 'abc', zernio: 'secret', whatsapp_id: 'wa', live: 1, api_token_hash: 'h' });
  assert.deepEqual(all('SELECT u.email, u.password, x.account_id, x.role FROM users u JOIN access x ON x.user_id = u.id ORDER BY u.id').map((r) => ({ ...r })), [{ email: 'a@b.fr', password: 'mdp', account_id: 3, role: 'owner' }, { email: 'c@d.fr', password: 'mdp2', account_id: 4, role: 'owner' }]);
  for (const [t, n] of [['leads', 2], ['messages', 1], ['bookings', 1], ['stops', 1], ['usage', 1]]) assert.equal(one(`SELECT count(*) AS n FROM ${t}`).n, n, t);
  assert.equal(one('SELECT open_after FROM leads WHERE id = 1').open_after, 0);
  run('DELETE FROM accounts WHERE id = 3'); assert.equal(one('SELECT count(*) AS n FROM leads').n, 1, 'les liens entre tables tiennent toujours'); assert.equal(one('SELECT count(*) AS n FROM stops').n, 1);
  // Relancer l'app ne refait rien.
  await import('../src/db.js?encore'); assert.equal(one('SELECT count(*) AS n FROM access').n, 1);
});

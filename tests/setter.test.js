// L'outil des skills, lancé comme Claude le lance : dans un dossier à part, avec une fausse commande claude.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const box = mkdtempSync(join(tmpdir(), 'setter-outil-')), root = resolve('.'), app = join(box, 'app'), fake = join(box, 'claude'), PORT = 3970;
// Rend toujours la même réponse, et garde ce qu'on lui a donné.
writeFileSync(fake, `#!${process.execPath}\nconst fs = require('fs'), a = process.argv, f = a[a.indexOf('--system-prompt-file') + 1]; let t = ''; process.stdin.on('data', (d) => { t += d; }).on('end', () => { fs.writeFileSync(${JSON.stringify(join(box, 'vu.json'))}, JSON.stringify({ args: a.slice(2), system: fs.readFileSync(f, 'utf8'), user: t })); console.log(JSON.stringify({ action: 'repondre', message: "Je comprends. Qu'est-ce qui coince ?", proposes: [], creneau: '', fichier: '', raison: '' })); });\n`); chmodSync(fake, 0o755);
function run(args, { input = '', dir = app, env = {} } = {}) {
  return new Promise((ok) => {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PORT|PUBLIC_URL|DATA_DIR|DEMO|ANTHROPIC|ZERNIO|SETTER)/.test(k)));
    const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(root, 'scripts/setter.js'), ...args], { cwd: box, env: { ...clean, TMPDIR: box, SETTER_DIR: dir, CLAUDE_CODE_EXECPATH: fake, ...env } }); let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('close', (code) => ok({ code, out, err })); p.stdin.end(input);
  });
}
const etape = async () => JSON.parse((await run(['etat'])).out).prochaine_etape.etape;
after(() => run(['arreter']));

test("essayer l'agent marche avant toute installation", async () => {
  assert.equal(await etape(), 'installer');
  let r = await run(['jouer', '--nouveau']); assert.match(r.out, /entreprise inventée : Cuisines Martin/); assert.match(r.out, /AGENT : Bonjour, je suis Julien/);
  const said = 'C\'est "quoi" $HOME `ls` ; rm'; r = await run(['jouer', '--message', '-'], { input: said }); assert.equal(r.err, ''); assert.match(r.out, /AGENT : Je comprends/); assert.match(r.out, /Rien n'est parti/);
  const saw = JSON.parse(readFileSync(join(box, 'vu.json'), 'utf8')); assert.ok(saw.user.includes(JSON.stringify(said))); assert.ok(!saw.args.join(' ').includes('HOME'), 'le message ne passe jamais par la ligne de commande'); assert.equal(saw.args[saw.args.indexOf('--tools') + 1], '');
  assert.match((await run(['jouer'])).out, /PROSPECT : C'est/); assert.ok(!existsSync(app));
});
test("un dossier qui contient autre chose n'est jamais touché", async () => {
  const other = join(box, 'photos'); mkdirSync(other); writeFileSync(join(other, 'vacances.txt'), 'à moi');
  const r = await run(['installer'], { dir: other }); assert.equal(r.code, 1); assert.match(r.err, /contient déjà autre chose/); assert.deepEqual(readdirSync(other), ['vacances.txt']);
});
test('installer, lancer, créer le compte, remplir la fiche, essayer avec sa fiche, arrêter', async () => {
  mkdirSync(app); symlinkSync(join(root, 'node_modules'), join(app, 'node_modules'), 'junction');
  let r = await run(['installer']); assert.equal(r.err, ''); assert.match(r.out, /Installé/); assert.ok(existsSync(join(app, 'src/server.js')));
  writeFileSync(join(app, '.env'), `PORT=${PORT}\n`); assert.equal(await etape(), 'lancer');
  // Sur ce port, une autre copie de l'app répond : elle n'est ni prise pour la nôtre, ni arrêtée.
  const busy = createServer((_, res) => res.end(JSON.stringify({ ok: true, app: 'setter-by-kyan', demo: false, place: 'ailleurs' }))); await new Promise((ok) => busy.listen(PORT, '127.0.0.1', ok));
  assert.equal(await etape(), 'lancer'); assert.match((await run(['arreter'])).out, /déjà arrêtée/);
  r = await run(['lancer', '--sans-navigateur']); busy.close(); busy.closeAllConnections(); assert.match(r.out, new RegExp(`127\\.0\\.0\\.1:${PORT + 1}`), r.err); assert.match(readFileSync(join(app, '.env'), 'utf8'), new RegExp(`^PORT=${PORT + 1}$`, 'm'), 'la même adresse la prochaine fois');
  const B = `http://127.0.0.1:${PORT + 1}`; assert.match((await run(['lancer', '--sans-navigateur'])).out, /tourne déjà/); assert.equal(await etape(), 'compte');
  assert.equal((await fetch(`${B}/api/signup`, { method: 'POST', headers: { 'content-type': 'application/json', origin: B }, body: JSON.stringify({ email: 'a@exemple.test', password: 'motdepasse' }) })).status, 200); assert.equal(await etape(), 'fiche');
  r = await run(['outil', 'modifier_fiche', '--donnees', '-'], { input: JSON.stringify({ champs: { dailyCap: 2000 } }) }); assert.equal(r.code, 1); assert.match(r.err, /par une personne/);
  for (const no of ['envoyer_modeles', 'allumer']) assert.match((await run(['outil', no])).err, /se font dans l'app/);
  r = await run(['outil', 'modifier_fiche', '--donnees', '-'], { input: JSON.stringify({ champs: { company: 'Salon Léa', sender: 'Léa', offer: 'On coiffe à domicile.', need: 'envie de changer de tête', question: "Qu'est-ce qui vous embête avec vos cheveux ?" } }) }); assert.equal(r.err, ''); assert.deepEqual(JSON.parse(r.out).manque, []);
  const lines = "question: Qu'est-ce qui ne tient pas ?\nfacts: Je viens à 20 km.\nfacts: J'apporte tout : même le bac.\ndays: 2,3,4,5,6\nduration: 60\nmeet: non\n"; r = await run(['outil', 'modifier_fiche', '--apercu', '--donnees', '-'], { input: lines }); assert.equal(JSON.parse(r.out).rien_enregistre, true); assert.match(r.out, /vous avez un vrai/);
  assert.equal(JSON.parse((await run(['outil', 'lire_fiche'])).out).fiche.duration, 30); assert.equal((await run(['outil', 'modifier_fiche', '--donnees', '-'], { input: lines })).err, '');
  const { fiche } = JSON.parse((await run(['outil', 'lire_fiche'])).out); assert.deepEqual([fiche.facts, fiche.days, fiche.duration, fiche.meet], ["Je viens à 20 km.\nJ'apporte tout : même le bac.", [2, 3, 4, 5, 6], 60, false]);
  assert.match((await run(['outil', 'modifier_fiche', '--donnees', '-'], { input: 'inconnu: x' })).err, /Ligne non comprise/); assert.equal(await etape(), 'essai'); assert.equal(JSON.parse((await run(['outil', 'essayer', '--donnees', '-'], { input: 'messages: Bonjour\nmessages: Oui' })).out).length, 2);
  assert.match((await run(['jouer', '--nouveau'])).out, /Avec votre fiche : Salon Léa/); r = await run(['jouer', '--message', '-'], { input: 'Bonjour' }); assert.equal(r.err, ''); assert.match(JSON.parse(readFileSync(join(box, 'vu.json'), 'utf8')).system, /Salon Léa/);
  assert.equal(await etape(), 'ia');
  assert.match((await run(['arreter'])).out, /est arrêtée/); assert.match((await run(['arreter'])).out, /déjà arrêtée/); await assert.rejects(fetch(`${B}/health`));
});
test('une mise à jour garde les données, les réglages et l\'ancien code', async () => {
  const pk = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')); writeFileSync(join(app, 'package.json'), JSON.stringify({ ...pk, version: '0.0.1' })); writeFileSync(join(app, 'src/prompt.md'), 'mon texte à moi');
  const r = await run(['installer']); assert.match(r.out, /Mis à jour .* 0\.0\.1 vers/); const [old] = readdirSync(join(app, 'anciennes-versions')); assert.equal(readFileSync(join(app, 'anciennes-versions', old, 'src/prompt.md'), 'utf8'), 'mon texte à moi');
  assert.match(readFileSync(join(app, 'src/prompt.md'), 'utf8'), /# Ta mission/); assert.match(readFileSync(join(app, '.env'), 'utf8'), /PORT=/); assert.ok(existsSync(join(app, 'data/setter.db')));
});
test('jamais deux apps sur les mêmes données, même avec une ancienne version', async (t) => {
  const dot = readFileSync(join(app, '.env'), 'utf8'), port = Number(dot.match(/PORT=(\d+)/)[1]);
  // Une app allumée à la main, sur un autre port : l'outil refuse, ne laisse rien allumé et ne change aucun réglage.
  const env = { ...process.env, DATA_DIR: join(app, 'data'), PORT: String(port + 9) }, p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'inherit'] }); t.after(() => p.kill()); await new Promise((ok) => p.stdout.once('data', ok));
  const busy = createServer((_, res) => res.end('autre chose')); t.after(() => busy.close()); await new Promise((ok) => busy.listen(port, '127.0.0.1', ok));
  let r = await run(['lancer', '--sans-navigateur']); assert.equal(r.code, 1); assert.match(r.err, /déjà allumée sur ces données/); assert.equal(readFileSync(join(app, '.env'), 'utf8'), dot); await assert.rejects(fetch(`http://127.0.0.1:${port + 1}/health`)); assert.ok(!existsSync(join(app, 'data/lancement.json')));
  assert.equal((await fetch(`http://127.0.0.1:${port + 9}/health`)).status, 200, 'celle qui tournait tourne encore'); busy.close(); busy.closeAllConnections(); p.kill(); await new Promise((ok) => p.once('close', ok));
  // La 0.2 répond seulement { ok: true } : on demande de l'arrêter, sans rien lancer ni remplacer.
  const old = createServer((_, res) => res.end('{"ok":true}')); t.after(() => old.close()); await new Promise((ok) => old.listen(port, '127.0.0.1', ok));
  assert.equal(await etape(), 'arreter_ancienne'); for (const c of ['lancer', 'arreter']) { r = await run([c]); assert.equal(r.code, 1); assert.match(r.err, /ancienne version de l'app est encore allumée/); } old.close(); old.closeAllConnections();
  assert.match((await run(['lancer', '--sans-navigateur'])).out, /est ouverte/); assert.match((await run(['arreter'])).out, /est arrêtée/);
});

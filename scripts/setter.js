// L'outil des skills Claude Code : installer, lancer, essayer et régler l'agent sur cet ordinateur.
// node scripts/setter.js aide
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { randomBytes, createHash } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.removeAllListeners('warning'); process.on('warning', (w) => { if (w.name !== 'ExperimentalWarning') console.error(w.message); }); // node:sqlite s'annonce à chaque fois
const HERE = resolve(fileURLToPath(new URL('..', import.meta.url))), APP = resolve(process.env.SETTER_DIR || join(homedir(), 'setter-by-kyan')), WIN = process.platform === 'win32';
const CODE = ['src', 'public', 'scripts', 'docs', 'package.json', 'package-lock.json', 'README.md', 'README.en.md', 'LICENSE', 'NOTICE.md', '.env.example', 'Dockerfile', 'compose.yaml', '.dockerignore', '.gitignore'];
const [cmd = 'aide', ...rest] = process.argv.slice(2), has = (f) => rest.includes(f), opt = (f) => { const i = rest.indexOf(f); return i < 0 ? null : rest[i + 1]; };
class Stop extends Error {}
const json = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const version = (dir) => { const p = json(join(dir, 'package.json')); return p?.name === 'setter-by-kyan' ? p.version : null; };
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Avant la 0.3, l'app ne se présentait pas à cet outil : on ne la pilote pas, et on ne lance rien à côté. */
const tooOld = () => { try { return !readFileSync(join(APP, 'src/server.js'), 'utf8').includes('SETTER_RUN'); } catch { return true; } };
const oldOn = async () => { const x = await health(Number(env().PORT) || 3000); return x?.ok === true && !x.app; };
const STOP_OLD = 'L\'ancienne version de l\'app est encore allumée. Arrêtez-la dans sa fenêtre (Ctrl + C), puis recommencez. Rien n\'a été touché.';

/* ---------- Installer ---------- */
function nodeOk() { const [a, b] = process.versions.node.split('.').map(Number); return a > 22 || (a === 22 && b >= 13); }
function needNode() { if (!nodeOk()) throw new Stop(`Il faut Node.js 22.13 ou plus. Ici : ${process.versions.node}. À télécharger sur https://nodejs.org (version LTS).`); }
async function installer() {
  needNode();
  const mine = version(HERE), old = version(APP), linked = existsSync(join(APP, '.git'));
  if (!mine) throw new Stop('Le code de Setter by Kyan est introuvable à côté de cet outil.');
  if (!old && existsSync(APP) && readdirSync(APP).some((f) => !['node_modules', 'data', '.env'].includes(f))) throw new Stop(`Le dossier ${APP} contient déjà autre chose. Rien n'a été touché. Choisissez un autre dossier avec la variable SETTER_DIR.`);
  let said = `Déjà installé dans ${APP} (version ${old}).`;
  if (old && old !== mine && await oldOn()) throw new Stop(STOP_OLD);
  if (linked) said = `${APP} est un dossier git : je n'y copie rien. Pour le mettre à jour : git pull.`;
  else if (HERE !== APP && (old !== mine || has('--refaire'))) {
    const was = await running(false); if (was) await arreter(false);
    mkdirSync(APP, { recursive: true });
    if (old) { // l'ancien code est gardé à côté ; data et .env ne bougent pas
      const keep = join(APP, 'anciennes-versions', `${old}-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}`); mkdirSync(keep, { recursive: true });
      for (const f of CODE) if (existsSync(join(APP, f))) renameSync(join(APP, f), join(keep, f));
    }
    for (const f of CODE) if (existsSync(join(HERE, f))) cpSync(join(HERE, f), join(APP, f), { recursive: true });
    said = old ? `Mis à jour dans ${APP} : ${old} vers ${mine}. Vos données n'ont pas bougé.` : `Installé dans ${APP} (version ${mine}).`;
    if (was) said += ' L\'app était allumée : relancez-la.';
  }
  const sdk = 'node_modules/@anthropic-ai/sdk', want = json(join(APP, 'package-lock.json'))?.packages?.[sdk]?.version;
  if (json(join(APP, sdk, 'package.json'))?.version !== want) {
    const r = spawnSync('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: APP, shell: WIN, encoding: 'utf8', timeout: 240000 });
    if (r.status !== 0) throw new Stop(`npm n'a pas fini son travail : ${String(r.stderr || r.error?.message || '').trim().slice(-500)}`);
  }
  console.log(said);
}
function installed() { needNode(); if (!version(APP)) throw new Stop('L\'app n\'est pas encore installée. Lancez d\'abord : installer.'); if (tooOld()) throw new Stop(`L'app dans ${APP} est trop ancienne pour cet outil. ${existsSync(join(APP, '.git')) ? 'Arrêtez-la, puis faites git pull dans ce dossier.' : 'Lancez d\'abord : installer.'}`); }

/* ---------- Lancer, arrêter ---------- */
const runFile = (demo) => join(APP, 'data', demo ? 'demo.json' : 'lancement.json');
const env = () => Object.fromEntries((existsSync(join(APP, '.env')) ? readFileSync(join(APP, '.env'), 'utf8') : '').split(/\r?\n/).map((l) => l.match(/^\s*(PORT|PUBLIC_URL|DATA_DIR)\s*=\s*["']?([^"'\s#]*)/)).filter((m) => m?.[2]).map((m) => [m[1], m[2]]));
async function health(port) { try { const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) }); return await r.json(); } catch { return null; } }
const free = (port) => new Promise((ok) => { const s = createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true))); s.listen(port, '127.0.0.1'); });
/** L'app qui tourne, et si c'est bien celle que cet outil a lancée (jamais arrêter un autre programme). */
async function running(demo) {
  const r = json(runFile(demo)), port = r?.port || (demo ? 3100 : Number(env().PORT) || 3000), x = await health(port);
  if (x?.app !== 'setter-by-kyan' || Boolean(x.demo) !== demo) return null;
  const data = resolve(APP, env().DATA_DIR || 'data'); if (!demo && !(existsSync(data) && x.place === createHash('sha256').update(realpathSync(data)).digest('hex'))) return null; // une autre copie de l'app, dans un autre dossier
  return { port, pid: r && x.run === createHash('sha256').update(r.run).digest('hex') ? r.pid : null, url: (!demo && env().PUBLIC_URL) || `http://127.0.0.1:${port}` };
}
function show(url) {
  if (has('--sans-navigateur')) return;
  const [c, ...a] = process.platform === 'darwin' ? ['open', url] : WIN ? ['cmd', '/c', 'start', '""', url] : ['xdg-open', url];
  try { spawn(c, a, { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref(); } catch { /* pas de navigateur ici : l'adresse est écrite */ }
}
async function lancer(demo) {
  installed(); const on = await running(demo); if (on) { show(on.url); return console.log(`${demo ? 'La démo' : 'L\'app'} tourne déjà : ${on.url}`); }
  if (!demo && await oldOn()) throw new Stop(STOP_OLD);
  const want = demo ? 3100 : Number(env().PORT) || 3000, dot = join(APP, '.env'), before = existsSync(dot) ? readFileSync(dot, 'utf8') : null; let port = 0;
  for (let i = 0; i < 20 && !port; i++) if (await free(want + i)) port = want + i;
  if (!port) throw new Stop(`Aucune place libre entre les ports ${want} et ${want + 19}.`);
  mkdirSync(join(APP, 'data'), { recursive: true, mode: 0o700 });
  if (!demo && port !== want) { // la même adresse à chaque fois, sinon la connexion Zernio ne revient pas au bon endroit
    const t = before || ''; writeFileSync(dot, /^\s*PORT\s*=.*$/m.test(t) ? t.replace(/^\s*PORT\s*=.*$/m, `PORT=${port}`) : `${t}${t && !t.endsWith('\n') ? '\n' : ''}PORT=${port}\n`, { mode: 0o600 });
  }
  const run = randomBytes(16).toString('hex'), log = join(APP, 'data', demo ? 'demo.log' : 'app.log'), out = openSync(log, 'w', 0o600), url = `http://127.0.0.1:${port}`;
  const vars = { ...process.env, SETTER_RUN: run, PORT: String(port), ...(demo ? { PUBLIC_URL: url, HOST: '127.0.0.1' } : {}) };
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', demo ? 'scripts/demo.js' : 'src/server.js'], { cwd: APP, env: vars, detached: true, windowsHide: true, stdio: ['ignore', out, out] }); p.unref();
  writeFileSync(runFile(demo), JSON.stringify({ pid: p.pid, port, run }), { mode: 0o600 });
  for (let i = 0; i < 80; i++) { await pause(250); const on2 = await running(demo); if (on2?.pid) { show(on2.url); return console.log(demo ? `La démo est ouverte : ${on2.url}\nAdresse : demo@exemple.test, mot de passe : demo-demo (déjà écrits). Tout est faux, rien ne part.` : `L'app est ouverte : ${on2.url}\nElle tourne tant que cet ordinateur reste allumé.`); } if (p.exitCode !== null) break; }
  p.kill(); rmSync(runFile(demo), { force: true }); if (!demo && port !== want) { if (before === null) rmSync(dot, { force: true }); else writeFileSync(dot, before, { mode: 0o600 }); } // rien ne reste allumé, rien n'est changé
  throw new Stop(`L'app ne démarre pas. Fin du journal :\n${readFileSync(log, 'utf8').slice(-800)}`);
}
async function arreter(demo) {
  const on = await running(demo); if (!on && !demo && await oldOn()) throw new Stop(STOP_OLD);
  if (!on) return console.log(demo ? 'La démo est déjà arrêtée.' : 'L\'app est déjà arrêtée.');
  if (!on.pid) throw new Stop(`L'app sur ${on.url} n'a pas été lancée par cet outil. Arrêtez-la dans sa fenêtre (Ctrl + C).`);
  process.kill(on.pid); for (let i = 0; i < 40 && await health(on.port); i++) await pause(100);
  rmSync(runFile(demo), { force: true }); console.log(demo ? 'La démo est arrêtée.' : 'L\'app est arrêtée : l\'agent ne répond plus.');
}

/* ---------- Lire et régler, avec les mêmes contrôles que l'écran ---------- */
const load = (root, file) => import(pathToFileURL(join(root, 'src', file)).href);
async function open() {
  installed(); process.chdir(APP);
  const db = await load(APP, 'db.js'), engine = await load(APP, 'engine.js'), all = db.all('SELECT id FROM accounts ORDER BY id'), id = Number(opt('--espace')) || (all.length === 1 ? all[0].id : null);
  if (!all.length) return { account: null };
  if (!id) throw new Stop(`Il y a plusieurs espaces. Ajoutez --espace et un numéro : ${all.map((a) => `${a.id} (${engine.profileOf(engine.account(a.id)).company || 'sans nom'})`).join(', ')}.`);
  if (!all.some((a) => a.id === id)) throw new Stop('Cet espace n\'existe pas.');
  return { account: { ...engine.account(id), role: 'owner' }, engine, server: await load(APP, 'server.js') };
}
/** Sans clé Claude dans l'app, c'est Claude Code qui fait parler l'agent. */
async function voice(root, account, engine) {
  if (engine.aiKeyOf(account)) return 'la clé Claude de l\'app';
  const { ai } = await load(root, 'brain.js'), { config } = await load(root, 'config.js'), { askClaude } = await import('./claude.js');
  config.aiKey = 'claude-code'; ai.ask = askClaude; return 'Claude Code, sur votre abonnement';
}
/** La suite de la mise en route : une seule étape à la fois, et qui la fait. */
async function etat() {
  const base = { node: process.versions.node, node_ok: nodeOk(), dossier: APP, version: version(APP), version_du_plugin: version(HERE) };
  const say = (x, etape, qui, quoi) => console.log(JSON.stringify({ ...base, ...x, prochaine_etape: { etape, qui, quoi } }, null, 1));
  if (!base.node_ok) return say({}, 'node', 'personne', 'Installer Node.js 22.13 ou plus, version LTS, depuis https://nodejs.org');
  if (!base.version) return say({}, 'installer', 'claude', 'Lancer la commande installer');
  if (base.version !== base.version_du_plugin && !existsSync(join(APP, '.git'))) base.mise_a_jour = 'Une autre version est prête : lancer installer, puis lancer.';
  if (await oldOn()) return say({}, 'arreter_ancienne', 'personne', STOP_OLD);
  if (tooOld()) return existsSync(join(APP, '.git')) ? say({}, 'git_pull', 'personne', `Faire git pull dans ${APP}`) : say({}, 'installer', 'claude', 'Lancer la commande installer');
  const on = await running(false), demo = await running(true); Object.assign(base, { allumee: Boolean(on), adresse: on?.url || null, demo: demo?.url || null });
  const { account: a, engine, server } = await open();
  if (!on) return say({}, 'lancer', 'claude', 'Lancer la commande lancer');
  if (!a) return say({}, 'compte', 'personne', `Créer son compte sur ${on.url} (adresse mail et mot de passe)`);
  const s = await server.TOOLS.etat.f(a), c = engine.checklist(a), wait = Object.values(JSON.parse(a.templates)).some((t) => t.pending && t.pending.status !== 'REJECTED');
  const x = { entreprise: engine.profileOf(a).company || null, fait: c, whatsapp: a.whatsapp_name, agenda: a.calendar_name, agent_allume: Boolean(a.live), probleme: a.problem, formulaire: s.formUrl };
  if (!c.profile) return say(x, 'fiche', 'claude', `Poser les questions, puis remplir la fiche. Il manque : ${c.missing.join(', ')}`);
  if (!c.tested) return say(x, 'essai', 'claude', 'Lui faire jouer le prospect avec sa propre fiche : commande jouer');
  if (!c.ai) return say(x, 'ia', 'personne', 'Étape 2 de l\'écran : coller sa clé Claude (jamais dans la discussion)');
  if (!c.zernio) return say(x, 'zernio', 'personne', 'Étape 4 de l\'écran : Connecter Zernio, puis Authorize');
  if (!c.whatsapp) return say(x, 'whatsapp', 'personne', 'Étape 5 de l\'écran : choisir le WhatsApp Business et l\'agenda');
  if (!c.templates) return say(x, 'messages', 'personne', wait ? 'WhatsApp relit les messages (24 h au plus). Rien à faire, puis étape 6 : Voir où ça en est' : 'Étape 6 de l\'écran : Envoyer à WhatsApp');
  if (!a.live) return say(x, 'allumer', 'personne', 'Mettre le lien du formulaire en place, le remplir avec son propre téléphone, puis cliquer sur Allumer');
  say(x, 'fini', 'personne', 'Relire ensemble la première vraie discussion');
}
async function input(flag) { const f = opt(flag); if (f && f !== '-') return readFileSync(f, 'utf8'); let t = ''; process.stdin.setEncoding('utf8'); for await (const c of process.stdin) t += c; return t; }
const LOCAL = ['etat', 'chiffres', 'lire_fiche', 'modifier_fiche', 'ajouter_document', 'retirer_document', 'essayer', 'lister_personnes', 'lire_discussion', 'mettre_en_pause'];
/** Des lignes « champ : valeur ». Un champ écrit deux fois fait une ligne ou un élément de plus. Du JSON marche aussi. */
function parse(text, types) {
  if (/^\s*\{/.test(text)) { try { return JSON.parse(text); } catch { throw new Stop('Ce JSON est mal écrit.'); } }
  const o = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue; const m = line.match(/^\s*([A-Za-z_]+)\s*:\s*(.*?)\s*$/); if (!m || !(m[1] in types)) throw new Stop(`Ligne non comprise : « ${line.trim().slice(0, 80)} ». Champs : ${Object.keys(types).join(', ')}`);
    const [, k, v] = m, t = types[k];
    if (t === 'list') (o[k] ??= []).push(v); else if (t === 'days') o[k] = v.split(/[\s,]+/).filter(Boolean).map(Number); else if (t === 'number') o[k] = Number(v); else if (t === 'boolean') o[k] = /^(oui|true|1)$/i.test(v); else if (t === 'json') throw new Stop(`${k} se donne en JSON.`); else o[k] = k in o ? `${o[k]}\n${v}` : v;
  }
  return o;
}
async function outil(name) {
  if (!LOCAL.includes(name)) throw new Stop(`Outils : ${LOCAL.join(', ')}. Envoyer les messages à WhatsApp et allumer l'agent se font dans l'app, par la personne.`);
  const { account: a, server, engine } = await open(); if (!a) throw new Stop('Il faut d\'abord créer le compte dans l\'app.');
  const { EMPTY, cleanProfile, templateSpecs, missing } = await load(APP, 'profile.js'), card = name === 'modifier_fiche', props = server.TOOLS[name].s.properties;
  const types = card ? Object.fromEntries(Object.entries(EMPTY).map(([k, v]) => [k, ['days', 'followDays'].includes(k) ? 'days' : typeof v === 'object' ? 'json' : typeof v])) : Object.fromEntries(Object.entries(props).map(([k, v]) => [k, { array: 'list', integer: 'number' }[v.type] || v.type]));
  let args = opt('--donnees') ? parse(await input('--donnees'), types) : {}; if (card && !args.champs) args = { champs: args };
  if (card && has('--apercu')) { const p = cleanProfile(args.champs, engine.profileOf(a)); return console.log(JSON.stringify({ rien_enregistre: true, premier_message: templateSpecs(p).opening.text, manque: missing(p) }, null, 1)); }
  if (name === 'essayer') await voice(APP, a, engine);
  const lack = (server.TOOLS[name].s.required || []).filter((k) => !(k in args)); if (lack.length) throw new Stop(`Il manque : ${lack.join(', ')}. Donnez-les avec --donnees -, une ligne « champ : valeur » chacun`);
  console.log(JSON.stringify(await server.TOOLS[name].f(a, args), null, 1));
}

/* ---------- Jouer le prospect ---------- */
const DOES = { repondre: 'répond', fixer: 'pose le rendez-vous dans l\'agenda', refus: 'n\'insiste pas, plus de relance', ecarter: 'n\'insiste pas : ce n\'est pas la bonne cible', passer: 'vous passe la main', stop: 'bloque ce numéro pour toujours', sans_appel: 'continue par écrit, sans appel' };
async function jouer() {
  needNode(); const file = join(tmpdir(), `setter-essai-${createHash('sha256').update(APP).digest('hex').slice(0, 8)}.json`);
  let g = has('--nouveau') ? null : json(file), own = null;
  if (!g) { if (!has('--exemple') && version(APP)) { const o = await open(); if (o.account && o.engine.checklist(o.account).profile) own = o; } g = { mine: Boolean(own), espace: own?.account.id, history: [], offered: [], sentFiles: [], niche: opt('--metier') || '', end: null }; } else if (g.mine) { if (!opt('--espace')) rest.push('--espace', String(g.espace)); own = await open(); }
  let root = APP, a = own?.account, server = own?.server, engine = own?.engine;
  if (!own) { // l'entreprise inventée, dans un dossier temporaire
    root = HERE; const dir = mkdtempSync(join(tmpdir(), 'setter-jeu-')); process.chdir(dir); process.env.DATA_DIR = dir;
    const db = await load(root, 'db.js'), { cleanProfile } = await load(root, 'profile.js'), x = await import('./exemple.js'); engine = await load(root, 'engine.js'); server = await load(root, 'server.js');
    const id = Number(db.run("INSERT INTO accounts (created_at, slug, profile) VALUES (?, 'essai', ?)", Date.now(), JSON.stringify(cleanProfile(x.PROFILE))).lastInsertRowid);
    for (const f of x.FILES) db.run("INSERT INTO files (account_id, name, use_when, type, url, filename, size, created_at) VALUES (?, ?, ?, ?, 'https://exemple.test/a.jpg', 'a.jpg', 1, ?)", id, f.name, f.use_when, f.type, Date.now());
    for (const d of x.DOCS) db.run('INSERT INTO docs (account_id, name, text, created_at) VALUES (?, ?, ?, ?)', id, d.name, d.text, Date.now());
    a = { ...engine.account(id), role: 'owner' }; process.on('exit', () => { try { db.db.close(); process.chdir(tmpdir()); rmSync(dir, { recursive: true, force: true }); } catch { /* dossier temporaire */ } });
  }
  const p = engine.profileOf(a), specs = engine.specsOf(a), start = (specs[`opening@${g.niche}`] || specs.opening).text, save = () => writeFileSync(file, JSON.stringify(g), { mode: 0o600 });
  if (!opt('--message')) { save(); return console.log(`${g.mine ? `Avec votre fiche : ${p.company}.` : `Avec une entreprise inventée : ${p.company}, ${p.offer.replace(/^On /, 'on ')}`}\n\nAGENT : ${start}\n${g.history.map((m) => `${m.dir === 'in' ? 'PROSPECT' : 'AGENT'} : ${m.text}`).join('\n')}`.trim()); }
  if (g.end) throw new Stop(`Cette discussion est finie (l'agent ${DOES[g.end]}). Pour recommencer : jouer --nouveau`);
  const text = (await input('--message')).trim(); if (!text) throw new Stop('Le message est vide.');
  const who = await voice(root, a, engine); g.history.push({ dir: 'in', text });
  const r = await server.simulate(a, { history: g.history, offered: g.offered, sentFiles: g.sentFiles, niche: g.niche });
  g.history.push({ dir: 'out', text: r.message }); g.offered = r.offered; g.sentFiles = r.sentFiles; if (!['repondre', 'sans_appel'].includes(r.action)) g.end = r.action; save();
  console.log(`AGENT : ${r.message}\n\n[Ce que fait l'agent : ${DOES[r.action]}${r.file ? `, et joint « ${r.file} »` : ''}${r.reason ? `. Raison : ${r.reason}` : ''}. Il parle avec ${who}. Rien n'est parti.${g.end ? ' La discussion est finie.' : ''}]`);
}

const HELP = `Setter by Kyan, l'outil des skills
  etat                          où on en est et la prochaine étape
  installer [--refaire]         copie l'app dans ${APP}
  lancer [--demo]               allume l'app (ou la démo) et ouvre le navigateur
  arreter [--demo]
  jouer --nouveau [--exemple] [--metier id]   commence une discussion d'essai
  jouer --message -             le message du faux prospect, par l'entrée (ou un fichier à la place de -)
  outil <nom> [--donnees -]     ${LOCAL.join(', ')}
                                données : une ligne « champ : valeur » chacune, par l'entrée ou un fichier
  outil modifier_fiche --apercu --donnees -   montre le premier message sans rien enregistrer
Options : --espace <numéro>, --sans-navigateur. Dossier : variable SETTER_DIR.`;
const COMMANDS = { etat, installer, jouer, lancer: () => lancer(has('--demo')), arreter: () => arreter(has('--demo')), outil: () => outil(rest[0]), aide: () => console.log(HELP) };
try {
  if (!Object.hasOwn(COMMANDS, cmd)) throw new Stop(`Commande inconnue : ${cmd}\n${HELP}`);
  await COMMANDS[cmd]();
} catch (e) { const known = e instanceof Stop || e.status || ['Invalid', 'HttpError', 'ZernioError'].includes(e.constructor?.name) || /Claude Code/.test(e.message); console.error(known ? e.message : e); process.exitCode = 1; }

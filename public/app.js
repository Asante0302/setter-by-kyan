const $app = document.getElementById('app'), $toast = document.getElementById('toast');
/** Crée un élément. Le texte passe toujours par textContent : rien de ce qu'écrit un prospect n'est lu comme du code. */
function h(tag, props = {}, ...kids) {
  const [t, ...cls] = tag.split('.'), el = document.createElement(t || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k in el && k !== 'list' && !k.includes('-')) el[k] = v; else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(5).filter((x) => x != null && x !== false && x !== '').map((x) => (typeof x === 'string' ? x.replace(/ (?=[?!:;»])/g, '\u00a0').replace(/« /g, '«\u00a0').replace(/(\d) h\b/g, '$1\u00a0h') : x))); return el;
}
let timer;
function toast(text, bad) { clearTimeout(timer); $toast.textContent = text; $toast.className = bad ? 'show bad' : 'show'; timer = setTimeout(() => { $toast.className = ''; }, bad ? 7000 : 3000); }
/** Une demande au serveur, avec une limite de temps. L'IA et Zernio ont droit à plus. */
const SLOW = /simulate|zernio|templates|\/ai$|hook|alert-test|\/send$|outcome|spaces\/delete/;
const problem = (message, status) => Object.assign(new Error(message), { status });
async function api(path, data, raw) {
  let r, j;
  try { r = await fetch(path, { signal: AbortSignal.timeout(raw ? 180000 : SLOW.test(path) ? 90000 : 12000), ...(raw || (data ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) } : {})) }); j = await r.json().catch((e) => { if (e.name === 'TimeoutError') throw e; return {}; }); } catch (e) {
    throw problem(e.name === 'TimeoutError' ? 'Le serveur met trop de temps à répondre. Votre texte est toujours là : réessayez.' : 'Pas de connexion avec le serveur. Votre texte est toujours là : réessayez.', 0);
  }
  if (r.status === 401 && me && path !== '/api/login') { signIn(); throw problem('Votre session a expiré. Reconnectez-vous, votre texte est gardé.', 401); }
  if (!r.ok) throw problem(j.error || 'Ça n\'a pas marché chez nous. Votre texte est toujours là : réessayez.', r.status);
  return j;
}

/* ---------- Les brouillons : ce qui est tapé reste, même après un rechargement ---------- */
const spot = () => `setter:${me.userId}:${me.space}:`;
const remember = (id, v) => { try { if (v == null) sessionStorage.removeItem(spot() + id); else sessionStorage.setItem(spot() + id, JSON.stringify(v)); } catch { /* navigation privée : tant pis */ } };
const recall = (id) => { try { return JSON.parse(sessionStorage.getItem(spot() + id)); } catch { return null; } };
const forget = () => { for (const k of Object.keys(sessionStorage)) if (k.startsWith('setter:')) sessionStorage.removeItem(k); };
const dirty = () => { try { return Object.keys(sessionStorage).some((k) => k.startsWith(`${spot()}form:`)); } catch { return false; } };
/** Garde ce qui change dans un formulaire. changed() = les champs modifiés ; saved(avant) = le serveur a confirmé ce texte-là. */
function keep(f, id, skip = /^$/) {
  const key = `form:${id}`, names = [...new Set([...f.elements].filter((e) => e.name && !['password', 'file'].includes(e.type) && !skip.test(e.name)).map((e) => e.name))], of = (n) => [...f.elements].filter((e) => e.name === n);
  const read = (n) => { const els = of(n), e = els[0]; return e.type !== 'checkbox' ? e.value : els.length > 1 ? els.filter((x) => x.checked).map((x) => x.value).join(',') : e.checked; };
  const write = (n, v) => { const els = of(n), e = els[0]; if (e.type !== 'checkbox') e.value = v; else if (els.length > 1) for (const x of els) x.checked = String(v).split(',').includes(x.value); else e.checked = v; e.closest('details')?.setAttribute('open', ''); };
  const base = Object.fromEntries(names.map((n) => [n, read(n)])), old = recall(key) || {}, back = names.filter((n) => n in old && old[n].v !== base[n]), clash = back.filter((n) => old[n].b !== base[n]);
  for (const n of back) write(n, old[n].v);
  const all = () => Object.fromEntries(names.map((n) => [n, read(n)])), store = (from, was = {}) => { const o = {}; for (const n of names) if (read(n) !== from[n]) o[n] = { v: read(n), b: was[n]?.b ?? from[n] }; remember(key, Object.keys(o).length ? o : null); };
  const title = (n) => of(n)[0].closest('label')?.querySelector('div')?.firstChild?.textContent || n, short = (v) => (v === '' ? 'vide' : v === true ? 'coché' : v === false ? 'pas coché' : `« ${String(v).slice(0, 120)} »`);
  if (back.length) f.prepend(h('div.note', { role: 'status' }, h('p', {}, clash.length ? 'Cette fiche a changé ailleurs pendant que vous écriviez. Votre texte est dans les cases.' : 'Votre texte a été gardé. Il n\'est pas encore enregistré.'), clash.map((n) => h('p.soft', {}, `${title(n)}, enregistré ailleurs : ${short(base[n])}`)), h('button.quiet', { type: 'button', onclick: () => { remember(key, null); render(); } }, 'Reprendre la version enregistrée')));
  f.addEventListener('input', () => store(base, old));
  return Object.assign(f, { all, changed: () => names.filter((n) => read(n) !== base[n]), saved: (sent) => store(sent) });
}
/** Ce que la personne avait sous les yeux, pour que le serveur refuse d'écraser un changement fait ailleurs. */
const sig = (v) => (v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''));
const seenIn = (p, keys) => Object.fromEntries(keys.filter((k) => k in p).map((k) => [k, sig(p[k])]));
async function saveProfile(p, o) {
  try { return await api('/api/profile', { ...o, seen: seenIn(p, Object.keys(o)) }); } catch (e) { if (e.status === 409) { me = await api('/api/me'); render(); } throw e; }
}
/** Session expirée : on se reconnecte par-dessus l'écran, sans rien perdre. */
let asking = null;
function signIn() {
  if (asking) return; const who = me.userId, err = h('p.error', { role: 'alert', hidden: true });
  const f = h('form.stack', { onsubmit: async (e) => {
    e.preventDefault(); const d = new FormData(f), b = f.querySelector('button'); b.disabled = true; err.hidden = true;
    try { let s = await api('/api/login', { email: d.get('email'), password: d.get('password') }); const other = s.userId !== who; if (!other && s.space !== me.space) s = await api('/api/spaces/switch', { id: me.space }); me = s; asking.close(); if (other) { data = sel = null; render(); } toast(other ? 'Connecté.' : 'Reconnecté. Votre texte est toujours là.'); } catch (x) { err.textContent = x.message; err.hidden = false; } finally { b.disabled = false; }
  } }, h('p', {}, 'Votre session a expiré. Rien n\'est perdu.'), field('email', 'Adresse mail', { type: 'email', autocomplete: 'email', value: me.email }), field('password', 'Mot de passe', { type: 'password', autocomplete: 'current-password' }), err, h('button.primary', {}, 'Me reconnecter'));
  asking = dialog('Reconnectez-vous', f); asking.addEventListener('close', () => { asking = null; }); f.querySelector('[type=password]').focus();
}
/** Un bouton qui se bloque pendant son travail et dit ce qui s'est passé. */
function act(label, fn, cls = '') {
  const b = h(`button${cls ? '.' + cls : ''}`, { type: 'button', onclick: async () => { b.disabled = true; try { await fn(); } catch (e) { toast(e.message, true); } finally { b.disabled = false; } } }, ...[].concat(label));
  return b;
}
const ago = (t) => { const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : new Date(t).toLocaleDateString('fr', { day: 'numeric', month: 'short' }); };
const pretty = (p) => p.replace(/^\+33(\d)(\d\d)(\d\d)(\d\d)(\d\d)$/, '0$1 $2 $3 $4 $5');
const STATES = { new: 'à contacter', talking: 'en discussion', booked: 'rendez-vous pris', human: 'à vous', closed: 'terminé', stopped: 'a dit stop' };

const RESULT = { signed: 'a signé', noshow: 'absent', lost: 'pas de suite', came: 'venu' };
const stateOf = (l) => (l.state === 'talking' && !l.replied && !l.outcome ? 'pas de réponse' : l.state === 'closed' && !l.outcome ? 'pas intéressé' : l.outcome && l.state !== 'stopped' && l.state !== 'booked' ? RESULT[l.outcome] : STATES[l.state]);
let me = null, data = null, sel = null, openStep, sim;
const drafts = { get: (id) => recall(`message:${id}`) || '', set: (id, t) => remember(`message:${id}`, t || null) };

/* ---------- Entrée ---------- */
async function boot() {
  const s = await api('/api/start'), invite = location.hash.match(/^#invitation=([\w-]+)$/)?.[1];
  if (s.logged && invite) { try { await api('/api/invites/accept', { invite }); toast('Bienvenue dans cet espace.'); } catch (e) { toast(e.message, true); } history.replaceState(null, '', '#jour'); }
  if (s.logged) { me = await api('/api/me'); return render(); }
  const err = h('p.error', { role: 'alert', hidden: true });
  const form = (signup) => {
    const f = h('form', { onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true; const d = new FormData(f), b = f.querySelector('button'); b.disabled = true;
      try { me = await api(signup ? '/api/signup' : '/api/login', { email: d.get('email'), password: d.get('password'), ...(invite ? { invite } : {}) }); data = null; if (invite) location.hash = '#jour'; else if (!location.hash) location.hash = me.ready ? '#jour' : '#reglages'; render(); } catch (x) { err.textContent = x.message; err.hidden = false; } finally { b.disabled = false; }
    } }, h('h2', {}, signup ? 'Créer votre compte' : 'Se connecter'), invite && h('p', {}, 'On vous a invité dans un espace.'),
    h('label', {}, 'Adresse mail', h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true, value: s.demo ? 'demo@exemple.test' : '' })),
    h('label', {}, 'Mot de passe', h('input', { name: 'password', type: 'password', autocomplete: signup ? 'new-password' : 'current-password', required: true, minLength: 8, value: s.demo ? 'demo-demo' : '' }), signup && h('small', {}, '8 caractères au moins')),
    err, h('button.primary', {}, signup ? 'Créer mon compte' : 'Se connecter'),
    (s.signup || invite) && h('button.quiet', { type: 'button', onclick: () => f.replaceWith(form(!signup)) }, signup ? 'J\'ai déjà un compte' : 'Créer un compte'));
    return f;
  };
  $app.replaceChildren(h('div.gate', {}, h('div.side', {}, s.brand.logo ? h('img.logo', { src: `/brand/logo?${s.brand.logo}`, alt: s.brand.name }) : s.brand.name !== 'Setter by Kyan' && h('strong', {}, s.brand.name), h('h1', {}, 'Il répond sur WhatsApp et cale vos rendez-vous.'),
    h('div.chat', { 'aria-hidden': 'true' }, h('p.a', {}, 'Vous regardez par curiosité, ou vous avez un vrai projet de cuisine ?'), h('p.b', {}, 'Un vrai projet, elle est trop sombre'), h('p.a', {}, 'Le plus simple, c\'est de venir voir sur place. Mardi à 11 h, ça vous va ?'), h('p.b', {}, 'Oui parfait'), h('p.c', {}, 'Rendez-vous dans l\'agenda, mardi à 11 h'))), form(s.signup || Boolean(invite))));
}

/* ---------- Cadre ---------- */
const route = () => { const r = location.hash.slice(1).split('?')[0]; return ['jour', 'discussions', 'chiffres'].includes(r) ? r : (r === 'reglages' || !me?.ready) && me?.role === 'owner' ? 'reglages' : 'jour'; };
const owner = () => me.role === 'owner', writes = () => me.role !== 'reader';
function enter(s, msg) { me = s; data = null; sel = null; sim = openStep = nicheEdit = followDraft = undefined; seen = ''; if (msg) toast(msg); render(); scrollTo(0, 0); }
function nav() {
  const r = route(), n = (data?.calls.length || 0) + (data?.past.length || 0);
  const link = (id, t, badge) => h('a', { href: `#${id}`, 'aria-current': r === id ? 'page' : null }, t, badge ? h('b', { 'aria-label': `${badge} à traiter` }, String(badge)) : null);
  return h('nav', { 'aria-label': 'Menu' }, h('div.name', {}, me.brand.logo && h('img.logo', { src: `/brand/logo?${me.brand.logo}`, alt: '' }), me.brand.name),
    me.spaces.length > 1 && h('select.space', { 'aria-label': 'Espace', onchange: async (e) => { try { enter(await api('/api/spaces/switch', { id: Number(e.target.value) })); } catch (x) { toast(x.message, true); } } }, me.spaces.map((x) => h('option', { value: String(x.id), selected: x.id === me.space }, x.name))),
    link('jour', 'Aujourd\'hui', n), link('discussions', 'Discussions'), link('chiffres', 'Chiffres'), owner() && link('reglages', 'Réglages'),
    power('div.power'));
}
const power = (tag) => h(tag, {}, h('span', {}, me.live ? 'L\'agent répond.' : me.ready ? 'L\'agent est en pause : rien ne part.' : owner() ? 'L\'agent est éteint. Finissez les réglages.' : 'L\'agent est éteint.'),
  owner() ? act(me.live ? 'Mettre en pause' : 'Allumer', async () => { me = await api('/api/live', { on: !me.live }); toast(me.live ? 'L\'agent est allumé.' : 'En pause : plus rien ne part.'); render(); }, me.live ? 'on' : '') : h('button.quiet', { type: 'button', onclick: accountDialog }, 'Mon compte'));
function accountDialog() {
  const f = h('form.stack', { onsubmit: async (e) => { e.preventDefault(); const x = new FormData(f); try { await api('/api/password', { old: x.get('old'), password: x.get('password') }); d.close(); toast('Mot de passe changé.'); } catch (er) { toast(er.message, true); } } },
    field('old', 'Mot de passe actuel', { type: 'password', autocomplete: 'current-password' }), field('password', 'Nouveau mot de passe', { type: 'password', autocomplete: 'new-password', hint: '8 caractères au moins' }), h('button', {}, 'Changer le mot de passe'));
  const d = dialog(me.email, f, act('Se déconnecter', async () => { d.close(); await logout(); }));
}
async function logout() { await api('/api/logout', {}); forget(); openStep = sim = undefined; me = data = null; location.hash = ''; boot(); }
async function render() {
  if (!me) return boot();
  if (openStep === undefined) openStep = recall('étape'); else remember('étape', openStep);
  if (!data) data = await api('/api/leads');
  const r = route(), main = h('main', { id: 'main' });
  $app.replaceChildren(h('div.shell', {}, nav(), h('div', {}, me.problem && h('div.banner', { role: 'alert' }, me.problem), me.demo && r !== 'discussions' && h('div.banner.demo', {}, 'Démo : faux prospects, faux WhatsApp, IA de théâtre. Rien ne part pour de vrai.'), main)));
  document.title = `${data.calls.length ? `(${data.calls.length}) ` : ''}${me.brand.name}`;
  if (r === 'discussions') talks(main); else if (r === 'chiffres') numbers(main); else if (r === 'reglages') settings(main); else today(main);
}

/* ---------- Aujourd'hui ---------- */
const openLead = (id) => { sel = id; if (route() === 'discussions') render(); else location.hash = '#discussions'; };
function today(main) {
  main.className = 'view';
  main.append(...[power('div.switch'), h('div.row', {}, h('h1', {}, data.calls.length ? `${data.calls.length} ${data.calls.length > 1 ? 'personnes' : 'personne'} à rappeler` : 'Personne à rappeler pour le moment')),
    data.warm && h('p.note', {}, `Chauffe du numéro, jour ${data.warm.day} sur 7 : ${data.warm.cap} nouvelles personnes par jour. ${data.warm.waiting} en attente, elles seront contactées demain.`),
    data.past.length ? h('section.past', {}, h('h2', {}, 'Ces rendez-vous ont eu lieu ?'), data.past.map((b) => h('div.done', {}, h('div', {}, h('strong', {}, b.name), h('span.soft', {}, ` ${b.label}`)), writes() && h('div.row', {}, outcomes(b))))) : null,
    h('div.today', {}, h('section', {}, data.calls.length ? data.calls.map((c) => h('article.call', {}, h('header', {}, h('h2', {}, c.name), h('a.tel', { href: `tel:${c.phone}` }, pretty(c.phone))), h('p', {}, c.callReason),
      h('div.row', {}, writes() && act('C\'est fait', async () => { await api(`/api/leads/${c.id}/called`, {}); toast(`${c.name} est sorti de la liste.`); await refresh(true); }, 'primary'), act('Lire la discussion', () => openLead(c.id)), h('span.soft', {}, ago(c.callSince))))) : h('div.empty', {}, me.live ? 'L\'agent s\'occupe des discussions. Les personnes à rappeler arrivent ici, avec la raison.' : 'Allumez l\'agent pour qu\'il réponde à vos demandes.')),
    h('section', {}, h('h2', {}, 'Prochains rendez-vous'), data.upcoming.length ? h('ul.agenda', {}, data.upcoming.map((b) => h('li', {}, h('strong', {}, b.label), h('button.quiet', { type: 'button', onclick: () => openLead(b.id) }, b.name), b.link && h('a', { href: b.link, target: '_blank', rel: 'noopener' }, 'Ouvrir')))) : h('p.soft', {}, 'Aucun pour le moment.')))].filter(Boolean));
}

const outcomes = (b, after) => [['came', 'Venu'], ['signed', 'A signé'], ['noshow', 'Absent']].map(([k, t]) => act(t, async () => {
  const r = await api(`/api/leads/${b.id}/outcome`, { result: k }); after?.();
  toast(k !== 'noshow' ? 'C\'est noté.' : r.sent ? `${b.name} vient de recevoir un message pour reprendre un rendez-vous.` : 'Noté. Aucun message n\'est parti : l\'agent est en pause, ou le modèle n\'est pas encore accepté.'); await refresh(true);
}));

/* ---------- Chiffres ---------- */
let period = 30;
async function numbers(main) {
  main.className = 'view';
  const box = h('div.stack', {}, h('p.soft', {}, 'Lecture...'));
  main.append(h('div.row.between', {}, h('h1', {}, 'Chiffres'), h('label.inline', {}, 'Période', h('select', { onchange: (e) => { period = Number(e.target.value); load(); } }, [[7, '7 jours'], [30, '30 jours'], [90, '3 mois'], [365, '1 an']].map(([v, t]) => h('option', { value: String(v), selected: v === period }, t))))), box);
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)} %` : '');
  const cols = [['received', 'Demandes'], ['contacted', 'Contactées', 'received'], ['replied', 'Ont répondu', 'contacted'], ['booked', 'Rendez-vous', 'replied'], ['noshow', 'Absents', 'booked'], ['signed', 'Ont signé', 'booked']];
  const table = (title, first, rows) => h('section.stack', {}, h('h2', {}, title), h('div.scroll', { tabIndex: 0, role: 'region', 'aria-label': title }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, first), cols.map(([, t]) => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.label), cols.map(([k, name, of]) => h('td', { 'data-name': name }, h('strong', {}, String(r[k])), of && r[of] ? h('span', {}, pct(r[k], r[of])) : null))))))));
  const load = async () => {
    const s = await api(`/api/stats?days=${period}`), t = s.total;
    if (!t.received) return box.replaceChildren(h('div.empty', {}, 'Aucune demande sur cette période.'));
    box.replaceChildren(h('p.lead', {}, `Sur ${t.received} ${t.received > 1 ? 'demandes' : 'demande'}, ${t.replied} ${t.replied > 1 ? 'personnes ont répondu' : 'personne a répondu'} et ${t.booked} ${t.booked > 1 ? 'ont pris' : 'a pris'} rendez-vous.`),
      table('Au total', '', [{ ...t, label: 'Toutes les demandes' }]), table('Par campagne ou origine', 'Campagne', s.campaigns), s.niches.length ? table('Par métier', 'Fiche', s.niches) : '',
      h('p.soft', {}, 'Chaque pourcentage se compare à l\'étape d\'avant : réponses sur personnes contactées, rendez-vous sur réponses, absents et signés sur rendez-vous.'));
  };
  load().catch((e) => box.replaceChildren(h('p.error', {}, e.message)));
}

/* ---------- Discussions ---------- */
async function talks(main) {
  const cur = data.leads.find((l) => l.id === sel);
  main.append(h(`div.talks${cur ? '.open' : ''}`, {}, h('section.people', { 'aria-label': 'Personnes' }, h('header', {}, h('h1', {}, 'Discussions'), writes() && act('Ajouter', addDialog)), h('div', { id: 'people' }, people())), h('section.thread', { id: 'thread', 'aria-label': 'Discussion' }, cur ? '' : h('p.soft', { className: 'inside' }, data.leads.length ? 'Choisissez une personne.' : 'Les demandes de votre formulaire arrivent ici.'))));
  if (cur) await thread(cur.id);
}
const people = () => data.leads.map((l) => h('button.person', { type: 'button', 'aria-current': l.id === sel ? 'true' : null, onclick: () => openLead(l.id) }, h('div.top', {}, h('span', {}, l.name), h(`span.tag.${l.state}`, {}, stateOf(l))), h('div.say', {}, l.last ? `${l.last.dir === 'out' ? 'Nous : ' : ''}${l.last.text}` : l.callReason || 'Premier message dans quelques minutes')));
const WHY = { repondre: '', fixer: 'Rendez-vous calé', refus: 'Refus', ecarter: 'Pas la bonne cible', passer: 'Passe la main', stop: 'Stop', sans_appel: 'Ne veut pas d\'appel', opening: 'Premier message', followup1: 'Relance 1', followup2: 'Relance 2', followup3: 'Relance 3', followup4: 'Relance 4', followup5: 'Relance 5', reminder: 'Rappel', rappel: 'Rappel', noshow: 'Rendez-vous manqué', fichier: 'Fichier envoyé' };
const bubbles = (l) => l.messages.filter((m) => m.status !== 'cancelled').flatMap((m) => [h(`div.msg.${m.dir}${m.status === 'failed' ? '.failed' : ''}`, {}, m.text), (WHY[m.action] || m.author === 'human' || m.status !== 'sent') && m.dir === 'out' ? h('div.why', {}, m.status === 'failed' ? `Pas parti : ${m.error}` : m.status === 'sending' ? 'En route' : m.author === 'human' ? 'Écrit par un humain' : [WHY[m.action], m.reason].filter(Boolean).join(' : ')) : null]);
async function thread(id) {
  const box = document.getElementById('thread'); let l;
  try { l = await api(`/api/leads/${id}`); } catch (e) { return toast(e.message, true); }
  if (sel !== id || !box) return;
  const go = (path, msg) => async () => { await api(`/api/leads/${id}/${path}`, {}); if (msg) toast(msg); await refresh(true); };
  let once = crypto.randomUUID?.() || String(Math.random()); // la même clé tant que le texte ne change pas : un deuxième clic après une réponse perdue n'envoie rien de plus
  const ta = h('textarea', { rows: 1, 'aria-label': 'Votre message', placeholder: 'Écrire à la place de l\'agent', value: drafts.get(id), oninput: (e) => { drafts.set(id, e.target.value); once = crypto.randomUUID?.() || String(Math.random()); } });
  const why = !writes() ? 'Votre accès permet de lire, pas d\'écrire.' : l.state === 'stopped' ? 'Cette personne a dit stop. Plus aucun message ne peut partir.' : !l.canWrite ? 'WhatsApp interdit d\'écrire librement plus de 24 h après son dernier message.' : null;
  box.replaceChildren(h('header', {}, h('div', {}, h('button.back.quiet', { type: 'button', onclick: () => { sel = null; render(); } }, 'Retour'), h('h2', {}, l.name), h('div', {}, h('a', { href: `tel:${l.phone}` }, pretty(l.phone)), l.booking && ` Rendez-vous ${l.booking.label}`), (l.campaign || l.niche) && h('div.soft', {}, [l.niche, l.campaign].filter(Boolean).join(', '))),
    h('div.row', {}, !writes() ? null : l.state === 'human' ? act('Rendre à l\'agent', go('release', 'L\'agent reprend la discussion.')) : ['talking', 'booked', 'new', 'closed'].includes(l.state) ? act('Je m\'en occupe', go('take', 'L\'agent se tait ici.')) : null, act('Plus', () => leadDialog(l)))),
    h('div.log', { id: 'log' }, bubbles(l)),
    h('div.write', {}, why ? h('p.soft', {}, why) : [ta, act('Envoyer', async () => { const text = ta.value.trim(); if (!text) return; await api(`/api/leads/${id}/send`, { text, once }); if (ta.value.trim() === text) { drafts.set(id, ''); ta.value = ''; } await refresh(true); }, 'primary')]));
  const log = document.getElementById('log'); log.scrollTop = log.scrollHeight;
}
function dialog(title, ...kids) { const d = h('dialog', { onclose: () => d.remove() }, h('div.stack', {}, h('h2', {}, title), kids, h('button.quiet', { type: 'button', onclick: () => d.close() }, 'Fermer'))); document.body.append(d); d.showModal(); return d; }
function leadDialog(l) {
  const d = dialog(l.name, l.note && h('p', {}, `Sa demande : ${l.note}`), l.email && h('p', {}, l.email), h('p.soft', {}, `Accord donné le ${new Date(l.consentAt).toLocaleString('fr')} (${l.source}) : « ${l.consentText} »`),
    writes() && l.state !== 'stopped' && h('label.tick', {}, h('input', { type: 'checkbox', checked: l.quiet, onchange: async (e) => { try { await api(`/api/leads/${l.id}/quiet`, { on: e.target.checked }); toast(e.target.checked ? 'Plus de relance ni de rappel automatique.' : 'Relances et rappels remis.'); } catch (x) { toast(x.message, true); } } }), h('span', {}, 'Pas de relance ni de rappel automatique')),
    owner() && me.profile.niches.length ? h('label', {}, 'Fiche métier', h('select', { onchange: async (e) => { try { await api(`/api/leads/${l.id}/niche`, { niche: e.target.value }); toast('Enregistré.'); refresh(true); } catch (x) { toast(x.message, true); } } }, h('option', { value: '' }, 'Fiche générale'), me.profile.niches.map((n) => h('option', { value: n.id, selected: n.name === l.niche }, n.name)))) : null,
    writes() && l.state !== 'stopped' && h('div.row', {}, h('span', {}, 'Résultat'), act('A signé', async () => { await api(`/api/leads/${l.id}/outcome`, { result: 'signed' }); d.close(); toast('C\'est noté.'); await refresh(true); }), act('Pas de suite', async () => { await api(`/api/leads/${l.id}/outcome`, { result: 'lost' }); d.close(); toast('C\'est noté.'); await refresh(true); })),
    writes() && h('div.row', {}, l.state !== 'stopped' && act('Ne plus jamais lui écrire', async () => { if (!confirm(`Bloquer ${l.name} pour toujours ?`)) return; await api(`/api/leads/${l.id}/stop`, {}); d.close(); await refresh(true); }, 'danger'),
      owner() && act('Effacer ses données', async () => { if (!confirm(`Effacer la fiche et la discussion de ${l.name} ? C'est définitif.`)) return; await api(`/api/leads/${l.id}/delete`, {}); sel = null; d.close(); toast('Données effacées.'); await refresh(true); }, 'danger')));
}
function addDialog() {
  const f = h('form.stack', { onsubmit: async (e) => { e.preventDefault(); const x = new FormData(f); try { const r = await api('/api/leads/add', { name: x.get('name'), phone: x.get('phone'), email: x.get('email'), note: x.get('note'), campaign: x.get('campaign'), consent: x.get('consent') === 'on', consentText: x.get('how') }); remember('form:personne', null); d.close(); toast(r.status === 'known' ? 'Cette personne est déjà dans la liste.' : 'Ajouté. Le premier message part dans 1 à 3 minutes.'); await refresh(true); } catch (er) { toast(er.message, true); } } },
    field('name', 'Prénom et nom'), field('phone', 'Numéro WhatsApp'), field('email', 'Adresse mail', { opt: true }), field('note', 'Sa demande', { opt: true }), field('campaign', 'Campagne', { opt: true }), field('how', 'Comment a-t-elle donné son accord ?', { hint: 'Exemple : a coché la case du formulaire du salon, le 3 mars.' }),
    h('label.tick', {}, h('input', { type: 'checkbox', name: 'consent' }), h('span', {}, 'Cette personne a accepté qu\'on lui écrive sur WhatsApp.')), h('button.primary', {}, 'Ajouter'));
  const d = dialog('Ajouter une personne', keep(f, 'personne'));
}

/* ---------- Réglages ---------- */
function field(name, label, { hint, opt, area, value = '', ...rest } = {}) { return h('label', {}, h('div', {}, label, opt && h('span', {}, ' (facultatif)')), hint && h('small', {}, hint), h(area ? 'textarea' : 'input', { name, value, ...(area ? { rows: area } : {}), ...rest })); }
function settings(main) {
  main.className = 'view'; const c = me.checks;
  const err = new URLSearchParams(location.hash.split('?')[1]).get('erreur'); if (err) { history.replaceState(null, '', '#reglages'); setTimeout(() => toast(err, true)); }
  const list = [
    ['profile', 'Remplir la fiche de l\'entreprise', c.profile, me.profile.company, stepProfile], ['ai', 'Brancher l\'IA', c.ai, 'branchée', stepAi], ['tested', 'Parler à l\'agent', c.tested, 'essayé', stepTest],
    ['zernio', 'Connecter Zernio', c.zernio, 'connecté', stepZernio], ['whatsapp', 'Choisir le WhatsApp et l\'agenda', c.whatsapp, me.whatsapp?.name, stepAccounts], ['templates', 'Faire accepter les messages par WhatsApp', c.templates, 'acceptés', stepTemplates], ['source', 'Recevoir les demandes', null, '', stepSource]];
  const p = me.profile, on = (x) => (x ? 'activé' : '');
  const more = [['niches', 'Une fiche par métier', p.niches.length ? `${p.niches.length} ${p.niches.length > 1 ? 'fiches' : 'fiche'}` : '', moreNiches], ['follow', 'Relances et chauffe du numéro', `${p.followups.length} ${p.followups.length > 1 ? 'relances' : 'relance'}`, moreFollow], ['files', 'Fichiers et documents', me.files.length + me.docs.length ? String(me.files.length + me.docs.length) : '', moreFiles],
    ['alerts', 'Être prévenu', on(p.notifyEmail || p.notifyUrl), moreAlerts], ['inbound', 'Répondre à ceux qui écrivent en premier', on(p.inbound !== 'off'), moreInbound], ['forms', 'Lire les formulaires de pub Meta et Google', on(p.forms), moreForms], ['crm', 'Relier un CRM', me.hook.error ? 'en panne' : on(me.hook.url), moreCrm], ['claude', 'Piloter depuis Claude', on(me.hasMcp), moreClaude], ['team', 'Équipe et espaces clients', '', moreTeam], me.admin && ['brand', 'Mettre l\'app à ma marque', '', moreBrand]].filter(Boolean);
  const item = (id, title, note, body, num, ok) => h(`li.step${ok ? '.done' : ''}`, {}, h('button', { type: 'button', 'aria-expanded': String(cur === id), onclick: () => { openStep = cur === id ? '' : id; render(); } }, num && h('span.num', { 'aria-label': ok ? 'fait' : `étape ${num}` }, ok ? '✓' : num), title, h('em', {}, note || '')), cur === id && h('div.inside.stack', {}, body()));
  const next = list.find((s) => s[2] === false)?.[0], cur = openStep ?? next ?? null;
  main.append(h('h1', {}, me.ready ? 'Réglages' : 'Mise en route'), h('p.soft', {}, me.ready ? 'Tout est prêt.' : 'Suivez les étapes dans l\'ordre. L\'agent n\'écrit à personne avant que vous l\'allumiez.'),
    h('ol.steps', {}, list.map(([id, title, ok, note, body], i) => item(id, title, ok ? note : '', body, String(i + 1), ok))),
    h('h2.more', {}, 'Pour aller plus loin'), h('p.soft', {}, 'Rien n\'est obligatoire ici.'), h('ul.steps.extra', {}, more.map(([id, title, note, body]) => item(id, title, note, body))),
    h('div.row', {}, h('button.quiet', { type: 'button', onclick: accountDialog }, 'Mon compte'), act('Se déconnecter', logout, 'quiet'), h('span.soft', {}, me.email)));
}
const update = (s, msg, step) => { me = s; if (step !== undefined) openStep = step; if (msg) toast(msg); render(); scrollTo(0, 0); };
function stepZernio() {
  if (me.checks.zernio) return [h('p', {}, 'Zernio est connecté. C\'est lui qui relie WhatsApp et l\'agenda.'), h('div.row', {}, act('Déconnecter', async () => { if (confirm('Déconnecter Zernio ? L\'agent s\'arrête.')) update(await api('/api/zernio/disconnect', {}), 'Zernio est déconnecté.', 'zernio'); }, 'danger'))];
  const k = h('input', { type: 'password', autocomplete: 'off', placeholder: 'sk_...', 'aria-label': 'Clé Zernio' });
  const byKey = [h('p.soft', {}, 'Créez-la dans Zernio, page API keys, puis collez-la ici.'), k, h('div.row', {}, act('Utiliser cette clé', async () => update(await api('/api/zernio/key', { key: k.value }), 'Zernio est connecté.', null), me.oauth ? '' : 'primary'), h('a', { href: 'https://zernio.com/dashboard/api-keys', target: '_blank', rel: 'noopener' }, 'Ouvrir la page des clés'))];
  return [h('p', {}, 'Zernio relie votre WhatsApp Business et votre agenda. Les deux premiers comptes sont gratuits.'),
    me.oauth ? h('div.row', {}, act('Connecter Zernio', async () => { location.href = (await api('/api/zernio/connect', {})).url; }, 'primary')) : null,
    me.oauth ? h('p.soft', {}, 'Créez votre compte si besoin, laissez les accès proposés, puis cliquez sur Authorize.') : null,
    me.oauth ? h('details', {}, h('summary', {}, 'Je préfère coller une clé'), h('div.stack', {}, byKey)) : byKey];
}
function stepAccounts() {
  if (!me.checks.zernio) return h('p', {}, 'Connectez d\'abord Zernio.');
  const box = h('div.stack', {}, h('p.soft', {}, 'Lecture de vos comptes...'));
  const load = async () => {
    const r = await api('/api/zernio/accounts');
    const pick = (name, label, list, cur, none) => h('label', {}, label, h('select', { name, onchange: async (e) => { try { update(await api('/api/zernio/choose', { [name]: e.target.value }), 'Enregistré.', 'whatsapp'); } catch (x) { toast(x.message, true); render(); } } }, h('option', { value: '' }, none), list.map((a) => h('option', { value: a.id, selected: a.id === cur, disabled: !a.ok }, a.name + (a.ok ? '' : ' (à reconnecter dans Zernio)')))));
    const conn = h('a', { href: 'https://zernio.com/dashboard/connections', target: '_blank', rel: 'noopener' }, 'Ouvrir les connexions Zernio');
    box.replaceChildren(...[r.whatsapp.length ? pick('whatsapp', 'Le WhatsApp de l\'agent', r.whatsapp, me.whatsapp?.id, 'Choisir') : h('div.stack', {}, h('p', {}, 'Aucun WhatsApp dans Zernio pour l\'instant. Pour garder votre numéro :'), h('ol', {}, ['Installez l\'application WhatsApp Business sur votre téléphone (pas le WhatsApp normal).', 'Dans Zernio, cliquez sur New connection, puis WhatsApp.', 'Choisissez Use my own number, puis Connect existing WhatsApp Business app account.', 'Scannez le code avec votre téléphone.'].map((t) => h('li', {}, t)))),
      pick('calendar', 'L\'agenda des rendez-vous', r.calendars, me.calendar?.id, 'Sans agenda'), h('p.soft', {}, me.calendar ? 'L\'agent lit vos moments pris et y pose les rendez-vous.' : 'Sans agenda, l\'agent suit vos horaires et garde les rendez-vous ici. Il ne voit pas vos autres occupations.'), h('div.row', {}, conn, act('Relire', load), me.whatsapp && act('Continuer', () => { openStep = null; render(); }, 'primary'))].filter(Boolean));
  };
  load().catch((e) => box.replaceChildren(h('p.error', {}, e.message), act('Réessayer', load)));
  return box;
}
function stepProfile() {
  const p = me.profile, v = (k) => ({ value: p[k] });
  const f = h('form.stack', { onsubmit: async (e) => {
    e.preventDefault(); const sent = f.all(), o = Object.fromEntries(f.changed().map((k) => [k, k === 'days' ? sent.days.split(',').filter(Boolean) : sent[k]])), b = f.querySelector('button.primary'); if (b.disabled) return; b.disabled = true; b.textContent = 'Enregistrement...';
    try { const s = await saveProfile(p, o); f.saved(sent); update(s, 'Fiche enregistrée.', s.checks.profile ? null : 'profile'); if (s.checks.missing.length) toast(`Il manque ${s.checks.missing.join(', ')}.`, true); } catch (x) { toast(x.message, true); b.disabled = false; b.textContent = 'Enregistrer la fiche'; }
  } },
  h('div.two', {}, field('company', 'Nom de l\'entreprise', v('company')), field('sender', 'Prénom qui signe', { ...v('sender'), hint: 'Le premier message dit : « Bonjour, je suis ... »' }), field('role', 'Son rôle', { ...v('role'), opt: true }), field('host', 'Qui fait le rendez-vous', { ...v('host'), opt: true, hint: 'Vide = la même personne' })),
  h('label', {}, 'Le ton', h('select', { name: 'tone' }, h('option', { value: 'vous', selected: p.tone !== 'tu' }, 'Vouvoyer'), h('option', { value: 'tu', selected: p.tone === 'tu' }, 'Tutoyer'))),
  h('label.tick', {}, h('input', { type: 'checkbox', name: 'sayAi', checked: p.sayAi }), h('span', {}, 'Dire dès le premier message que c\'est un assistant IA. Sans cette case, seul le formulaire le dit, et l\'agent le dit si on lui demande.')),
  field('offer', 'Ce que vous faites', { ...v('offer'), area: 2, hint: 'Exemple : on dessine, on fabrique et on pose des cuisines, avec la même équipe du début à la fin.' }),
  field('need', 'Ce que la personne cherche', { ...v('need'), hint: 'Pour finir la phrase « vous avez un vrai ... ? ». Exemple : projet de cuisine' }),
  field('question', 'La question à lui poser', { ...v('question'), hint: 'Une seule. Exemple : Qu\'est-ce qui vous gêne le plus dans votre cuisine aujourd\'hui ?' }),
  field('meeting', 'Le rendez-vous', { ...v('meeting'), hint: 'Exemple : une visite de 30 minutes chez la personne' }),
  field('facts', 'Ce que l\'agent a le droit de dire', { ...v('facts'), area: 6, opt: true, hint: 'Vos réponses aux questions fréquentes, une par ligne. Ce qui n\'est pas ici, il ne l\'invente pas.' }),
  field('notForUs', 'Qui n\'est pas pour vous', { ...v('notForUs'), opt: true, hint: 'Exemple : habite à plus de 40 km' }),
  field('other', 'Autre chose à lui proposer dans ce cas', { ...v('other'), opt: true, hint: 'Exemple : un guide gratuit, ou une offre plus petite. Sans prix.' }),
  h('details', {}, h('summary', {}, 'Premier message et façon d\'écrire'), h('div.stack', {}, field('origin', 'D\'où vient la demande', { ...v('origin'), hint: 'Pour finir « vous avez laissé vos coordonnées ... ». Exemple : après avoir vu notre publicité' }), field('hand', 'Ce qu\'il dit quand il vous passe la main', { ...v('hand'), opt: true, hint: 'Vide = « Je préviens l\'équipe, on vous répond directement. »' }), field('opening', 'Votre premier message à vous', { ...v('opening'), area: 3, opt: true, hint: `Vide = « ${me.templates[0].text} »` }), field('style', 'Votre façon d\'écrire', { ...v('style'), area: 3, opt: true, hint: 'Collez 2 ou 3 messages que vous avez vraiment écrits. L\'agent imite le ton.' }), field('avoid', 'Ce qu\'il ne doit jamais dire', { ...v('avoid'), area: 2, opt: true }), field('audience', 'À qui il parle', { ...v('audience'), opt: true }), field('words', 'Les mots du métier', { ...v('words'), opt: true }))),
  h('details', {}, h('summary', {}, 'Horaires et limites'), h('div.stack', {}, h('div.days', { role: 'group', 'aria-label': 'Jours de rendez-vous' }, [[1, 'lun'], [2, 'mar'], [3, 'mer'], [4, 'jeu'], [5, 'ven'], [6, 'sam'], [0, 'dim']].map(([n, t]) => h('label', {}, h('input', { type: 'checkbox', name: 'days', value: String(n), checked: p.days.includes(n) }), t))),
    h('div.two', {}, field('start', 'Début', { type: 'time', ...v('start') }), field('end', 'Fin', { type: 'time', ...v('end') }), field('breakStart', 'Début de la pause', { type: 'time', opt: true, ...v('breakStart') }), field('breakEnd', 'Fin de la pause', { type: 'time', opt: true, ...v('breakEnd') }), field('duration', 'Durée en minutes', { type: 'number', min: 10, max: 240, value: String(p.duration) }), field('notice', 'Délai avant un rendez-vous, en heures', { type: 'number', min: 0, max: 72, value: String(p.notice) }), field('tz', 'Fuseau horaire', v('tz')), field('prefix', 'Indicatif du pays', { inputMode: 'numeric', ...v('prefix') }), field('dailyCap', 'Messages par jour au plus', { type: 'number', min: 1, max: 2000, value: String(p.dailyCap) })),
    h('label.tick', {}, h('input', { type: 'checkbox', name: 'meet', checked: p.meet }), h('span', {}, 'Ajouter un lien de visio Google Meet au rendez-vous')))),
  h('div.row', {}, h('button.primary', {}, 'Enregistrer la fiche')));
  return keep(f, 'fiche');
}
function stepAi() {
  if (me.demo) return h('p', {}, 'La démo utilise une IA de théâtre. Pas besoin de clé.');
  const k = h('input', { type: 'password', autocomplete: 'off', placeholder: 'sk-ant-...', 'aria-label': 'Clé Claude' });
  return [h('p', {}, me.ownAiKey ? 'Votre clé Claude est en place. Collez-en une autre pour la remplacer.' : me.serverAiKey ? 'L\'IA est déjà fournie par ce serveur.' : 'L\'agent écrit avec Claude. Créez une clé, puis collez-la ici. Vous payez votre consommation directement à Anthropic.'), k,
    h('div.row', {}, act('Vérifier et enregistrer', async () => { if (!k.value.trim()) throw new Error('Collez d\'abord la clé.'); update(await api('/api/ai', { key: k.value }), 'La clé marche.', null); }, 'primary'), h('a', { href: 'https://platform.claude.com/settings/keys', target: '_blank', rel: 'noopener' }, 'Créer une clé'), me.ownAiKey && act('Retirer la clé', async () => update(await api('/api/ai', { key: '' }), 'Clé retirée.', 'ai'), 'danger')),
    h('label', {}, 'Le modèle', h('small', {}, 'Sonnet est le bon réglage pour commencer. Haiku coûte moins, Opus réfléchit mieux.'), h('select', { onchange: async (e) => { try { update(await api('/api/ai', { model: e.target.value }), 'Modèle changé. Refaites un essai.', 'ai'); } catch (x) { toast(x.message, true); render(); } } }, [['', `Celui du serveur (${me.serverModel})`], ['claude-haiku-5-5', 'Claude Haiku 5.5'], ['claude-sonnet-5-6', 'Claude Sonnet 5.6'], ['claude-opus-5-6', 'Claude Opus 5.6']].map(([k, t]) => h('option', { value: k, selected: k === me.model }, t))))];
}
function stepTest() {
  const c = me.checks; if (!c.profile || !c.ai) return h('p', {}, 'Remplissez la fiche et branchez l\'IA avant.');
  sim ??= recall('essai') || { history: [], offered: [], sentFiles: [], niche: '', inbound: false };
  const start = () => (me.templates.find((x) => x.key === `opening@${sim.niche}`) || me.templates[0]).text;
  const log = h('div.log', { 'aria-live': 'polite' }), ta = h('textarea', { rows: 1, 'aria-label': 'Message du faux client', placeholder: 'Répondez comme un client' });
  const draw = (wait) => { if (!wait) remember('essai', sim); log.replaceChildren(...(sim.inbound ? [] : [h('div.msg.out', {}, start())]), ...sim.history.flatMap((m) => [h(`div.msg.${m.dir}`, {}, m.text), m.why ? h('div.why', {}, m.why) : null].filter(Boolean)), ...(wait ? [h('div.why', {}, 'L\'agent écrit...')] : [])); log.scrollTop = log.scrollHeight; };
  const say = act('Envoyer', async () => {
    const text = ta.value.trim(); if (!text) return; ta.value = ''; sim.history.push({ dir: 'in', text }); draw(true);
    try { const r = await api('/api/simulate', { history: sim.history, offered: sim.offered, sentFiles: sim.sentFiles, niche: sim.niche, inbound: sim.inbound }); sim.offered = r.offered; sim.sentFiles = r.sentFiles; sim.history.push({ dir: 'out', text: r.message, why: [r.file && `Joint le fichier « ${r.file} »`, [WHY[r.action], r.reason].filter(Boolean).join(' : ')].filter(Boolean).join('. ') }); me.checks.tested = true; } catch (e) { sim.history.pop(); ta.value = text; throw e; } finally { draw(); ta.focus(); }
  }, 'primary');
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); say.click(); } });
  draw();
  return [h('p', {}, 'Jouez le client. Rien ne part et rien n\'est réservé. Essayez aussi « c\'est combien ? », « c\'est un robot ? » et « stop ».'),
    me.profile.niches.length || me.profile.inbound !== 'off' ? h('label', {}, 'Situation', h('select', { onchange: (e) => { sim = { history: [], offered: [], sentFiles: [], niche: e.target.value === '!' ? '' : e.target.value, inbound: e.target.value === '!' }; remember('essai', sim); render(); } }, h('option', { value: '' }, 'Formulaire, fiche générale'), me.profile.niches.map((n) => h('option', { value: n.id, selected: sim.niche === n.id }, `Formulaire, ${n.name}`)), h('option', { value: '!', selected: sim.inbound }, 'Il écrit en premier'))) : null, h('div.sim', {}, log, h('div.write', {}, ta, say)), h('div.row', {}, act('Recommencer', () => { sim = null; remember('essai', null); render(); }), act('Continuer', async () => update(await api('/api/me'), null, null)))];
}
const STATUS = { APPROVED: ['accepté', 'ok'], PENDING: ['en relecture chez WhatsApp', ''], REJECTED: ['refusé', 'no'], PAUSED: ['mis en pause par WhatsApp', 'no'], DISABLED: ['désactivé par WhatsApp', 'no'] };
function stepTemplates() {
  const t = me.templates, todo = t.some((x) => !x.status), names = { opening: 'Premier message', reminder: 'Rappel avant le rendez-vous', noshow: 'Rendez-vous manqué' };
  let days = 0; me.profile.followups.forEach((f, i) => { days += f.after; names[`followup${i + 1}`] = `Relance, ${days === 1 ? 'le lendemain' : `${days} jours après`}`; });
  return [h('p', {}, `WhatsApp relit ces ${t.length} messages avant leur premier envoi, en 24 h au plus. Ils viennent de votre fiche.`), t.map((x) => { const [s, k] = STATUS[x.status] || ['pas encore envoyé', '']; return h('div.stack', {}, h('div.row', {}, h('strong', {}, names[x.key.split('@')[0]] + (x.niche ? ` (${x.niche})` : '')), h(`span.state${k ? '.' + k : ''}`, {}, s + (x.reason ? ` : ${x.reason}` : '') + (x.oldActive ? ' (l\'ancien texte reste en service)' : ''))), h('div.quote', {}, h('span', {}, x.text.replace('{{1}}', 'demain à 11 h')), x.media && h('span.soft', {}, `Avec le fichier « ${x.media} »`), x.footer && h('span.soft', {}, x.footer))); }),
    h('div.row', {}, todo && act('Envoyer à WhatsApp', async () => update(await api('/api/templates', {}), 'Envoyé. WhatsApp va les relire.', 'templates'), 'primary'), !todo && act('Voir où ça en est', async () => update(await api('/api/templates/refresh', {}), null, 'templates')))];
}
function stepSource() {
  const out = h('div', {}), copy = (t) => act('Copier', async () => { await navigator.clipboard.writeText(t); toast('Copié.'); });
  const usable = me.checks.profile;
  return [h('h2', {}, 'Votre formulaire'), usable ? h('div.row', {}, h('a', { href: me.formUrl, target: '_blank', rel: 'noopener' }, me.formUrl), copy(me.formUrl)) : h('p', {}, 'Il s\'ouvre dès que la fiche est remplie.'), h('p.soft', {}, 'Mettez ce lien dans vos pubs, votre bio ou votre site. La case d\'accord est déjà dedans. Pour suivre une campagne, ajoutez son nom à la fin du lien :'), usable && h('code', {}, `${me.formUrl}?campagne=cuisine-nantes`),
    h('h2', {}, 'Un autre outil'), h('p', {}, 'Make, Zapier, n8n ou votre site peuvent envoyer une demande. L\'accord de la personne est obligatoire.'),
    h('pre', {}, `POST ${me.leadsUrl}\nAuthorization: Bearer VOTRE_CLE\nContent-Type: application/json\n\n{\n  "name": "Claire Martin",\n  "phone": "06 12 34 56 78",\n  "email": "claire@exemple.fr",\n  "note": "Refaire ma cuisine",\n  "campaign": "cuisine-nantes",\n  "consent": true,\n  "consent_text": "J'accepte d'être recontactée sur WhatsApp..."\n}`),
    h('div.row', {}, act(me.hasToken ? 'Remplacer la clé' : 'Créer une clé', async () => { if (me.hasToken && !confirm('L\'ancienne clé ne marchera plus. Continuer ?')) return; const { token } = await api('/api/token', {}); me.hasToken = true; out.replaceChildren(h('p', {}, 'Copiez-la maintenant, elle ne sera plus montrée :'), h('div.row', {}, h('code', {}, token), copy(token))); })), out];
}

/* ---------- Pour aller plus loin ---------- */
const copyBtn = (t) => act('Copier', async () => { await navigator.clipboard.writeText(t); toast('Copié.'); });
/** Un formulaire qui enregistre un morceau de la fiche. */
function partForm(step, read, msg, ...kids) {
  const p = me.profile, f = h('form.stack', { onsubmit: async (e) => { e.preventDefault(); const b = f.querySelector('button.primary'), sent = f.all(); if (b.disabled) return; b.disabled = true; try { const s = await saveProfile(p, read(new FormData(f), f)); f.saved(sent); if (step === 'follow') { followDraft = null; remember('form:relances', null); } update(s, msg, step); } catch (x) { toast(x.message, true); b.disabled = false; } } }, ...kids);
  return keep(f, step, /^(after|text|file)\d$/); // les relances ont leur propre brouillon
}
const choose = (name, label, list, cur, hint) => h('label', {}, label, hint && h('small', {}, hint), h('select', { name }, list.map(([v, t]) => h('option', { value: String(v ?? ''), selected: String(v ?? '') === String(cur ?? '') }, t))));
const resend = () => me.templates.some((x) => !x.status) && h('div.empty.stack', {}, h('p', {}, 'Des messages ont changé. WhatsApp doit relire les nouveaux avant leur premier envoi.'), h('div.row', {}, act('Voir et envoyer à WhatsApp', () => { openStep = 'templates'; render(); })));

let nicheEdit;
function moreNiches() {
  const p = me.profile, all = p.niches, save = async (niches, msg, then) => { const s = await saveProfile(p, { niches }); then?.(); nicheEdit = null; remember('métier', null); update(s, msg, 'niches'); };
  if (nicheEdit === undefined) nicheEdit = recall('métier'); else remember('métier', nicheEdit);
  if (nicheEdit !== null) {
    const n = all[nicheEdit] || {}, v = (k) => ({ value: n[k] || '' });
    const f = h('form.stack', { onsubmit: async (e) => { e.preventDefault(); const sent = f.all(), o = { id: n.id, ...sent }, b = f.querySelector('button.primary'); if (b.disabled) return; b.disabled = true; try { await save(all[nicheEdit] ? all.map((x, i) => (i === nicheEdit ? o : x)) : [...all, o], 'Fiche métier enregistrée.', () => f.saved(sent)); } catch (x) { toast(x.message, true); b.disabled = false; } } },
      field('name', 'Nom de la fiche', { ...v('name'), hint: 'Exemple : Salle de bain' }), field('match', 'Quand l\'utiliser', { ...v('match'), hint: 'Des mots du nom de la campagne ou du formulaire, séparés par des virgules. Un numéro de campagne ou d\'ensemble de pubs marche aussi.' }),
      h('p.soft', {}, 'Un champ vide garde le texte de la fiche générale.'),
      field('need', 'Ce que la personne cherche', { ...v('need'), hint: 'Exemple : projet de salle de bain' }), field('question', 'La question à lui poser', v('question')), field('offer', 'Ce que vous faites', { ...v('offer'), area: 2 }), field('facts', 'Ce que l\'agent a le droit de dire en plus', { ...v('facts'), area: 4 }), field('words', 'Les mots du métier', v('words')), field('avoid', 'Ce qu\'il ne doit jamais dire', { ...v('avoid'), area: 2 }), field('proof', 'Un résultat vrai', { ...v('proof'), hint: 'Seulement un chiffre que vous pouvez prouver.' }), field('notForUs', 'Qui n\'est pas pour vous', v('notForUs')), field('other', 'Autre chose à lui proposer dans ce cas', v('other')), field('opening', 'Son premier message', { ...v('opening'), area: 3 }),
      h('div.row', {}, h('button.primary', {}, 'Enregistrer'), h('button.quiet', { type: 'button', onclick: () => { remember(`form:metier-${n.id || 'nouveau'}`, null); nicheEdit = null; render(); } }, 'Annuler')));
    return keep(f, `metier-${n.id || 'nouveau'}`);
  }
  return [h('p', {}, 'Vous vendez à plusieurs métiers ou lancez plusieurs pubs ? Chaque fiche a sa question, ses mots et son premier message. L\'agent prend la bonne selon la campagne.'),
    all.map((n, i) => h('div.line', {}, h('div', {}, h('strong', {}, n.name), h('div.soft', {}, n.match || 'Seulement si la campagne contient ce nom')), h('div.row', {}, act('Modifier', () => { nicheEdit = i; render(); }), act('Retirer', async () => { if (confirm(`Retirer la fiche ${n.name} ?`)) await save(all.filter((x) => x !== n), 'Fiche retirée.'); }, 'danger')))),
    h('div.row', {}, act('Ajouter une fiche', () => { nicheEdit = all.length; render(); }, 'primary')), resend()];
}

let followDraft;
function moreFollow() {
  const p = me.profile, w = me.warm; followDraft ??= recall('form:relances') || p.followups.map((f) => ({ ...f }));
  const note = (f) => { const d = new FormData(f); followDraft = followDraft.map((x, i) => ({ after: Number(d.get(`after${i}`)), text: d.get(`text${i}`), file: d.get(`file${i}`) || null })); remember('form:relances', followDraft); };
  const media = me.files.filter((x) => x.type !== 'audio');
  const f = partForm('follow', (d, el) => { note(el); const o = { followups: followDraft, followDays: d.getAll('followDays'), followStart: d.get('followStart'), followEnd: d.get('followEnd'), idea: d.get('idea'), proof: d.get('proof'), warmup: d.has('warmup'), newCap: d.get('newCap') }; return o; }, 'Relances enregistrées.',
    h('p', {}, 'Une relance part seulement si la personne ne répond plus. Un rendez-vous, un refus ou un stop arrête tout. Ceux qui ont écrit en premier ne sont pas relancés : ils passent dans « à rappeler ».'),
    followDraft.map((x, i) => h('fieldset', {}, h('legend', {}, `Relance ${i + 1}`), field(`after${i}`, 'Jours sans nouvelle', { type: 'number', min: 1, max: 60, value: String(x.after) }), field(`text${i}`, 'Texte', { area: 2, value: x.text, opt: true, hint: me.templates.find((t) => t.key === `followup${i + 1}`)?.text && !x.text ? `Vide = « ${me.templates.find((t) => t.key === `followup${i + 1}`).text} »` : '' }), media.length ? choose(`file${i}`, 'Fichier joint', [['', 'Aucun'], ...media.map((m) => [m.id, m.name])], x.file) : null,
      h('div.row', {}, h('button.quiet.danger', { type: 'button', onclick: () => { note(f); followDraft.splice(i, 1); remember('form:relances', followDraft); render(); } }, 'Retirer cette relance')))),
    h('div.row', {}, followDraft.length < 5 && h('button', { type: 'button', onclick: () => { note(f); followDraft.push({ after: 3, text: '', file: null }); remember('form:relances', followDraft); render(); } }, 'Ajouter une relance'), !media.length && h('span.soft', {}, 'Pour joindre une vidéo ou un PDF, ajoutez-le d\'abord dans « Fichiers et documents ».')),
    h('details', {}, h('summary', {}, 'Aider les textes automatiques'), h('div.stack', {}, field('idea', 'Une idée utile', { value: p.idea, opt: true }), field('proof', 'Un résultat vrai', { value: p.proof, opt: true, hint: 'Seulement un chiffre que vous pouvez prouver.' }))),
    h('h2', {}, 'Les jours et les heures'), h('div.days', { role: 'group', 'aria-label': 'Jours des relances' }, [[1, 'lun'], [2, 'mar'], [3, 'mer'], [4, 'jeu'], [5, 'ven'], [6, 'sam'], [0, 'dim']].map(([n, t]) => h('label', {}, h('input', { type: 'checkbox', name: 'followDays', value: String(n), checked: p.followDays.includes(n) }), t))),
    h('div.two', {}, field('followStart', 'Pas avant (heure)', { type: 'number', min: 8, max: 19, value: String(p.followStart) }), field('followEnd', 'Pas après (heure)', { type: 'number', min: 9, max: 20, value: String(p.followEnd) })),
    h('h2', {}, 'La chauffe du numéro'), h('p.soft', {}, w.day ? `Jour ${w.day} sur 7 : ${w.today} sur ${w.cap} nouvelles personnes contactées aujourd'hui, ${w.waiting} en attente.` : `${w.today} nouvelles personnes contactées aujourd'hui.`),
    h('label.tick', {}, h('input', { type: 'checkbox', name: 'warmup', checked: p.warmup }), h('span', {}, 'Commencer doucement : 10 nouvelles personnes par jour pendant 3 jours, puis 20, puis 40. Un numéro qui écrit trop vite se fait bloquer.')),
    field('newCap', 'Nouvelles personnes par jour, ensuite', { type: 'number', min: 1, max: 1000, value: String(p.newCap) }), h('div.row', {}, h('button.primary', {}, 'Enregistrer')));
  f.addEventListener('input', () => note(f));
  return [recall('form:relances') && h('div.note', { role: 'status' }, h('p', {}, 'Vos changements ne sont pas encore enregistrés.'), h('button.quiet', { type: 'button', onclick: () => { followDraft = null; remember('form:relances', null); remember('form:follow', null); render(); } }, 'Reprendre la version enregistrée')), f, resend()];
}
const KIND = { image: 'image', video: 'vidéo', audio: 'vocal', file: 'document' };
function moreFiles() {
  const pick = h('input', { type: 'file', name: 'file', accept: '.pdf,.jpg,.jpeg,.png,.mp4,.mp3,.m4a,.aac,.ogg' });
  const f = h('form.stack', { onsubmit: async (e) => {
    e.preventDefault(); const d = new FormData(f), x = pick.files[0], b = f.querySelector('button.primary'); if (!x) return toast('Choisissez un fichier.', true); b.disabled = true; b.textContent = 'Envoi du fichier...';
    try { const j = await api(`/api/files?${new URLSearchParams({ name: d.get('name'), when: d.get('when'), filename: x.name })}`, null, { method: 'POST', headers: { 'content-type': x.type || 'application/octet-stream' }, body: x }); remember('form:fichier', null); update(j, 'Fichier ajouté.', 'files'); } catch (er) { toast(er.status === 0 ? 'L\'envoi a échoué. Le fichier est peut-être trop lourd (16 Mo au plus).' : er.message, true); b.disabled = false; b.textContent = 'Ajouter le fichier'; }
  } }, field('name', 'Nom', { hint: 'Exemple : Le cas de Mme Petit' }), field('when', 'Quand l\'envoyer', { hint: 'Exemple : elle hésite ou demande des exemples' }), h('label', {}, 'Fichier', h('small', {}, 'PDF, image, vidéo MP4 ou vocal. 16 Mo au plus, 5 Mo pour une image.'), pick), h('div.row', {}, h('button.primary', {}, 'Ajouter le fichier')));
  keep(f, 'fichier');
  const name = h('input', { name: 'docName', 'aria-label': 'Nom du document', placeholder: 'Nom, par exemple : questions fréquentes' }), text = h('textarea', { name: 'docText', rows: 5, 'aria-label': 'Texte du document', placeholder: 'Collez le texte ici' });
  const load = h('input', { type: 'file', accept: '.txt,.md', 'aria-label': 'Choisir un fichier texte', onchange: async () => { const x = load.files[0]; if (!x) return; text.value = await x.text(); if (!name.value) name.value = x.name.replace(/\.\w+$/, ''); doc.dispatchEvent(new Event('input')); } });
  const doc = keep(h('form.stack', { onsubmit: async (e) => { e.preventDefault(); const b = doc.querySelector('button.primary'); if (b.disabled) return; b.disabled = true; try { const s = await api('/api/docs', { name: name.value, text: text.value }); remember('form:document', null); update(s, 'Document ajouté.', 'files'); } catch (er) { toast(er.message, true); b.disabled = false; } } }, name, text, load, h('div.row', {}, h('button.primary', {}, 'Ajouter le document'))), 'document');
  const line = (x, sub, path) => h('div.line', {}, h('div', {}, h('strong', {}, x.name), h('div.soft', {}, sub)), act('Retirer', async () => { if (confirm(`Retirer « ${x.name} » ?`)) update(await api(path, { id: x.id }), 'Retiré.', 'files'); }, 'danger'));
  return [h('h2', {}, 'Ce que l\'agent peut envoyer'), h('p', {}, 'Un cas client, une vidéo, un vocal enregistré. Le fichier arrive dans WhatsApp, pas en lien.'), me.files.map((x) => line(x, `${KIND[x.type]}, quand : ${x.when}`, '/api/files/remove')), f,
    h('h2', {}, 'Ce que l\'agent peut lire'), h('p', {}, 'Votre offre ou vos questions fréquentes, en texte. Il s\'en sert pour répondre, sans jamais donner de prix.'), me.docs.map((x) => line(x, `${x.size.toLocaleString('fr')} signes`, '/api/docs/remove')), doc];
}
function moreAlerts() {
  const p = me.profile, N = globalThis.Notification, boxes = h('div.stack', {}, h('p.soft', {}, me.checks.zernio ? 'Lecture de vos boîtes mail...' : 'Connectez Zernio pour recevoir les alertes par mail.'));
  if (me.checks.zernio) api('/api/zernio/accounts').then((r) => boxes.replaceChildren(r.mailboxes.length ? h('label', {}, 'La boîte qui envoie l\'alerte', h('select', { onchange: async (e) => { try { update(await api('/api/zernio/choose', { mailbox: e.target.value }), 'Enregistré.', 'alerts'); } catch (x) { toast(x.message, true); } } }, h('option', { value: '' }, 'Aucune'), r.mailboxes.map((m) => h('option', { value: m.id, selected: m.id === me.mailbox?.id }, m.name)))) : h('p', {}, 'Aucune boîte mail dans Zernio. Connectez Gmail ou Outlook là-bas, puis revenez ici.'), h('p.soft', {}, 'Zernio demande un moyen de paiement pour envoyer depuis Gmail.')), (e) => boxes.replaceChildren(h('p.error', {}, e.message)));
  return [h('p', {}, 'Vous êtes prévenu quand quelqu\'un veut signer, demande un humain, se plaint, ne répond pas, ou prend rendez-vous.'),
    N && h('div.row', {}, N.permission === 'granted' ? h('div.stack', {}, h('span.state.ok', {}, 'Alertes activées sur cet appareil, tant que l\'app est ouverte.'), h('label.tick', {}, h('input', { type: 'checkbox', checked: localStorage.getItem('alerte-messages') === 'oui', onchange: (e) => localStorage.setItem('alerte-messages', e.target.checked ? 'oui' : 'non') }), h('span', {}, 'Aussi à chaque nouveau message reçu'))) : act('Alertes sur cet appareil', async () => { const r = await N.requestPermission(); toast(r === 'granted' ? 'Alertes activées.' : 'Votre navigateur les bloque.', r !== 'granted'); render(); })), boxes,
    partForm('alerts', (d) => ({ notifyEmail: d.get('notifyEmail'), notifyUrl: d.get('notifyUrl') }), 'Alertes enregistrées.', field('notifyEmail', 'Prévenir cette adresse mail', { type: 'email', value: p.notifyEmail, opt: true }), field('notifyUrl', 'Webhook Discord ou Slack', { value: p.notifyUrl, opt: true }), h('div.row', {}, h('button.primary', {}, 'Enregistrer'), me.mailbox && p.notifyEmail && act('Envoyer un essai', async () => { await api('/api/alert-test', {}); toast('Envoyé. Regardez vos mails.'); })))];
}
function moreInbound() {
  const p = me.profile;
  return [partForm('inbound', (d) => ({ inbound: d.get('inbound'), inboundText: d.get('inboundText') }), 'Enregistré.',
    h('p', {}, 'L\'agent peut aussi répondre à ceux qui cliquent sur le bouton WhatsApp de votre site ou d\'une pub. Ces personnes n\'ont pas vu votre formulaire : son premier message dit donc qu\'il est un assistant IA.'),
    choose('inbound', 'À qui il répond', [['off', 'Seulement à vos demandes de formulaire'], ['site', 'Aussi à ceux qui viennent du bouton ou d\'une pub WhatsApp'], ['all', 'À toute nouvelle discussion']], p.inbound, '« Toute nouvelle discussion » vise un numéro réservé à l\'agent : sur votre numéro à vous, il répondrait aussi à un ami ou un fournisseur.'),
    field('inboundText', 'Le texte déjà écrit dans le bouton', { value: p.inboundText, hint: 'C\'est à ce texte que l\'agent reconnaît la personne.' }), h('div.row', {}, h('button.primary', {}, 'Enregistrer'))),
    p.inbound === 'off' ? null : me.waLink ? h('div.stack', {}, h('p', {}, 'Le lien à mettre sur votre bouton :'), h('div.row', {}, h('code', {}, me.waLink), copyBtn(me.waLink))) : h('p.soft', {}, 'Le lien du bouton s\'affiche dès que le numéro WhatsApp est choisi à l\'étape 5.')];
}
function moreForms() {
  const p = me.profile;
  return [partForm('forms', (d) => ({ forms: d.has('forms'), formsConsent: d.get('formsConsent') }), 'Enregistré.', h('p', {}, 'Vos formulaires Meta et Google arrivent tout seuls. Il faut connecter votre page Facebook ou votre compte Google Ads dans Zernio.'),
    h('p', {}, 'Avant de lancer la pub, ajoutez dans le formulaire une case à cocher avec cette phrase :'), h('div.quote', {}, me.consent), h('div.row', {}, copyBtn(me.consent)),
    field('formsConsent', 'La phrase d\'accord écrite dans votre formulaire de pub', { value: p.formsConsent, area: 2, hint: 'Mot pour mot. Elle est gardée comme preuve dans chaque fiche.' }),
    h('label.tick', {}, h('input', { type: 'checkbox', name: 'forms', checked: p.forms }), h('span', {}, 'Lire mes formulaires. Je confirme que cette phrase y est, et que la personne doit l\'accepter.')), h('div.row', {}, h('button.primary', {}, 'Enregistrer'))),
    h('p.soft', {}, 'Tous les formulaires reliés à votre Zernio sont lus, à partir de maintenant. Le nom du formulaire choisit la fiche métier.')];
}
function moreCrm() {
  const url = h('input', { type: 'url', value: me.hook.url, placeholder: 'https://', 'aria-label': 'Adresse du webhook' }), out = h('div.stack', {});
  return [h('p', {}, 'L\'app prévient votre CRM à chaque étape : demande, première réponse, rendez-vous, à rappeler, stop, résultat. Collez une adresse de webhook (Make, Zapier, n8n ou votre CRM).'), url, me.hook.error && h('p.error', {}, `Dernier envoi raté : ${me.hook.error}. L'app réessaie.`),
    h('div.row', {}, act('Essayer et enregistrer', async () => { const r = await api('/api/hook', { url: url.value }); me = r.state; toast(url.value ? 'Le CRM a bien répondu.' : 'CRM retiré.'); if (r.secret) out.replaceChildren(h('p', {}, 'Le secret, pour vérifier que l\'envoi vient bien d\'ici (signature HMAC SHA-256 dans x-setter-signature) :'), h('div.row', {}, h('code', {}, r.secret), copyBtn(r.secret))); else out.replaceChildren(); }, 'primary')), out,
    h('h2', {}, 'Dans l\'autre sens'), h('p', {}, 'Votre CRM peut dire ce qui s\'est passé au rendez-vous. « noshow » : l\'agent propose d\'en reprendre un. « signed » ou « lost » : il n\'écrit plus.'),
    h('pre', {}, `POST ${me.statusUrl}\nAuthorization: Bearer VOTRE_CLE\nContent-Type: application/json\n\n{ "phone": "06 12 34 56 78", "status": "noshow" }`), h('p.soft', {}, 'C\'est la même clé que pour envoyer une demande (étape 7). Statuts : came, noshow, signed, lost.')];
}
function moreClaude() {
  const out = h('div.stack', {});
  return [h('p', {}, 'Demandez à Claude Code « améliore la question de ma fiche » ou « pourquoi les gens ne répondent pas ? ». Il lit les discussions, règle la fiche et fait des essais.'), h('p.soft', {}, 'Il ne peut ni écrire à un prospect, ni allumer l\'agent. Avec cette clé, Claude lit les noms et les messages de vos prospects.'),
    h('div.row', {}, act(me.hasMcp ? 'Remplacer la clé' : 'Créer la clé', async () => {
      if (me.hasMcp && !confirm('L\'ancienne clé ne marchera plus. Continuer ?')) return; const { token } = await api('/api/mcp-token', {}); me.hasMcp = true;
      const cmd = `claude mcp add --transport http setter ${me.mcpUrl} --header "Authorization: Bearer ${token}"`; out.replaceChildren(h('p', {}, 'Lancez cette commande dans votre terminal. Elle contient la clé, qui ne sera plus montrée :'), h('pre', {}, cmd), h('div.row', {}, copyBtn(cmd)));
    }, 'primary'), me.hasMcp && act('Couper l\'accès', async () => update(await api('/api/mcp-token/remove', {}), 'Accès coupé.', 'claude'), 'danger')), out];
}
function moreTeam() {
  const list = h('div', {}), out = h('div.stack', {}), cur = me.spaces.find((x) => x.id === me.space);
  const draw = (m) => list.replaceChildren(...m.map((x) => h('div.line', {}, h('div', {}, h('strong', {}, x.email), h('div.soft', {}, x.role === 'owner' ? 'Responsable : règle tout' : x.role === 'member' ? 'Membre : lit et répond' : 'Lecteur : lit seulement')), x.id !== me.userId && act('Retirer', async () => { if (confirm(`Retirer l'accès de ${x.email} ?`)) draw((await api('/api/team/remove', { id: x.id })).members); }, 'danger'))));
  api('/api/team').then((r) => draw(r.members), (e) => toast(e.message, true));
  const inv = (role, t) => act(t, async () => { const { url } = await api('/api/invites', { role }); out.replaceChildren(h('p', {}, 'Envoyez ce lien à la personne. Il marche une fois, pendant 7 jours :'), h('div.row', {}, h('code', {}, url), copyBtn(url))); });
  return [h('h2', {}, `Qui a accès à ${cur.name}`), list, h('div.row', {}, inv('reader', 'Inviter un lecteur'), inv('member', 'Inviter un membre'), inv('owner', 'Inviter un responsable')), out,
    h('h2', {}, 'Un espace par client'), h('p', {}, 'Chaque espace a son WhatsApp, son agenda, sa fiche et ses discussions. Votre client ne voit que le sien. Vous passez de l\'un à l\'autre dans le menu.'), h('div.row', {}, act('Créer un espace', async () => { const s = await api('/api/spaces', {}); location.hash = '#reglages'; enter(s, 'Nouvel espace créé. Remplissez sa fiche.'); }, 'primary'),
      me.spaces.length > 1 && act('Effacer cet espace', async () => { const name = prompt(`Tout sera effacé : la fiche, les personnes et les discussions. C'est définitif. Pour confirmer, écrivez : ${cur.name}`); if (name === null) return; enter(await api('/api/spaces/delete', { name }), 'Espace effacé.'); }, 'danger'))];
}
function moreBrand() {
  const b = me.brand, name = h('input', { value: b.name, maxLength: 40 }), color = h('input', { type: 'color', value: b.color || '#0e4a5c' }), logo = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const done = (s, msg) => { me = s; document.querySelector('link[href^="/brand.css"]').href = `/brand.css?${Date.now()}`; update(s, msg, 'brand'); };
  return [h('p', {}, 'Vos clients voient votre nom, votre logo et votre couleur, dès l\'écran de connexion.'), h('label', {}, 'Nom de l\'app', name), h('label', {}, 'Couleur', color), h('label', {}, 'Logo', h('small', {}, 'PNG, JPEG ou WebP, 200 Ko au plus. Il s\'affiche sur votre couleur.'), logo),
    h('div.row', {}, act('Enregistrer', async () => { const x = logo.files[0]; let data; if (x) { if (x.size > 200_000) throw new Error('Ce logo est trop lourd (200 Ko au plus).'); data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(x); }); } done(await api('/api/brand', { name: name.value, color: color.value, ...(data ? { logo: data } : {}) }), 'Votre marque est en place.'); }, 'primary'),
      (b.logo || b.color || b.name !== 'Setter by Kyan') && act('Revenir au départ', async () => done(await api('/api/brand', { name: '', color: '', logo: null }), 'Marque retirée.'), 'danger'))];
}

/* ---------- Mise à jour ---------- */
let seen = '';
/** Redessine en gardant l'endroit et le bouton où l'on était. */
async function steady() {
  const all = () => [...$app.querySelectorAll('a,button,input,select,textarea')], on = document.activeElement, i = all().indexOf(on), name = (e) => e?.name || e?.textContent, y = scrollY; await render(); scrollTo(0, y);
  if (i >= 0) (name(all()[i]) === name(on) ? all()[i] : all().find((e) => name(e) === name(on)))?.focus({ preventScroll: true });
}
async function refresh(force) {
  if (!me || asking) return;
  const d = await api('/api/leads'), sig = JSON.stringify(d); if (!force && sig === seen) return;
  if (d.space !== me.space) { me = await api('/api/me'); data = d; sel = null; return render(); } // l'espace a changé dans un autre onglet
  if (data && globalThis.Notification?.permission === 'granted' && document.hidden) for (const c of d.calls) if (!data.calls.some((o) => o.id === c.id && o.callSince === c.callSince)) new Notification(c.name, { body: c.callReason, tag: `appel-${c.id}` });
  if (data && globalThis.Notification?.permission === 'granted' && document.hidden && localStorage.getItem('alerte-messages') === 'oui') for (const l of d.leads) {
    const old = data.leads.find((o) => o.id === l.id); if (l.last?.dir === 'in' && JSON.stringify(old?.last) !== JSON.stringify(l.last)) new Notification(l.name, { body: l.last.text, tag: `message-${l.id}` });
  }
  seen = sig; data = d; me.live = d.live; me.problem = d.problem;
  const r = route();
  document.querySelector('nav')?.replaceWith(nav()); document.title = `${d.calls.length ? `(${d.calls.length}) ` : ''}${me.brand.name}`;
  // Claude, ou un autre onglet, a changé les réglages : on les relit, sauf si un texte est en cours.
  if (d.rev && d.rev !== me.rev) { const typing = document.activeElement?.matches('input,textarea,select') && document.activeElement.closest('form'); if (r !== 'reglages') me = await api('/api/me'); else if (!dirty() && !typing) { me = await api('/api/me'); await steady(); toast('Réglages mis à jour.'); } else seen = ''; }
  if (r === 'jour') return steady();
  if (r === 'discussions') {
    document.getElementById('people')?.replaceChildren(...people());
    if (!sel) return; if (force) return thread(sel);
    const log = document.getElementById('log'), l = await api(`/api/leads/${sel}`).catch(() => null); if (!log || !l) return;
    if (document.activeElement?.closest('.write') && drafts.get(sel)) { log.replaceChildren(...bubbles(l).filter(Boolean)); log.scrollTop = log.scrollHeight; } else thread(sel);
  }
}
setInterval(() => { if (!document.hidden || (globalThis.Notification?.permission === 'granted' && me)) refresh().catch(() => {}); }, 4000);
addEventListener('hashchange', () => { if (/^#invitation=/.test(location.hash)) return boot(); if (me) render(); });
boot().catch((e) => toast(e.message, true));

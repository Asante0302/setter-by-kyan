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
async function api(path, data) {
  let r;
  try { r = await fetch(path, data ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) } : {}); } catch { throw new Error('Pas de connexion avec le serveur.'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && me) { me = null; boot(); }
  if (!r.ok) throw new Error(j.error || 'Une erreur est arrivée.');
  return j;
}
/** Un bouton qui se bloque pendant son travail et dit ce qui s'est passé. */
function act(label, fn, cls = '') {
  const b = h(`button${cls ? '.' + cls : ''}`, { type: 'button', onclick: async () => { b.disabled = true; try { await fn(); } catch (e) { toast(e.message, true); } finally { b.disabled = false; } } }, ...[].concat(label));
  return b;
}
const ago = (t) => { const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : new Date(t).toLocaleDateString('fr', { day: 'numeric', month: 'short' }); };
const pretty = (p) => p.replace(/^\+33(\d)(\d\d)(\d\d)(\d\d)(\d\d)$/, '0$1 $2 $3 $4 $5');
const STATES = { new: 'à contacter', talking: 'en discussion', booked: 'rendez-vous pris', human: 'à vous', closed: 'pas intéressé', stopped: 'a dit stop' };

let me = null, data = null, sel = null, openStep = null, sim = null;
const drafts = new Map();

/* ---------- Entrée ---------- */
async function boot() {
  const s = await api('/api/start');
  if (s.logged) { me = await api('/api/me'); return render(); }
  const err = h('p.error', { role: 'alert', hidden: true });
  const form = (signup) => {
    const f = h('form', { onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true; const d = new FormData(f), b = f.querySelector('button'); b.disabled = true;
      try { me = await api(signup ? '/api/signup' : '/api/login', { email: d.get('email'), password: d.get('password') }); if (!location.hash) location.hash = me.ready ? '#jour' : '#reglages'; render(); } catch (x) { err.textContent = x.message; err.hidden = false; } finally { b.disabled = false; }
    } }, h('h2', {}, signup ? 'Créer votre compte' : 'Se connecter'),
    h('label', {}, 'Adresse mail', h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true, value: s.demo ? 'demo@exemple.test' : '' })),
    h('label', {}, 'Mot de passe', h('input', { name: 'password', type: 'password', autocomplete: signup ? 'new-password' : 'current-password', required: true, minLength: 8, value: s.demo ? 'demo-demo' : '' }), signup && h('small', {}, '8 caractères au moins')),
    err, h('button.primary', {}, signup ? 'Créer mon compte' : 'Se connecter'),
    s.signup && h('button.quiet', { type: 'button', onclick: () => f.replaceWith(form(!signup)) }, signup ? 'J\'ai déjà un compte' : 'Créer un compte'));
    return f;
  };
  $app.replaceChildren(h('div.gate', {}, h('div.side', {}, h('h1', {}, 'Il répond sur WhatsApp et cale vos rendez-vous.'),
    h('div.chat', { 'aria-hidden': 'true' }, h('p.a', {}, 'Vous regardez par curiosité, ou vous avez un vrai projet de cuisine ?'), h('p.b', {}, 'Un vrai projet, elle est trop sombre'), h('p.a', {}, 'Le plus simple, c\'est de venir voir sur place. Mardi à 11 h, ça vous va ?'), h('p.b', {}, 'Oui parfait'), h('p.c', {}, 'Rendez-vous dans l\'agenda, mardi à 11 h'))), form(s.signup)));
}

/* ---------- Cadre ---------- */
const route = () => location.hash.slice(1).split('?')[0] || (me?.ready ? 'jour' : 'reglages');
function nav() {
  const r = route(), n = data?.calls.length || 0;
  const link = (id, t, badge) => h('a', { href: `#${id}`, 'aria-current': r === id ? 'page' : null }, t, badge ? h('b', { 'aria-label': `${badge} à rappeler` }, String(badge)) : null);
  return h('nav', { 'aria-label': 'Menu' }, h('div.name', {}, 'Setter by Kyan'), link('jour', 'Aujourd\'hui', n), link('discussions', 'Discussions'), link('reglages', 'Réglages'),
    h('div.power', {}, h('span', {}, me.live ? 'L\'agent répond.' : me.ready ? 'L\'agent est en pause : rien ne part.' : 'L\'agent est éteint. Finissez les réglages.'),
      act(me.live ? [h('span.long', {}, 'Mettre en '), h('span.cap', {}, 'pause')] : 'Allumer', async () => { me = await api('/api/live', { on: !me.live }); toast(me.live ? 'L\'agent est allumé.' : 'En pause : plus rien ne part.'); render(); }, me.live ? 'on' : '')));
}
async function render() {
  if (!me) return boot();
  if (!data) data = await api('/api/leads');
  const r = route(), main = h('main', { id: 'main' });
  $app.replaceChildren(h('div.shell', {}, nav(), h('div', {}, me.problem && h('div.banner', { role: 'alert' }, me.problem), me.demo && r !== 'discussions' && h('div.banner.demo', {}, 'Démo : faux prospects, faux WhatsApp, IA de théâtre. Rien ne part pour de vrai.'), main)));
  document.title = `${data.calls.length ? `(${data.calls.length}) ` : ''}Setter by Kyan`;
  if (r === 'discussions') talks(main); else if (r === 'reglages') settings(main); else today(main);
}

/* ---------- Aujourd'hui ---------- */
const openLead = (id) => { sel = id; if (route() === 'discussions') render(); else location.hash = '#discussions'; };
function today(main) {
  main.className = 'view';
  main.append(h('div.row', { style: null }, h('h1', {}, data.calls.length ? `${data.calls.length} ${data.calls.length > 1 ? 'personnes' : 'personne'} à rappeler` : 'Personne à rappeler')),
    h('div.today', {}, h('section', {}, data.calls.length ? data.calls.map((c) => h('article.call', {}, h('header', {}, h('h2', {}, c.name), h('a.tel', { href: `tel:${c.phone}` }, pretty(c.phone))), h('p', {}, c.callReason),
      h('div.row', {}, act('C\'est fait', async () => { await api(`/api/leads/${c.id}/called`, {}); toast(`${c.name} est sorti de la liste.`); await refresh(true); }, 'primary'), act('Lire la discussion', () => openLead(c.id)), h('span.soft', {}, ago(c.callSince))))) : h('div.empty', {}, me.live ? 'L\'agent s\'occupe des discussions. Les personnes à rappeler arrivent ici, avec la raison.' : 'Allumez l\'agent pour qu\'il réponde à vos demandes.')),
    h('section', {}, h('h2', {}, 'Prochains rendez-vous'), data.upcoming.length ? h('ul.agenda', {}, data.upcoming.map((b) => h('li', {}, h('strong', {}, b.label), h('button.quiet', { type: 'button', onclick: () => openLead(b.id) }, b.name), b.link && h('a', { href: b.link, target: '_blank', rel: 'noopener' }, 'Ouvrir')))) : h('p.soft', {}, 'Aucun pour le moment.'))));
}

/* ---------- Discussions ---------- */
async function talks(main) {
  const cur = data.leads.find((l) => l.id === sel);
  main.append(h(`div.talks${cur ? '.open' : ''}`, {}, h('section.people', { 'aria-label': 'Personnes' }, h('header', {}, h('h1', {}, 'Discussions'), act('Ajouter', addDialog)), h('div', { id: 'people' }, people())), h('section.thread', { id: 'thread', 'aria-label': 'Discussion' }, cur ? '' : h('p.soft', { className: 'inside' }, data.leads.length ? 'Choisissez une personne.' : 'Les demandes de votre formulaire arrivent ici.'))));
  if (cur) await thread(cur.id);
}
const people = () => data.leads.map((l) => h('button.person', { type: 'button', 'aria-current': l.id === sel ? 'true' : null, onclick: () => openLead(l.id) }, h('div.top', {}, h('span', {}, l.name), h(`span.tag.${l.state}`, {}, STATES[l.state])), h('div.say', {}, l.last ? `${l.last.dir === 'out' ? 'Nous : ' : ''}${l.last.text}` : 'Premier message dans une minute')));
const WHY = { repondre: '', fixer: 'Rendez-vous calé', refus: 'Refus', ecarter: 'Pas la bonne cible', passer: 'Passe la main', stop: 'Stop', sans_appel: 'Ne veut pas d\'appel', opening: 'Premier message', followup1: 'Relance 1', followup2: 'Relance 2', followup3: 'Relance 3', reminder: 'Rappel', rappel: 'Rappel' };
const bubbles = (l) => l.messages.filter((m) => m.status !== 'cancelled').flatMap((m) => [h(`div.msg.${m.dir}${m.status === 'failed' ? '.failed' : ''}`, {}, m.text), (WHY[m.action] || m.author === 'human' || m.status !== 'sent') && m.dir === 'out' ? h('div.why', {}, m.status === 'failed' ? `Pas parti : ${m.error}` : m.status === 'sending' ? 'En route' : m.author === 'human' ? 'Écrit par un humain' : [WHY[m.action], m.reason].filter(Boolean).join(' : ')) : null]);
async function thread(id) {
  const box = document.getElementById('thread'); let l;
  try { l = await api(`/api/leads/${id}`); } catch (e) { return toast(e.message, true); }
  if (sel !== id || !box) return;
  const go = (path, msg) => async () => { await api(`/api/leads/${id}/${path}`, {}); if (msg) toast(msg); await refresh(true); };
  const ta = h('textarea', { rows: 1, 'aria-label': 'Votre message', placeholder: 'Écrire à la place de l\'agent', value: drafts.get(id) || '', oninput: (e) => drafts.set(id, e.target.value) });
  const why = l.state === 'stopped' ? 'Cette personne a dit stop. Plus aucun message ne peut partir.' : !l.canWrite ? 'WhatsApp interdit d\'écrire librement plus de 24 h après son dernier message.' : null;
  box.replaceChildren(h('header', {}, h('div', {}, h('button.back.quiet', { type: 'button', onclick: () => { sel = null; render(); } }, 'Retour'), h('h2', {}, l.name), h('div', {}, h('a', { href: `tel:${l.phone}` }, pretty(l.phone)), l.booking && ` Rendez-vous ${l.booking.label}`)),
    h('div.row', {}, l.state === 'human' ? act('Rendre à l\'agent', go('release', 'L\'agent reprend la discussion.')) : ['talking', 'booked', 'new', 'closed'].includes(l.state) ? act('Je m\'en occupe', go('take', 'L\'agent se tait ici.')) : null, act('Plus', () => leadDialog(l)))),
    h('div.log', { id: 'log' }, bubbles(l)),
    h('div.write', {}, why ? h('p.soft', {}, why) : [ta, act('Envoyer', async () => { const text = ta.value.trim(); if (!text) return; await api(`/api/leads/${id}/send`, { text }); drafts.delete(id); await refresh(true); }, 'primary')]));
  const log = document.getElementById('log'); log.scrollTop = log.scrollHeight;
}
function dialog(title, ...kids) { const d = h('dialog', { onclose: () => d.remove() }, h('div.stack', {}, h('h2', {}, title), kids, h('button.quiet', { type: 'button', onclick: () => d.close() }, 'Fermer'))); document.body.append(d); d.showModal(); return d; }
function leadDialog(l) {
  const d = dialog(l.name, l.note && h('p', {}, `Sa demande : ${l.note}`), l.email && h('p', {}, l.email), h('p.soft', {}, `Accord donné le ${new Date(l.consentAt).toLocaleString('fr')} (${l.source}) : « ${l.consentText} »`),
    h('div.row', {}, l.state !== 'stopped' && act('Ne plus jamais lui écrire', async () => { if (!confirm(`Bloquer ${l.name} pour toujours ?`)) return; await api(`/api/leads/${l.id}/stop`, {}); d.close(); await refresh(true); }, 'danger'),
      act('Effacer ses données', async () => { if (!confirm(`Effacer la fiche et la discussion de ${l.name} ? C'est définitif.`)) return; await api(`/api/leads/${l.id}/delete`, {}); sel = null; d.close(); toast('Données effacées.'); await refresh(true); }, 'danger')));
}
function addDialog() {
  const f = h('form.stack', { onsubmit: async (e) => { e.preventDefault(); const x = new FormData(f); try { const r = await api('/api/leads/add', { name: x.get('name'), phone: x.get('phone'), email: x.get('email'), note: x.get('note'), consent: x.get('consent') === 'on', consentText: x.get('how') }); d.close(); toast(r.status === 'known' ? 'Cette personne est déjà dans la liste.' : 'Ajouté. Le premier message part dans une minute.'); await refresh(true); } catch (er) { toast(er.message, true); } } },
    field('name', 'Prénom et nom'), field('phone', 'Numéro WhatsApp'), field('email', 'Adresse mail', { opt: true }), field('note', 'Sa demande', { opt: true }), field('how', 'Comment a-t-elle donné son accord ?', { hint: 'Exemple : a coché la case du formulaire du salon, le 3 mars.' }),
    h('label.tick', {}, h('input', { type: 'checkbox', name: 'consent' }), h('span', {}, 'Cette personne a accepté qu\'on lui écrive sur WhatsApp.')), h('button.primary', {}, 'Ajouter'));
  const d = dialog('Ajouter une personne', f);
}

/* ---------- Réglages ---------- */
function field(name, label, { hint, opt, area, value = '', ...rest } = {}) { return h('label', {}, h('div', {}, label, opt && h('span', {}, ' (facultatif)')), hint && h('small', {}, hint), h(area ? 'textarea' : 'input', { name, value, ...(area ? { rows: area } : {}), ...rest })); }
function settings(main) {
  main.className = 'view'; const c = me.checks;
  const err = new URLSearchParams(location.hash.split('?')[1]).get('erreur'); if (err) { history.replaceState(null, '', '#reglages'); setTimeout(() => toast(err, true)); }
  const list = [
    ['zernio', 'Connecter Zernio', c.zernio, 'connecté', stepZernio], ['whatsapp', 'Choisir le WhatsApp et l\'agenda', c.whatsapp, me.whatsapp?.name, stepAccounts],
    ['profile', 'Remplir la fiche de l\'entreprise', c.profile, me.profile.company, stepProfile], ['ai', 'Brancher l\'IA', c.ai, 'branchée', stepAi],
    ['tested', 'Parler à l\'agent', c.tested, 'essayé', stepTest], ['templates', 'Faire accepter les messages par WhatsApp', c.templates, 'acceptés', stepTemplates], ['source', 'Recevoir les demandes', null, '', stepSource]];
  const next = list.find((s) => s[2] === false)?.[0], cur = openStep ?? next ?? null;
  main.append(h('h1', {}, me.ready ? 'Réglages' : 'Mise en route'), h('p.soft', {}, me.ready ? 'Tout est prêt.' : 'Suivez les étapes dans l\'ordre. L\'agent n\'écrit à personne avant que vous l\'allumiez.'),
    h('ol.steps', {}, list.map(([id, title, ok, note, body], i) => h(`li.step${ok ? '.done' : ''}`, {}, h('button', { type: 'button', 'aria-expanded': String(cur === id), onclick: () => { openStep = cur === id ? '' : id; render(); } }, h('span.num', { 'aria-label': ok ? 'fait' : `étape ${i + 1}` }, ok ? '✓' : String(i + 1)), title, h('em', {}, ok ? note : '')), cur === id && h('div.inside.stack', {}, body())))),
    h('div.row', { className: 'row' }, act('Se déconnecter', async () => { await api('/api/logout', {}); me = data = null; location.hash = ''; boot(); }, 'quiet'), h('span.soft', {}, me.email)));
}
const update = (s, msg, step) => { me = s; if (step !== undefined) openStep = step; if (msg) toast(msg); render(); };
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
    e.preventDefault(); const d = new FormData(f), o = Object.fromEntries(d); o.days = d.getAll('days'); o.meet = d.has('meet'); o.sayAi = d.has('sayAi'); const b = f.querySelector('button.primary'); b.disabled = true;
    try { const s = await api('/api/profile', o); update(s, 'Fiche enregistrée.', s.checks.profile ? null : 'profile'); if (s.checks.missing.length) toast(`Il manque ${s.checks.missing.join(', ')}.`, true); } catch (x) { toast(x.message, true); b.disabled = false; }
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
  h('details', {}, h('summary', {}, 'Relances et mots du métier'), h('div.stack', {}, field('audience', 'À qui il parle', { ...v('audience'), opt: true }), field('words', 'Les mots du métier', { ...v('words'), opt: true }), field('idea', 'Une idée utile pour la 2e relance', { ...v('idea'), opt: true }), field('proof', 'Un résultat vrai pour la 3e relance', { ...v('proof'), opt: true, hint: 'Seulement un chiffre que vous pouvez prouver.' }))),
  h('details', {}, h('summary', {}, 'Horaires et limites'), h('div.stack', {}, h('div.days', { role: 'group', 'aria-label': 'Jours de rendez-vous' }, [[1, 'lun'], [2, 'mar'], [3, 'mer'], [4, 'jeu'], [5, 'ven'], [6, 'sam'], [0, 'dim']].map(([n, t]) => h('label', {}, h('input', { type: 'checkbox', name: 'days', value: String(n), checked: p.days.includes(n) }), t))),
    h('div.two', {}, field('start', 'Début', { type: 'time', ...v('start') }), field('end', 'Fin', { type: 'time', ...v('end') }), field('breakStart', 'Début de la pause', { type: 'time', opt: true, ...v('breakStart') }), field('breakEnd', 'Fin de la pause', { type: 'time', opt: true, ...v('breakEnd') }), field('duration', 'Durée en minutes', { type: 'number', min: 10, max: 240, value: String(p.duration) }), field('notice', 'Délai avant un rendez-vous, en heures', { type: 'number', min: 0, max: 72, value: String(p.notice) }), field('tz', 'Fuseau horaire', v('tz')), field('prefix', 'Indicatif du pays', { inputMode: 'numeric', ...v('prefix') }), field('dailyCap', 'Messages par jour au plus', { type: 'number', min: 1, max: 2000, value: String(p.dailyCap) })),
    h('label.tick', {}, h('input', { type: 'checkbox', name: 'meet', checked: p.meet }), h('span', {}, 'Ajouter un lien de visio Google Meet au rendez-vous')), field('notifyUrl', 'Alerte Discord ou Slack', { ...v('notifyUrl'), opt: true, hint: 'L\'adresse du webhook. Vous êtes prévenu dès qu\'il faut rappeler quelqu\'un.' }))),
  h('div.row', {}, h('button.primary', {}, 'Enregistrer la fiche')));
  return f;
}
function stepAi() {
  if (me.demo) return h('p', {}, 'La démo utilise une IA de théâtre. Pas besoin de clé.');
  const k = h('input', { type: 'password', autocomplete: 'off', placeholder: 'sk-ant-...', 'aria-label': 'Clé Claude' });
  return [h('p', {}, me.ownAiKey ? 'Votre clé Claude est en place. Collez-en une autre pour la remplacer.' : me.serverAiKey ? 'L\'IA est déjà fournie par ce serveur.' : 'L\'agent écrit avec Claude. Créez une clé, puis collez-la ici. Vous payez votre consommation directement à Anthropic.'), k,
    h('div.row', {}, act('Vérifier et enregistrer', async () => { if (!k.value.trim()) throw new Error('Collez d\'abord la clé.'); update(await api('/api/ai', { key: k.value }), 'La clé marche.', null); }, 'primary'), h('a', { href: 'https://platform.claude.com/settings/keys', target: '_blank', rel: 'noopener' }, 'Créer une clé'), me.ownAiKey && act('Retirer la clé', async () => update(await api('/api/ai', { key: '' }), 'Clé retirée.', 'ai'), 'danger'))];
}
function stepTest() {
  const c = me.checks; if (!c.profile || !c.ai) return h('p', {}, 'Remplissez la fiche et branchez l\'IA avant.');
  sim ??= { history: [], offered: [], end: null };
  const log = h('div.log', { 'aria-live': 'polite' }), ta = h('textarea', { rows: 1, 'aria-label': 'Message du faux client', placeholder: 'Répondez comme un client' });
  const draw = (wait) => { log.replaceChildren(h('div.msg.out', {}, me.templates[0].text), ...sim.history.flatMap((m) => [h(`div.msg.${m.dir}`, {}, m.text), m.why ? h('div.why', {}, m.why) : null].filter(Boolean)), ...(wait ? [h('div.why', {}, 'L\'agent écrit...')] : [])); log.scrollTop = log.scrollHeight; };
  const say = act('Envoyer', async () => {
    const text = ta.value.trim(); if (!text) return; ta.value = ''; sim.history.push({ dir: 'in', text }); draw(true);
    try { const r = await api('/api/simulate', { history: sim.history, offered: sim.offered }); sim.offered = r.offered; sim.history.push({ dir: 'out', text: r.message, why: [WHY[r.action], r.reason].filter(Boolean).join(' : ') }); me.checks.tested = true; } catch (e) { sim.history.pop(); ta.value = text; throw e; } finally { draw(); ta.focus(); }
  }, 'primary');
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); say.click(); } });
  draw();
  return [h('p', {}, 'Jouez le client. Rien ne part et rien n\'est réservé. Essayez aussi « c\'est combien ? », « c\'est un robot ? » et « stop ».'), h('div.sim', {}, log, h('div.write', {}, ta, say)), h('div.row', {}, act('Recommencer', () => { sim = null; render(); }), act('Continuer', async () => update(await api('/api/me'), null, null)))];
}
const STATUS = { APPROVED: ['accepté', 'ok'], PENDING: ['en relecture chez WhatsApp', ''], REJECTED: ['refusé', 'no'], PAUSED: ['mis en pause par WhatsApp', 'no'], DISABLED: ['désactivé par WhatsApp', 'no'] };
function stepTemplates() {
  const t = me.templates, todo = t.some((x) => !x.status), names = { opening: 'Premier message', followup1: 'Relance, le lendemain', followup2: 'Relance, 3 jours après', followup3: 'Relance, 7 jours après', reminder: 'Rappel avant le rendez-vous' };
  return [h('p', {}, 'WhatsApp relit ces 5 messages avant leur premier envoi, en 24 h au plus. Ils viennent de votre fiche.'), t.map((x) => { const [s, k] = STATUS[x.status] || ['pas encore envoyé', '']; return h('div.stack', {}, h('div.row', {}, h('strong', {}, names[x.key]), h(`span.state${k ? '.' + k : ''}`, {}, s + (x.reason ? ` : ${x.reason}` : '') + (x.oldActive ? ' (l\'ancien texte reste en service)' : ''))), h('div.quote', {}, h('span', {}, x.text.replace('{{1}}', 'demain à 11 h')), x.footer && h('span.soft', {}, x.footer))); }),
    h('div.row', {}, todo && act('Envoyer à WhatsApp', async () => update(await api('/api/templates', {}), 'Envoyé. WhatsApp va les relire.', 'templates'), 'primary'), !todo && act('Voir où ça en est', async () => update(await api('/api/templates/refresh', {}), null, 'templates')))];
}
function stepSource() {
  const out = h('div', {}), copy = (t) => act('Copier', async () => { await navigator.clipboard.writeText(t); toast('Copié.'); });
  const usable = me.checks.profile;
  return [h('h2', {}, 'Votre formulaire'), usable ? h('div.row', {}, h('a', { href: me.formUrl, target: '_blank', rel: 'noopener' }, me.formUrl), copy(me.formUrl)) : h('p', {}, 'Il s\'ouvre dès que la fiche est remplie.'), h('p.soft', {}, 'Mettez ce lien dans vos pubs, votre bio ou votre site. La case d\'accord est déjà dedans.'),
    h('h2', {}, 'Un autre outil'), h('p', {}, 'Make, Zapier, n8n ou votre site peuvent envoyer une demande. L\'accord de la personne est obligatoire.'),
    h('pre', {}, `POST ${me.leadsUrl}\nAuthorization: Bearer VOTRE_CLE\nContent-Type: application/json\n\n{\n  "name": "Claire Martin",\n  "phone": "06 12 34 56 78",\n  "email": "claire@exemple.fr",\n  "note": "Refaire ma cuisine",\n  "consent": true,\n  "consent_text": "J'accepte d'être recontactée sur WhatsApp..."\n}`),
    h('div.row', {}, act(me.hasToken ? 'Remplacer la clé' : 'Créer une clé', async () => { if (me.hasToken && !confirm('L\'ancienne clé ne marchera plus. Continuer ?')) return; const { token } = await api('/api/token', {}); me.hasToken = true; out.replaceChildren(h('p', {}, 'Copiez-la maintenant, elle ne sera plus montrée :'), h('div.row', {}, h('code', {}, token), copy(token))); })), out];
}

/* ---------- Mise à jour ---------- */
let seen = '';
async function refresh(force) {
  if (!me) return;
  const d = await api('/api/leads'), sig = JSON.stringify(d); if (!force && sig === seen) return;
  seen = sig; data = d; me.live = d.live; me.problem = d.problem;
  const r = route();
  document.querySelector('nav')?.replaceWith(nav()); document.title = `${d.calls.length ? `(${d.calls.length}) ` : ''}Setter by Kyan`;
  if (r === 'jour') return render();
  if (r === 'discussions') {
    document.getElementById('people')?.replaceChildren(...people());
    if (!sel) return; if (force) return thread(sel);
    const log = document.getElementById('log'), l = await api(`/api/leads/${sel}`).catch(() => null); if (!log || !l) return;
    if (document.activeElement?.closest('.write') && drafts.get(sel)) { log.replaceChildren(...bubbles(l).filter(Boolean)); log.scrollTop = log.scrollHeight; } else thread(sel);
  }
}
setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 4000);
addEventListener('hashchange', () => { openStep = null; if (me) render(); });
boot().catch((e) => toast(e.message, true));

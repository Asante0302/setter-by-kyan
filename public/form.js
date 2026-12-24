const q = new URLSearchParams(location.search);
const f = document.getElementById('f'), err = f.querySelector('.error'), btn = f.querySelector('button');
f.addEventListener('submit', async (e) => {
  e.preventDefault(); err.hidden = true;
  const d = new FormData(f), show = (t) => { err.textContent = t; err.hidden = false; };
  if (!d.get('name').trim() || !d.get('phone').trim()) return show('Il manque votre nom ou votre numéro.');
  if (!d.get('consent')) return show('Cochez la case pour qu\'on puisse vous écrire.');
  btn.disabled = true;
  try {
    const r = await fetch(location.pathname, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: d.get('name'), phone: d.get('phone'), email: d.get('email'), note: d.get('note'), campaign: q.get('campagne') || q.get('utm_campaign') || undefined, consent: true }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error);
    f.hidden = true; document.querySelector('.lead').hidden = true; document.getElementById('ok').hidden = false;
  } catch (x) { show(x.message === 'Failed to fetch' ? 'Pas de connexion. Réessayez.' : x.message); } finally { btn.disabled = false; }
});

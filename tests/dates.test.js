import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { z, at, cleanProfile, PROFILE } from './helpers.js';
import { datesIn } from '../src/dates.js';
const { slotsFor, shortlist, freeSlots } = await import('../src/slots.js');
after(() => z.close());

const day = (s) => Date.parse(`${s}T00:00:00Z`), show = (r) => r.map(([a, b]) => [a, b].map((t) => new Date(t).toISOString().slice(0, 10)).join('/'));
const T = day('2026-12-24'); // un jeudi
test('les dates écrites par une personne sont lues', () => {
  for (const [text, want] of [
    ['Le 14 janvier alors', ['2027-01-14/2027-01-14']], ['plutôt jeudi 14 janvier à 15h', ['2027-01-14/2027-01-14']], ['le 14/01', ['2027-01-14/2027-01-14']], ['le 1er février', ['2027-02-01/2027-02-01']],
    ['le 28 à 11h', ['2026-12-28/2026-12-28']], ['le 5 ça irait', ['2027-01-05/2027-01-05']], ['Je ne peux pas Lundi', ['2026-12-28/2026-12-28']], ['samedi a 2h', ['2026-12-26/2026-12-26']],
    ['la semaine prochaine', ['2026-12-28/2027-01-03']], ['mardi de la semaine prochaine', ['2026-12-29/2026-12-29']], ['semaine du 11 janvier', ['2027-01-11/2027-01-17']], ['demain', ['2026-12-25/2026-12-25']], ['après-demain', ['2026-12-26/2026-12-26']],
    ['pas avant février', ['2027-02-01/2027-02-28']], ['fin janvier', ['2027-01-21/2027-01-31']], ['début janvier', ['2027-01-01/2027-01-10']], ['après les fêtes', ['2027-01-02/2027-01-12']], ['le mois prochain', ['2027-01-01/2027-01-31']], ['dans deux semaines', ['2027-01-07/2027-01-13']],
    ['mardi 5', ['2027-01-05/2027-01-05']], ['lundi ou mardi', ['2026-12-28/2026-12-28', '2026-12-29/2026-12-29']],
    ['à 15h', []], ['un vrai projet', []], ['elle fait 12 m2', []], ['mais oui', []], ['le 31 février', []], ['vous répondez 24/7 ?', []], ['mon 06 12 34 56 78', []], ['le 2e me va', []], ['les 3 chambres', []],
  ]) assert.deepEqual(show(datesIn(text, T)), want, text);
});

const P = cleanProfile(PROFILE), A = { id: 1, calendar_id: null }, said = (...t) => t.map((text) => ({ dir: 'in', text }));
const days = (slots) => [...new Set(slots.map((s) => s.code.slice(0, 4)))];
test('le 14 janvier demandé la veille de Noël est proposé, avec toutes ses heures', async () => {
  at(Date.parse('2026-12-24T09:00:00Z'));
  const r = await slotsFor(A, P, said('Le 14 janvier alors'));
  assert.equal(r.slots.filter((s) => s.code.startsWith('0114')).length, 14); assert.match(r.dates[0], /jeudi 14 janvier : il y a de la place/);
  const next = await slotsFor(A, P, said('Oui parfait'), { offered: ['0114-1500'] });
  assert.ok(next.slots.some((s) => s.code === '0114-1500'), 'un créneau déjà proposé reste dans la liste');
});
test('un jour fermé, férié ou trop loin est dit, avec le jour le plus proche', async () => {
  at(Date.parse('2026-12-24T09:00:00Z'));
  const see = async (t) => (await slotsFor(A, P, said(t))).dates[0];
  assert.match(await see('samedi à 2h'), /samedi 26 décembre : pas de rendez-vous ce jour de la semaine\. Le plus proche : .*lundi 28 décembre/);
  assert.match(await see('le 1er janvier'), /jour férié/); assert.match(await see('en avril'), /trop loin, l'agenda s'arrête au lundi 22 février/);
});
test('le 24 et le 31 décembre ne sont proposés que si la personne les demande', async () => {
  at(Date.parse('2026-12-23T07:00:00Z'));
  assert.ok((await freeSlots(A, P)).some((s) => s.code.startsWith('1224'))); assert.ok(!days(shortlist(await freeSlots(A, P))).includes('1224'));
  assert.ok(days((await slotsFor(A, P, said('demain'))).slots).includes('1224')); assert.ok(days((await slotsFor(A, P, said('le 31 décembre'))).slots).includes('1231'));
});

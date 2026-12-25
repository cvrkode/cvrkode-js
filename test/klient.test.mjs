// Prøver mod prøveserveren (proeve/server.py på port 8090).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Cvrkode, CvrkodeFejl, kort, adresselinje } from '../dist/index.js';

const ADR = 'http://127.0.0.1:8090';
const cvr = new Cvrkode({ noegle: 'cvr_test_gyldig', adresse: ADR });
const sidste = async () => (await fetch(ADR + '/_sidste')).json();
const antal = async () => (await (await fetch(ADR + '/_antal')).json()).antal;

const fejlkode = async (p) => {
  try { await p; } catch (e) { return e; }
  assert.fail('Der skulle være kastet en fejl.');
};

test('nøglen virker', async () => {
  assert.deepEqual(await cvr.testApiKey(), { user_id: '42' });
  const s = await sidste();
  assert.equal(s.accept, 'application/json');
  assert.match(s.agent, /^cvrkode-js\//);
});

test('virksomhed: «DK 3645 5071» renses og kort giver navn og adresse', async () => {
  const liste = await cvr.virksomhed('DK 3645 5071');
  assert.equal((await sidste()).felter.cvr_nummer, '36455071');
  const k = kort(liste[0]);
  assert.equal(k.navn, 'Rishah ApS');
  assert.equal(k.adresse, 'Østerbrogade 226, 1. tv');
  assert.equal(k.postnummer, '2100');
  assert.equal(k.by, 'København Ø');
  assert.equal(k.kommune, 'KØBENHAVN');
  assert.equal(k.aktiv, true);
  assert.equal(k.reklamebeskyttet, false);
});

test('ukendt nummer giver tom liste', async () => {
  assert.deepEqual(await cvr.virksomhed('12345678'), []);
});

test('ulovligt: forkert nummer og for mange numre sendes aldrig', async () => {
  const før = await antal();
  assert.throws(() => cvr.virksomhed('1234'), TypeError);
  assert.throws(() => cvr.virksomhed(Array(11).fill('36455071')), TypeError);
  assert.throws(() => cvr.soeg({ branche: '620100' }), TypeError);
  assert.throws(() => cvr.regnskab('36455071', { dato: '2024-02-30' }), TypeError);
  assert.equal(await antal(), før);
});

test('ulovligt: forkert nøgle giver noegle_ugyldig', async () => {
  const e = await fejlkode(new Cvrkode({ noegle: 'cvr_forkert', adresse: ADR }).testApiKey());
  assert.ok(e instanceof CvrkodeFejl);
  assert.equal(e.fejlkode, 'noegle_ugyldig');
  assert.equal(e.httpStatus, 401);
  assert.equal(e.erMidlertidig, false);
});

test('ubekræftet mail giver email_ubekraeftet', async () => {
  const e = await fejlkode(new Cvrkode({ noegle: 'cvr_test_mail', adresse: ADR }).testApiKey());
  assert.equal(e.fejlkode, 'email_ubekraeftet');
  assert.equal(e.httpStatus, 403);
});

test('429: klienten venter og prøver igen', async () => {
  const travl = new Cvrkode({ noegle: 'cvr_test_travl', adresse: ADR });
  assert.deepEqual(await travl.testApiKey(), { user_id: '42' });
});

test('429 uden genforsøg giver for_mange_kald med Retry-After', async () => {
  const travl = new Cvrkode({ noegle: 'cvr_test_travl', adresse: ADR, forsoegVed429: 0 });
  let e = null;
  for (let i = 0; i < 2 && !e; i++) {
    try { await travl.testApiKey(); } catch (x) { e = x; }
  }
  assert.equal(e.fejlkode, 'for_mange_kald');
  assert.equal(e.retryAfter, 1);
  assert.equal(e.erMidlertidig, true);
});

test('registret svarer ikke giver registret_svarer_ikke', async () => {
  const e = await fejlkode(cvr.virksomhed('99999999'));
  assert.equal(e.fejlkode, 'registret_svarer_ikke');
  assert.equal(e.httpStatus, 503);
  assert.equal(e.erMidlertidig, true);
});

test('søgning: lister og sandhedsværdier sendes rigtigt', async () => {
  const r = await cvr.soeg({ hovedbranchekoder: ['620100', 620200], reklamebeskyttet: false, limit: 5, pagination_token: null });
  assert.equal(r.virksomheder.length, 1);
  assert.deepEqual((await sidste()).felter, { hovedbranchekoder: '620100,620200', reklamebeskyttet: 'false', limit: '5' });
});

test('regnskab, roller, ejere, datterselskaber, ansatte, P-enheder', async () => {
  await cvr.regnskab('36455071', { dato: '2024-06-30', omgjort: true });
  assert.deepEqual((await sidste()).felter, { cvr_nummer: '36455071', dato: '2024-06-30', omgjort: 'true' });
  await cvr.roller('36455071', { kunAktive: false });
  assert.deepEqual((await sidste()).felter, { cvr_nummer: '36455071', aktiv: 'false' });
  for (const [m, sti] of [['ejere', 'ejere'], ['datterselskaber', 'datterselskaber'], ['ansatte', 'ansatte']]) {
    await cvr[m]('36455071');
    assert.equal((await sidste()).sti, '/api/virksomhed/' + sti);
  }
  assert.equal((await cvr.produktionsenhed(['1004862579', '1004862580'])).length, 2);
  assert.equal((await cvr.produktionsenhedPaaAdresse('Nybrovej 410 2800')).length, 1);
  assert.equal((await cvr.soegNavn('Rishah')).length, 1);
});

test('adresse uden https og tom nøgle afvises', () => {
  assert.throws(() => new Cvrkode({ noegle: 'cvr_x', adresse: 'http://cvrkode.dk' }), TypeError);
  assert.throws(() => new Cvrkode({ noegle: ' ' }), TypeError);
});

test('ingen server giver forbindelse', async () => {
  const e = await fejlkode(new Cvrkode({ noegle: 'cvr_x', adresse: 'http://127.0.0.1:1', sekunder: 3 }).testApiKey());
  assert.equal(e.fejlkode, 'forbindelse');
  assert.equal(e.erMidlertidig, true);
});

test('kort: ophørt, lukket periode og husnummerinterval', () => {
  const v = { virksomhedMetadata: { sammensatStatus: 'OPHØRT', nyesteNavn: { navn: 'X' } }, livsforloeb: [{ periode: { gyldigTil: null } }] };
  assert.equal(kort(v).aktiv, false);
  assert.equal(kort({ livsforloeb: [{ periode: { gyldigTil: '2020-01-01' } }] }).aktiv, false);
  assert.equal(kort({}).aktiv, false);
  assert.equal(adresselinje({ vejnavn: 'Vej', husnummerFra: 2, bogstavFra: 'A', husnummerTil: 4 }), 'Vej 2A-4');
  assert.equal(adresselinje({ fritekst: 'Matr. 7b' }), 'Matr. 7b');
});

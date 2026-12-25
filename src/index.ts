/**
 * Klient til cvrkode — danske CVR-data gennem en enkel API.
 *
 *   import { Cvrkode, kort } from 'cvrkode';
 *   const cvr = new Cvrkode({ noegle: process.env.CVRKODE_NOEGLE! });
 *   const [v] = await cvr.virksomhed('36455071');
 *   console.log(kort(v).navn);
 *
 * Nøglen hører hjemme på serveren. Send den aldrig ud til en browser eller en app.
 */

export const VERSION = '1.0.0';
export const STANDARD_ADRESSE = 'https://cvrkode.dk';

/** En virksomhed, P-enhed eller anden post i Erhvervsstyrelsens eget format. */
export type Post = Record<string, unknown>;

export interface Indstillinger {
  /** API-nøglen fra profilsiden på cvrkode.dk. */
  noegle: string;
  /** Kun til prøver: en anden adresse end https://cvrkode.dk. */
  adresse?: string;
  /** Hvor længe der højst ventes på et svar. Standard 30. */
  sekunder?: number;
  /** Så mange gange prøves et kald igen ved for_mange_kald (429). Standard 1. 0 slår det fra. */
  forsoegVed429?: number;
}

/**
 * Kastes, når et kald ikke lykkes. Læs den faste kode i `fejlkode`.
 *
 * Fra cvrkode: ugyldig_forespoergsel, noegle_mangler, noegle_ugyldig, kunde_spaerret,
 * email_ubekraeftet, metode_ikke_tilladt, for_mange_kald, intern_fejl, registret_svarer_ikke.
 * Fra klienten: forbindelse, ugyldigt_svar.
 */
export class CvrkodeFejl extends Error {
  readonly fejlkode: string;
  readonly httpStatus: number;
  readonly retryAfter: number | null;

  constructor(fejlkode: string, besked: string, httpStatus = 0, retryAfter: number | null = null) {
    super(besked);
    this.name = 'CvrkodeFejl';
    this.fejlkode = fejlkode;
    this.httpStatus = httpStatus;
    this.retryAfter = retryAfter;
  }

  /** Kan det betale sig at prøve igen om lidt? */
  get erMidlertidig(): boolean {
    return ['for_mange_kald', 'registret_svarer_ikke', 'forbindelse', 'intern_fejl'].includes(this.fejlkode);
  }
}

export interface Soegefilter {
  hovedbranchekoder?: string | number | Array<string | number>;
  bibranchekoder?: string | number | Array<string | number>;
  virksomhedsformer?: string | string[];
  postnumre?: string | number | Array<string | number>;
  kommunekoder?: string | number | Array<string | number>;
  stiftelsesdato_min?: string;
  stiftelsesdato_max?: string;
  reklamebeskyttet?: boolean;
  kontaktoplysninger?: boolean;
  ansatte_min?: number;
  ansatte_max?: number;
  aarsvaerk_min?: number;
  aarsvaerk_max?: number;
  limit?: number;
  pagination_token?: string | number | null;
}

export interface Soegeresultat {
  pagination_token: string | number | null;
  virksomheder: Post[];
}

const SOEGEFELTER = new Set([
  'hovedbranchekoder', 'bibranchekoder', 'virksomhedsformer', 'postnumre', 'kommunekoder',
  'stiftelsesdato_min', 'stiftelsesdato_max', 'reklamebeskyttet', 'kontaktoplysninger',
  'ansatte_min', 'ansatte_max', 'aarsvaerk_min', 'aarsvaerk_max', 'limit', 'pagination_token',
]);

export class Cvrkode {
  private readonly noegle: string;
  private readonly adresse: string;
  private readonly sekunder: number;
  private readonly forsoegVed429: number;

  constructor(ind: Indstillinger) {
    const noegle = ind?.noegle ?? '';
    if (noegle.trim() === '' || /\s/.test(noegle)) {
      throw new TypeError('API-nøglen er tom eller indeholder mellemrum.');
    }
    const adresse = ind.adresse ?? STANDARD_ADRESSE;
    let url: URL;
    try {
      url = new URL(adresse);
    } catch {
      throw new TypeError('Adressen er ikke gyldig.');
    }
    const lokal = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && lokal)) {
      // Nøglen sendes aldrig ukrypteret ud over nettet.
      throw new TypeError('Adressen skal begynde med https://.');
    }
    this.noegle = noegle;
    this.adresse = adresse.replace(/\/+$/, '');
    this.sekunder = ind.sekunder ?? 30;
    this.forsoegVed429 = ind.forsoegVed429 ?? 1;
  }

  /** Prøv nøglen. Tæller ikke som et opslag. */
  testApiKey(): Promise<{ user_id: string }> {
    return this.hent('/api/test/apikey', {});
  }

  /** En eller flere virksomheder på CVR-nummer (højst 10). Tom liste, hvis registret ikke kender nummeret. */
  virksomhed(cvrNumre: string | number | Array<string | number>): Promise<Post[]> {
    return this.hent('/api/cvr/virksomhed', { cvr_nummer: numre(cvrNumre, 8, 'CVR-nummer') });
  }

  /** Søg på navn. Alle ord skal passe. Højst 25. */
  soegNavn(navn: string): Promise<Post[]> {
    const n = (navn ?? '').trim();
    if (n === '' || [...n].length > 200) throw new TypeError('Navnet skal være 1–200 tegn.');
    return this.hent('/api/cvr/virksomhed', { navn: n });
  }

  /** En eller flere produktionsenheder på P-nummer (højst 10). */
  produktionsenhed(pNumre: string | number | Array<string | number>): Promise<Post[]> {
    return this.hent('/api/cvr/produktionsenhed', { p_nummer: numre(pNumre, 10, 'P-nummer') });
  }

  /** Produktionsenheder på en adresse, fx «Nybrovej 410 2800». */
  produktionsenhedPaaAdresse(adresse: string): Promise<Post[]> {
    const a = (adresse ?? '').trim();
    if (a === '') throw new TypeError('Adressen mangler.');
    return this.hent('/api/cvr/produktionsenhed', { adresse: a });
  }

  /** Regnskaber. `dato` (ÅÅÅÅ-MM-DD): kun perioder, der indeholder datoen. `omgjort`: også rettede. */
  regnskab(cvrNummer: string | number, valg: { dato?: string; omgjort?: boolean } = {}): Promise<Post[]> {
    const f: Record<string, string> = { cvr_nummer: numre(cvrNummer, 8, 'CVR-nummer', 1) };
    if (valg.dato !== undefined) f.dato = dato(valg.dato);
    if (valg.omgjort) f.omgjort = 'true';
    return this.hent('/api/cvr/regnskab', f);
  }

  /** Legale ejere og videre op gennem ejere, der selv er virksomheder. */
  ejere(cvrNummer: string | number): Promise<Post[]> {
    return this.hent('/api/virksomhed/ejere', { cvr_nummer: numre(cvrNummer, 8, 'CVR-nummer', 1) });
  }

  /** De virksomheder, virksomheden ejer, og videre ned. */
  datterselskaber(cvrNummer: string | number): Promise<Post[]> {
    return this.hent('/api/virksomhed/datterselskaber', { cvr_nummer: numre(cvrNummer, 8, 'CVR-nummer', 1) });
  }

  /** Direktion, bestyrelse m.fl. `kunAktive: false` giver også tidligere roller. */
  roller(cvrNummer: string | number, valg: { kunAktive?: boolean } = {}): Promise<Post[]> {
    const f: Record<string, string> = { cvr_nummer: numre(cvrNummer, 8, 'CVR-nummer', 1) };
    if (valg.kunAktive === false) f.aktiv = 'false';
    return this.hent('/api/virksomhed/roller', f);
  }

  /** Ansatte og årsværk pr. måned, kvartal og år, nyeste først. */
  ansatte(cvrNummer: string | number): Promise<Post[]> {
    return this.hent('/api/virksomhed/ansatte', { cvr_nummer: numre(cvrNummer, 8, 'CVR-nummer', 1) });
  }

  /**
   * Målgruppesøgning. Lister og sandhedsværdier må gives som JavaScript-værdier.
   * Husk: virksomheder med reklamebeskyttet = true må ikke kontaktes med henblik på direkte markedsføring.
   */
  soeg(filter: Soegefilter): Promise<Soegeresultat> {
    const f: Record<string, string> = {};
    for (const [navn, v] of Object.entries(filter ?? {})) {
      if (!SOEGEFELTER.has(navn)) throw new TypeError('Ukendt felt i søgningen: ' + navn);
      if (v === null || v === undefined) continue;
      f[navn] = Array.isArray(v) ? v.map(String).join(',') : typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v);
    }
    return this.hent('/api/virksomhed/soeg', f);
  }

  private async hent<T>(sti: string, felter: Record<string, string>): Promise<T> {
    const qs = new URLSearchParams(felter).toString();
    const url = this.adresse + sti + (qs ? '?' + qs : '');

    for (let forsoeg = 0; ; forsoeg++) {
      let svar: Response;
      try {
        svar = await fetch(url, {
          method: 'GET',
          redirect: 'error',
          headers: {
            Authorization: 'Bearer ' + this.noegle,
            Accept: 'application/json',
            'User-Agent': 'cvrkode-js/' + VERSION,
          },
          signal: AbortSignal.timeout(this.sekunder * 1000),
        });
      } catch (e) {
        throw new CvrkodeFejl('forbindelse', 'cvrkode kunne ikke nås: ' + (e instanceof Error ? e.message : String(e)));
      }

      const ra = Number.parseInt(svar.headers.get('Retry-After') ?? '', 10);
      const retryAfter = Number.isFinite(ra) ? ra : null;

      if (svar.status === 429 && forsoeg < this.forsoegVed429) {
        await new Promise((r) => setTimeout(r, Math.max(1, Math.min(5, retryAfter ?? 1)) * 1000));
        continue;
      }

      const tekst = await svar.text();
      let data: unknown;
      try {
        data = JSON.parse(tekst);
      } catch {
        data = undefined;
      }

      if (svar.ok) {
        if (data === undefined || data === null || typeof data !== 'object') {
          throw new CvrkodeFejl('ugyldigt_svar', 'Svaret fra cvrkode kunne ikke læses.', svar.status);
        }
        return data as T;
      }

      const d = (data ?? {}) as { fejl?: unknown; besked?: unknown };
      throw new CvrkodeFejl(
        typeof d.fejl === 'string' ? d.fejl : 'ugyldigt_svar',
        typeof d.besked === 'string' ? d.besked : 'cvrkode svarede ' + svar.status + '.',
        svar.status,
        svar.status === 429 ? retryAfter ?? 1 : null,
      );
    }
  }
}

function numre(ind: string | number | Array<string | number>, cifre: number, navn: string, hoejst = 10): string {
  const liste = Array.isArray(ind) ? ind : String(ind).split(',');
  const ud: string[] = [];
  for (const raa of liste) {
    // Mellemrum, punktum, bindestreg og «DK» foran er almindeligt, når et menneske har skrevet nummeret.
    const n = String(raa).replace(/[\s.\-]/g, '').replace(/^DK/i, '');
    if (!new RegExp('^\\d{' + cifre + '}$').test(n)) throw new TypeError(navn + ' skal være præcis ' + cifre + ' cifre.');
    if (!ud.includes(n)) ud.push(n);
  }
  if (ud.length === 0 || liste.length > hoejst) throw new TypeError('Send mellem 1 og ' + hoejst + ' numre.');
  return ud.join(',');
}

function dato(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  const t = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  if (!m || !t || t.toISOString().slice(0, 10) !== d) throw new TypeError('Datoen skal skrives som ÅÅÅÅ-MM-DD.');
  return d;
}

/* ------------------------------------------------------------------ */

export interface Kort {
  cvr_nummer: string;
  navn: string;
  adresse: string;
  co_navn: string;
  postnummer: string;
  by: string;
  kommune: string;
  status: string;
  aktiv: boolean;
  reklamebeskyttet: boolean;
}

const IKKE_AKTIV = ['ophør', 'ophoer', 'konkurs', 'tvangsopløs', 'tvangsoploes', 'opløst', 'oploest', 'slettet'];

function felt(o: unknown, navn: string): string {
  if (o === null || typeof o !== 'object') return '';
  const v = (o as Record<string, unknown>)[navn];
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' && Number.isInteger(v)) return String(v);
  return '';
}

function obj(o: unknown, navn: string): Record<string, unknown> {
  if (o === null || typeof o !== 'object') return {};
  const v = (o as Record<string, unknown>)[navn];
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Vejnavn, husnummer, etage og dør på én linje, som på et brev. */
export function adresselinje(a: Record<string, unknown>): string {
  const vej = felt(a, 'vejnavn');
  if (vej === '') return felt(a, 'fritekst');
  let linje = vej;
  const fra = felt(a, 'husnummerFra') + felt(a, 'bogstavFra');
  const til = felt(a, 'husnummerTil') + felt(a, 'bogstavTil');
  if (fra !== '') {
    linje += ' ' + fra;
    if (til !== '' && til !== fra) linje += '-' + til;
  }
  const etage = felt(a, 'etage');
  const doer = felt(a, 'sidedoer');
  if (etage !== '') linje += ', ' + etage + '.';
  if (doer !== '') linje += (etage === '' ? ', ' : ' ') + doer;
  return linje;
}

/** De felter, de fleste har brug for, fra én virksomhed i Erhvervsstyrelsens format. Ingen netværk. */
export function kort(v: Post): Kort {
  const m = obj(v, 'virksomhedMetadata');
  const a = obj(m, 'nyesteBeliggenhedsadresse');
  const status = felt(m, 'sammensatStatus');
  const s = status.toLowerCase();

  let aktiv = false;
  if (!IKKE_AKTIV.some((o) => s !== '' && s.includes(o))) {
    const liv = Array.isArray(v?.livsforloeb) ? (v.livsforloeb as unknown[]) : [];
    aktiv = liv.some((l) => {
      const p = obj(l, 'periode');
      return 'gyldigTil' in p && p.gyldigTil === null;
    });
  }

  return {
    cvr_nummer: felt(v, 'cvrNummer'),
    navn: felt(obj(m, 'nyesteNavn'), 'navn'),
    adresse: adresselinje(a),
    co_navn: felt(a, 'conavn') || felt(a, 'coNavn'),
    postnummer: felt(a, 'postnummer'),
    by: felt(a, 'postdistrikt') || felt(a, 'bynavn'),
    kommune: felt(obj(a, 'kommune'), 'kommuneNavn'),
    status,
    aktiv,
    reklamebeskyttet: v?.reklamebeskyttet === true,
  };
}

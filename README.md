# cvrkode

Klient til [cvrkode](https://cvrkode.dk) til JavaScript og TypeScript — danske CVR-data i jeres eget system gennem en enkel API.

Virksomheder, produktionsenheder, regnskaber, ejere, datterselskaber, roller, ansatte og målgruppesøgning. Alle data i alle abonnementer. Ingen afhængigheder.

```bash
npm install cvrkode
```

Kræver Node.js 18 eller nyere (eller Deno/Bun). Typerne følger med.

## Kom i gang

Opret en konto på [cvrkode.dk](https://cvrkode.dk/tilmeld.php), og lav en API-nøgle på profilsiden.

```js
import { Cvrkode, kort } from 'cvrkode';

const cvr = new Cvrkode({ noegle: process.env.CVRKODE_NOEGLE });

const liste = await cvr.virksomhed('36455071');   // mellemrum og «DK» foran er i orden
if (liste.length === 0) throw new Error('Registret kender ikke nummeret.');

const v = kort(liste[0]);
console.log(v.navn);        // Rishah ApS
console.log(v.adresse);     // Østerbrogade 226, 1. tv
console.log(v.postnummer);  // 2100
console.log(v.by);          // København Ø
console.log(v.aktiv);       // true, hvis virksomheden ikke er ophørt, under konkurs el.lign.
```

`kort()` er en genvej til de felter, de fleste har brug for. Hele svaret står i `liste[0]` i Erhvervsstyrelsens eget format.

## Alle kald

| Metode | Kald |
|---|---|
| `testApiKey()` | Prøv nøglen. Tæller ikke som et opslag. |
| `virksomhed(cvr)` | Op til 10 CVR-numre, som tekst, tal eller liste. |
| `soegNavn('Rishah')` | Alle ord skal passe. Højst 25. |
| `produktionsenhed(p)` | Op til 10 P-numre. |
| `produktionsenhedPaaAdresse('Nybrovej 410 2800')` | Vejnavn, husnummer og postnummer. |
| `regnskab(cvr, { dato, omgjort })` | Regnskaber med dokumenter. |
| `ejere(cvr)` | Legale ejere op gennem kæden, højst fem led. |
| `datterselskaber(cvr)` | Ejede virksomheder ned gennem kæden. |
| `roller(cvr, { kunAktive })` | Direktion, bestyrelse, stiftere, revisor m.fl. |
| `ansatte(cvr)` | Ansatte og årsværk pr. måned, kvartal og år. |
| `soeg(filter)` | Målgruppesøgning. |

Felterne og svarene er beskrevet i [dokumentationen](https://cvrkode.dk/dokumentation.php).

### Målgruppesøgning

```js
const filter = {
  hovedbranchekoder: ['620100', '620200'],
  postnumre: [8000, 8200],
  reklamebeskyttet: false,
  limit: 100,
};
let side = await cvr.soeg(filter);
// Næste side (pagination_token er null, når der ikke er flere):
side = await cvr.soeg({ ...filter, pagination_token: side.pagination_token });
```

**Reklamebeskyttelse:** Står `reklamebeskyttet` til `true`, har virksomheden frabedt sig henvendelser med henblik på direkte markedsføring. Det er ulovligt at se bort fra det.

## Fejl

Et kald, der ikke lykkes, kaster `CvrkodeFejl` med en fast `fejlkode`:

```js
import { CvrkodeFejl } from 'cvrkode';

try {
  await cvr.virksomhed(nummer);
} catch (e) {
  if (e instanceof CvrkodeFejl && e.erMidlertidig) {
    // for_mange_kald, registret_svarer_ikke, forbindelse eller intern_fejl: prøv igen om lidt
  } else if (e instanceof CvrkodeFejl && e.fejlkode === 'noegle_ugyldig') {
    // nøglen er ukendt eller tilbagekaldt
  } else {
    throw e;
  }
}
```

Et forkert CVR-nummer (ikke 8 cifre) eller en adresse uden https giver `TypeError`, før noget sendes.

Grænsen er 10 kald i sekundet pr. nøgle. Rammer klienten den, venter den selv og prøver én gang til (`forsoegVed429: 0` slår det fra).

## Sikkerhed

- Nøglen hører hjemme på jeres server. Brug ikke pakken i en browser eller en app, hvor nøglen kan ses.
- Klienten sender kun nøglen over https og følger aldrig en omdirigering.
- cvrkode gemmer ikke de numre, navne og adresser, I slår op — kun antallet af opslag.

## Prøver

Prøverne kører mod en falsk cvrkode, der følger dokumentationen: alle kald, alle fejlkoder, grænsen pr. sekund og et register, der ikke svarer. Den kræver kun Python 3.

```bash
python3 proeve/server.py 8090 &
npm install
npm test
```

## Ændringer

- **1.0.1** — Udgives nu direkte fra GitHub med npm's oprindelsesbevis, så I kan se, at pakken er bygget fra koden i [cvrkode/cvrkode-js](https://github.com/cvrkode/cvrkode-js). Ingen ændringer i kaldene.
- **1.0.0** — Første udgave.

## Licens

MIT. Udgivet af Rishah ApS, CVR 36455071, under navnet cvrkode. Spørgsmål: support@cvrkode.dk.

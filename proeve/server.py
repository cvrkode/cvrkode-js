"""Falsk cvrkode til proeverne af klientpakkerne.

Folger dokumentationen paa cvrkode.dk: samme stier, samme felter, samme
fejlformat {"ok": false, "fejl": ..., "besked": ...}, 429 med Retry-After.

Noegler:
  cvr_test_gyldig   virker
  cvr_test_mail     403 email_ubekraeftet
  cvr_test_travl    hvert andet kald giver 429 (Retry-After: 1), det naeste virker
Alt andet giver 401 noegle_ugyldig.

CVR 99999999 giver 503 registret_svarer_ikke.
GET /_sidste (uden noegle) giver den sidste forespoergsel, saa proeverne kan se,
hvad klienten sendte. GET /_antal giver antal forespoergsler i alt.
"""
import json
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs

RISHAH = {
    "cvrNummer": 36455071,
    "reklamebeskyttet": False,
    "virksomhedMetadata": {
        "nyesteNavn": {"navn": "Rishah ApS"},
        "sammensatStatus": "NORMAL",
        "nyesteBeliggenhedsadresse": {
            "vejnavn": "Østerbrogade", "husnummerFra": 226, "etage": "1", "sidedoer": "tv",
            "postnummer": 2100, "postdistrikt": "København Ø", "kommune": {"kommuneNavn": "KØBENHAVN"},
        },
    },
    "livsforloeb": [{"periode": {"gyldigFra": "2014-12-01", "gyldigTil": None}}],
}

tilstand = {"sidste": None, "antal": 0, "travl": 0}


def fejl(h, status, kode, besked, ekstra=None):
    h.send_response(status)
    h.send_header("Content-Type", "application/json; charset=utf-8")
    for k, v in (ekstra or {}).items():
        h.send_header(k, v)
    krop = json.dumps({"ok": False, "fejl": kode, "besked": besked}).encode()
    h.send_header("Content-Length", str(len(krop)))
    h.end_headers()
    h.wfile.write(krop)


def svar(h, data):
    krop = json.dumps(data, ensure_ascii=False).encode()
    h.send_response(200)
    h.send_header("Content-Type", "application/json; charset=utf-8")
    h.send_header("Content-Length", str(len(krop)))
    h.end_headers()
    h.wfile.write(krop)


def numre(vaerdi, cifre):
    liste = [n.strip() for n in vaerdi.split(",")]
    if not 1 <= len(liste) <= 10 or not all(re.fullmatch(r"\d{%d}" % cifre, n) for n in liste):
        return None
    return liste


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        tilstand["antal"] += 1
        fejl(self, 405, "metode_ikke_tilladt", "Kun GET.")

    def do_GET(self):
        u = urlsplit(self.path)
        if u.path == "/_sidste":
            return svar(self, tilstand["sidste"])
        if u.path == "/_antal":
            return svar(self, {"antal": tilstand["antal"]})

        tilstand["antal"] += 1
        q = {k: v[-1] for k, v in parse_qs(u.query, keep_blank_values=True).items()}
        tilstand["sidste"] = {"sti": u.path, "felter": q,
                              "accept": self.headers.get("Accept"), "agent": self.headers.get("User-Agent")}

        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return fejl(self, 401, "noegle_mangler", "Headeren Authorization: Bearer mangler.")
        noegle = auth[7:]
        if noegle == "cvr_test_mail":
            return fejl(self, 403, "email_ubekraeftet", "Ejerens mailadresse er ikke bekræftet.")
        if noegle == "cvr_test_travl":
            tilstand["travl"] += 1
            if tilstand["travl"] % 2 == 1:
                return fejl(self, 429, "for_mange_kald", "For mange kald.", {"Retry-After": "1"})
        elif noegle != "cvr_test_gyldig":
            return fejl(self, 401, "noegle_ugyldig", "Nøglen er ukendt.")

        p = u.path
        if p == "/api/test/apikey":
            return svar(self, {"user_id": "42"})

        if p == "/api/cvr/virksomhed":
            if "cvr_nummer" in q:
                l = numre(q["cvr_nummer"], 8)
                if l is None:
                    return fejl(self, 400, "ugyldig_forespoergsel", "cvr_nummer skal være 8 cifre.")
                if "99999999" in l:
                    return fejl(self, 503, "registret_svarer_ikke", "Registret svarer ikke.")
                return svar(self, [RISHAH for n in l if n == "36455071"])
            if q.get("navn"):
                return svar(self, [RISHAH] if "rishah" in q["navn"].lower() else [])
            return fejl(self, 400, "ugyldig_forespoergsel", "cvr_nummer eller navn mangler.")

        if p == "/api/cvr/produktionsenhed":
            if "p_nummer" in q:
                if numre(q["p_nummer"], 10) is None:
                    return fejl(self, 400, "ugyldig_forespoergsel", "p_nummer skal være 10 cifre.")
                return svar(self, [{"pNummer": int(n)} for n in q["p_nummer"].split(",")])
            if q.get("adresse"):
                return svar(self, [{"pNummer": 1004862579}])
            return fejl(self, 400, "ugyldig_forespoergsel", "p_nummer eller adresse mangler.")

        if p in ("/api/cvr/regnskab", "/api/virksomhed/ejere", "/api/virksomhed/datterselskaber",
                 "/api/virksomhed/roller", "/api/virksomhed/ansatte"):
            if "enhedsnummer" not in q and (numre(q.get("cvr_nummer", ""), 8) or [None, None])[1:] != []:
                return fejl(self, 400, "ugyldig_forespoergsel", "cvr_nummer skal være 8 cifre.")
            return svar(self, [{"cvr_nummer": int(q.get("cvr_nummer", "0") or 0), "kald": p}])

        if p == "/api/virksomhed/soeg":
            return svar(self, {"pagination_token": None, "virksomheder": [
                {"cvr_nummer": 36455071, "navn": "Rishah ApS", "reklamebeskyttet": False}]})

        return fejl(self, 404, "ikke_fundet", "Ukendt sti.")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8090
    ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()

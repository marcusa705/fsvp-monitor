#!/usr/bin/env python3
"""FDA import entry history -> Vettly (Supabase).

Reads FDA's monthly "Shipment-Details-YYYY-MM.zip" files from
https://datadashboard.fda.gov/oii/cd/imports-shipment-details.htm and keeps only the
lines for VICS suppliers.

- Streams each file with HTTP range requests and decompresses on the fly; a file is
  never held whole in memory or on disk, and never loaded into Postgres.
- Keeps a line when its Manufacturer FEI is on file for a supplier (match_type "fei").
- Separately keeps lines whose manufacturer name looks like a supplier but whose FEI is
  not on file (match_type "name"); these become review candidates, never auto-attached.
- Idempotent: lines are upserted on Shipment ID. A file is skipped when its ETag and
  size are unchanged and it has already been scanned for every current FEI/supplier;
  FEIs added later get the old files rescanned for those keys only.
- Downloads one file at a time with a descriptive User-Agent.

Runs in GitHub Actions (.github/workflows/import-history.yml). Writes go through the
Supabase function import-history-ingest, authenticated with the workflow's OIDC token.
Standard library only.
"""
import csv, datetime, io, json, os, re, sys, time, unicodedata, urllib.request, zlib

BASE = "https://datadashboard.fda.gov/content/sdata/"
UA = "VICS-Foods-Vettly-FSVP-import-history/1.0 (supplier monitoring; github.com/marcusa705/fsvp-monitor)"
INGEST_URL = os.environ.get("INGEST_URL", "https://djwcwobvvjjspnegzasn.supabase.co/functions/v1/import-history-ingest")
AUDIENCE = "vettly-import-history"
FROM_MONTH = os.environ.get("FROM_MONTH") or "2021-10"       # fiscal 2022 onward
ONLY_MONTHS = [m for m in (os.environ.get("ONLY_MONTHS") or "").split(",") if m]
MAX_FILES = int(os.environ.get("MAX_FILES") or 0)              # 0 = no limit
TIME_BUDGET = int(os.environ.get("TIME_BUDGET_MIN") or 300) * 60
DRY_RUN = os.environ.get("DRY_RUN") == "1"
T0 = time.time()

COLS = ["shipment_id", "arrival_raw", "submission", "port_district", "country_of_origin", "product_code",
        "product_description", "manufacturer_fei", "manufacturer_name", "manufacturer_line1", "manufacturer_line2",
        "manufacturer_city", "manufacturer_country", "filer_fei", "filer_name", "filer_line1", "filer_line2",
        "filer_city", "filer_state", "filer_county", "filer_zip", "filer_country", "final_disposition",
        "final_disposition_at"]
EXPECTED_HEADER = ["Entry/DOC/Line", "Arrival Date", "Submission Date", "Port of Entry Distrct Abrvtn",
                   "Country Of Origin", "Product Code", "Product Code Description", "Manufacturer FEI Number",
                   "Manufacturer Legal Name", "Manufacturer Line1 Address", "Manufacturer Line2 Address",
                   "Manufacturer City Name", "Manufacturer ISO Country Code", "Filer FEI Number", "Filer Legal Name",
                   "Filer Line1 Address", "Filer Line2 Address", "Filer City Name", "Filer State Code",
                   "Filer County Code", "Filer Zip Code", "Filer ISO Country Code",
                   "Final Disposition Activity Description", "Final Disposition Activity Date"]


def log(*a):
    print(f"[{time.time() - T0:7.0f}s]", *a, flush=True)


# ---------- talking to FDA ----------
def http(url, method="GET", headers=None, timeout=120):
    h = {"User-Agent": UA}
    h.update(headers or {})
    for attempt in range(5):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, method=method, headers=h), timeout=timeout)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise
            err = e
        except Exception as e:  # network hiccup
            err = e
        time.sleep(10 * (attempt + 1))
    raise err


def get_range(url, start, end):
    with http(url, headers={"Range": f"bytes={start}-{end}"}) as r:
        return r.read()


def zip_members(url, size):
    """Read the zip's central directory (zip64-aware) using range requests."""
    tail_len = min(size, 1 << 16)
    tail = get_range(url, size - tail_len, size - 1)
    e = tail.rfind(b"PK\x05\x06")
    if e < 0:
        raise RuntimeError("zip end record not found")
    n = int.from_bytes(tail[e + 10:e + 12], "little")
    cd_size = int.from_bytes(tail[e + 12:e + 16], "little")
    cd_off = int.from_bytes(tail[e + 16:e + 20], "little")
    if cd_off == 0xFFFFFFFF or n == 0xFFFF:
        z = tail.rfind(b"PK\x06\x06")
        n = int.from_bytes(tail[z + 32:z + 40], "little")
        cd_size = int.from_bytes(tail[z + 40:z + 48], "little")
        cd_off = int.from_bytes(tail[z + 48:z + 56], "little")
    cd = get_range(url, cd_off, cd_off + cd_size - 1)
    out, p = [], 0
    for _ in range(n):
        method = int.from_bytes(cd[p + 10:p + 12], "little")
        csize = int.from_bytes(cd[p + 20:p + 24], "little")
        usize = int.from_bytes(cd[p + 24:p + 28], "little")
        nl, xl, cl = (int.from_bytes(cd[p + o:p + o + 2], "little") for o in (28, 30, 32))
        off = int.from_bytes(cd[p + 42:p + 46], "little")
        name = cd[p + 46:p + 46 + nl].decode("cp437")
        extra = cd[p + 46 + nl:p + 46 + nl + xl]
        q = 0
        while q + 4 <= len(extra):  # zip64 extended info
            tag, ln = int.from_bytes(extra[q:q + 2], "little"), int.from_bytes(extra[q + 2:q + 4], "little")
            if tag == 1:
                vals, r = extra[q + 4:q + 4 + ln], 0
                if usize == 0xFFFFFFFF: usize = int.from_bytes(vals[r:r + 8], "little"); r += 8
                if csize == 0xFFFFFFFF: csize = int.from_bytes(vals[r:r + 8], "little"); r += 8
                if off == 0xFFFFFFFF: off = int.from_bytes(vals[r:r + 8], "little"); r += 8
            q += 4 + ln
        out.append({"name": name, "method": method, "csize": csize, "usize": usize, "off": off})
        p += 46 + nl + xl + cl
    return out


def member_chunks(url, m):
    """Yield decompressed bytes of one zip member, streamed."""
    hdr = get_range(url, m["off"], m["off"] + 29)
    start = m["off"] + 30 + int.from_bytes(hdr[26:28], "little") + int.from_bytes(hdr[28:30], "little")
    if m["method"] not in (0, 8, 9):
        raise RuntimeError(f"unsupported compression {m['method']} in {m['name']}")
    if m["method"] == 9:  # Deflate64: FDA zipped some files this way (e.g. 2025-03, week 10)
        import inflate64
        class _D64:
            def __init__(self): self.i = inflate64.Inflater()
            def decompress(self, b): return self.i.inflate(b)
            def flush(self): return b""
        d = _D64()
    else:
        d = zlib.decompressobj(-15) if m["method"] == 8 else None
    with http(url, headers={"Range": f"bytes={start}-{start + m['csize'] - 1}"}, timeout=300) as r:
        while True:
            buf = r.read(1 << 20)
            if not buf:
                break
            yield d.decompress(buf) if d else buf
        if d:
            yield d.flush()


# ---------- talking to Vettly ----------
_tok = {"v": None, "at": 0}


def oidc_token():
    if _tok["v"] and time.time() - _tok["at"] < 240:
        return _tok["v"]
    url = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + f"&audience={AUDIENCE}"
    req = urllib.request.Request(url, headers={"Authorization": "bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
    with urllib.request.urlopen(req, timeout=30) as r:
        _tok.update(v=json.load(r)["value"], at=time.time())
    return _tok["v"]


def vettly(op, **body):
    if DRY_RUN and op != "config":
        return {}
    data = json.dumps({"op": op, **body}, default=str).encode()
    for attempt in range(8):  # ~6 min of patience if Vettly's database is briefly busy
        req = urllib.request.Request(INGEST_URL, data=data, method="POST", headers={
            "Content-Type": "application/json", "Authorization": "Bearer " + oidc_token(), "User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")[:500]
            if e.code in (400, 401, 403):
                raise RuntimeError(f"Vettly {op}: HTTP {e.code} {msg}")
            err = RuntimeError(f"Vettly {op}: HTTP {e.code} {msg}")
        except Exception as e:
            err = e
        if attempt < 7:
            time.sleep(min(90, 10 * 2 ** attempt / 2))
    raise err


# ---------- matching ----------
NOISE = set("""LTD LTDA INC LLC SA SAC SARL SRL SPA AG GMBH BV NV CV PLC PTE PVT PRIVATE PUBLIC CO CORP CORPORATION
COMPANY LIMITED LDA GROUP THE AND DE DA DO DOS DAS DEL LA LAS LOS EL LE ET E Y OF FILHOS KONINKLIJKE COMERCIO COM
IND INDUSTRIA INDUSTRIAL INDUSTRIES INDUSTRY PRODUTOS PRODUCTOS PRODUCTS ALIMENTOS ALIMENTARES ALIMENTICIA
ALIMENTICIOS FOOD FOODS EXPORT EXPORTS EXPORTADORA EXPORTACAO IMPORT IMPORTS TRADING INTERNATIONAL INTL INT
AGRICOLA AGRO AGROINDUSTRIA AGROINDUSTRIAS AGROINDUSTRIAL PLANT FACTORY ENTERPRISE ENTERPRISES S A EIRELI ME EPP""".split())
ACCENTS = {"A": "AÀÁÂÃÄÅaàáâãäå", "E": "EÈÉÊËeèéêë", "I": "IÌÍÎÏiìíîï", "O": "OÒÓÔÕÖØoòóôõöø",
           "U": "UÙÚÛÜuùúûü", "C": "CÇcç", "N": "NÑnñ", "Y": "YÝyýÿ"}


def plain(s):
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c)).upper()
    return re.sub(r"[^A-Z0-9]+", " ", s).strip()


def signature(name):
    """First two distinctive words of a company name."""
    words = [w for w in plain(re.sub(r"\(.*?\)", " ", name or "")).split() if len(w) > 1 and w not in NOISE]
    return words[:2]


def compatible(a, b):
    if not a or not b or a[0] != b[0]:
        return False
    if len(a) > 1 and len(b) > 1:
        return a[1] == b[1]
    if len(a) == 1 and len(b) == 1:
        return True
    return len(a[0]) >= 5  # one-word match only on a long, distinctive word (MILHAO, BRMILL)


def _fold_table():
    t = bytearray(range(256))
    for i in range(ord("a"), ord("z") + 1):
        t[i] = i - 32
    for base, alts in ACCENTS.items():
        for ch in alts:
            t[ch.encode("cp1252")[0]] = ord(base)
    return bytes(t)


FOLD = _fold_table()  # one fast pass: upper-case and strip accents (cp1252 bytes, same length)


class Matcher:
    def __init__(self, cfg, keys):
        self.fei = {}
        for f in cfg["feis"]:
            if f"fei:{f['fei_number']}" in keys:
                self.fei.setdefault(str(f["fei_number"]), set()).add(f["supplier_id"])
        self.all_feis = {str(f["fei_number"]) for f in cfg["feis"]}
        self.sups = []
        first_words = set()
        for s in cfg["names"]:
            if f"name2:{s['supplier_id']}" not in keys:
                continue
            sigs = [sg for sg in (signature(n) for n in s["names"]) if sg and len(sg[0]) >= 3]
            if not sigs:
                continue
            self.sups.append((s["supplier_id"], sigs, set(s["countries"])))
            first_words.update(sg[0] for sg in sigs)
        alts = [b'"(?:' + b"|".join(re.escape(f.encode()) for f in sorted(self.fei)) + b')"'] if self.fei else []
        if first_words:
            alts.append(rb"\b(?:" + b"|".join(re.escape(w.encode()) for w in sorted(first_words)) + rb")\b")
        self.rx = re.compile(b"|".join(alts)) if alts else None

    def name_supplier(self, name, country):
        sig = signature(name)
        if not sig:
            return None
        for sid, sigs, countries in self.sups:
            if countries and country not in countries:
                continue
            for sg in sigs:
                # Country unknown for this supplier: only an exact name signature counts.
                if (compatible(sig, sg) if countries else sig == sg):
                    return sid
        return None


def to_date(s):
    try:
        d = datetime.date(int(s[0:4]), int(s[5:7]), int(s[8:10]))
        return d.isoformat() if 1990 <= d.year <= datetime.date.today().year + 1 else None
    except Exception:
        return None


def to_ts(s):
    try:
        return datetime.datetime.strptime(s.strip(), "%Y/%m/%d %H:%M:%S").isoformat()
    except Exception:
        return None


def to_int(s):
    s = (s or "").strip()
    return int(s) if s.isdigit() else None


def row_obj(c, match_type, sup, file_name, member):
    r = dict(zip(COLS, c))
    return {
        "shipment_id": r["shipment_id"], "entry_number": r["shipment_id"].split("/")[0],
        "arrival_raw": r["arrival_raw"], "arrival_date": to_date(r["arrival_raw"]), "submission_date": to_date(r["submission"]),
        "port_district": r["port_district"], "country_of_origin": r["country_of_origin"], "product_code": r["product_code"],
        "product_description": r["product_description"], "manufacturer_fei": to_int(r["manufacturer_fei"]),
        "manufacturer_name": r["manufacturer_name"], "manufacturer_line1": r["manufacturer_line1"],
        "manufacturer_line2": r["manufacturer_line2"], "manufacturer_city": r["manufacturer_city"],
        "manufacturer_country": r["manufacturer_country"], "filer_fei": to_int(r["filer_fei"]), "filer_name": r["filer_name"],
        "filer_line1": r["filer_line1"], "filer_line2": r["filer_line2"], "filer_city": r["filer_city"],
        "filer_state": r["filer_state"], "filer_county": r["filer_county"], "filer_zip": r["filer_zip"],
        "filer_country": r["filer_country"], "final_disposition": r["final_disposition"],
        "final_disposition_at": to_ts(r["final_disposition_at"]), "match_type": match_type,
        "name_match_supplier_id": sup, "source_file": file_name, "source_member": member,
    }


def parse_line(line):
    t = line.decode("cp1252", errors="replace")
    c = t[1:-1].split('","') if t.startswith('"') and t.endswith('"') else None
    if c is None or len(c) != 24:
        c = next(csv.reader([t]))
    return c


DIR_KEY = "dir:v2"  # coverage key for the FDA firm directory (fda_firms). v2: each shipment line counted once per file
PROD_KEY = "prod:v2"  # coverage key for the product index (fda_firm_products), for Product discovery. v2: as DIR_KEY
REF_KEY = "ref:v1"  # coverage key for refused lines by manufacturer FEI (fda_refused_lines), for the FDA record tag


def dir_add(block, agg, prod=None, ref=None, seen=None):
    """Tally every food manufacturer FEI in a block of complete lines (industry codes 02-52 and 54 = foods and
    dietary supplements; 53 cosmetics and everything from 55 on are skipped). With ref, also collect every refused
    line (any product) under its manufacturer FEI: shipment id -> (fei, refusal date, disposition).
    FDA's files can repeat a line, so with seen each Shipment ID is tallied once per file (as the stored import lines are)."""
    for line in block.split(b"\n"):
        if len(line) < 40:
            continue
        c = line.split(b'","', 13)
        if len(c) < 14:
            continue
        if ref is not None and b'","Refuse' in line:
            tail = c[13].rstrip(b"\r").rstrip(b'"').rsplit(b'","', 2)
            if len(tail) == 3 and tail[1].startswith(b"Refuse") and c[7].isdigit():
                ref[c[0].lstrip(b'"')] = (c[7], tail[2][:10], tail[1])
        pc = c[5][:2]
        if not (pc.isdigit() and b"02" <= pc <= b"54") or pc == b"53":
            continue
        fei = c[7]
        if not fei.isdigit():
            continue
        if seen is not None:
            sid = hash(c[0].lstrip(b'"'))  # an int keeps the set small (files have up to ~15M lines)
            if sid in seen:
                continue
            seen.add(sid)
        day = c[2][:10]  # submission date: always filled and sane (arrival dates can be 1900 or 2036)
        if prod is not None:
            k = (fei, c[5])
            p = prod.get(k)
            if p is None:
                prod[k] = [c[6], 1, day, day]
            else:
                p[1] += 1
                if day < p[2]: p[2] = day
                if day > p[3]: p[3] = day; p[0] = c[6]
        if agg is None:
            continue
        a = agg.get(fei)
        if a is None:
            agg[fei] = [c[8], c[9], c[10], c[11], c[12], day, day, 1, c[6]]
        else:
            a[7] += 1
            if day < a[5]:
                a[5] = day
            if day >= a[6]:
                a[6] = day; a[0] = c[8]; a[1] = c[9]; a[2] = c[10]; a[3] = c[11]; a[4] = c[12]; a[8] = c[6]


def dir_send(month, agg):
    dec = lambda b: b.decode("cp1252", errors="replace").strip() or None
    day = lambda b: b.decode().replace("/", "-")
    rows = [{"fei": int(k), "name": dec(a[0]) or "(no name)", "line1": dec(a[1]), "line2": dec(a[2]), "city": dec(a[3]),
             "country": dec(a[4]), "first": day(a[5]), "last": day(a[6]), "lines": a[7], "product": dec(a[8])} for k, a in agg.items()]
    for i in range(0, len(rows), 2000):
        vettly("firms", month=month, rows=rows[i:i + 2000])
    return len(rows)


def prod_send(month, prod):
    dec = lambda b: b.decode("cp1252", errors="replace").strip()
    day = lambda b: b.decode().replace("/", "-")
    rows = [{"fei": int(fei), "code": code.decode(), "desc": dec(p[0]), "lines": p[1], "first": day(p[2]), "last": day(p[3])} for (fei, code), p in prod.items()]
    for i in range(0, len(rows), 3000):
        vettly("products", month=month, rows=rows[i:i + 3000])
    return len(rows)


def ref_send(month, ref):
    dec = lambda b: b.decode("cp1252", errors="replace").strip()
    rows = [{"id": dec(k), "fei": int(v[0]), "on": to_date(v[1].decode().replace("/", "-")) or "", "disp": dec(v[2])} for k, v in ref.items()]
    vettly("refused", month=month, rows=rows)  # one call: the month is replaced as a whole
    return len(rows)


def scan_file(month, head, matcher, keys):
    file_name = f"Shipment-Details-{month}.zip"
    url = BASE + file_name
    t0 = time.time()
    vettly("file_start", file=file_name, etag=head["etag"], size=head["size"], last_modified=head["last_modified"],
           runner=os.environ.get("GITHUB_RUN_ID"))
    scanned, kept, batch, counts = 0, 0, [], {}
    want_dir, want_prod, want_ref = DIR_KEY in keys, PROD_KEY in keys, REF_KEY in keys
    agg = {} if want_dir else None
    prod = {} if want_prod else None
    seen_ids = set()  # Shipment IDs already tallied in this file
    ref = {} if want_ref else None

    def flush():
        nonlocal batch
        if batch:
            # FDA's files can list the same shipment line twice; one upsert can't touch a row twice, so keep the last copy.
            vettly("lines", file=file_name, rows=list({r["shipment_id"]: r for r in batch}.values()))
            batch = []

    for m in zip_members(url, head["size"]):
        if not m["name"].lower().endswith(".csv"):
            continue
        carry, header_checked = b"", False
        for chunk in member_chunks(url, m):
            buf = carry + chunk
            cut = buf.rfind(b"\n")
            if cut < 0:
                carry = buf
                continue
            block, carry = buf[:cut + 1], buf[cut + 1:]
            if not header_checked:
                first = block[:block.find(b"\n")].rstrip(b"\r")
                hdr = parse_line(first)
                if hdr != EXPECTED_HEADER:
                    raise RuntimeError(f"{m['name']}: unexpected header {hdr}")
                header_checked = True
                scanned -= 1
            scanned += block.count(b"\n")
            if want_dir or want_prod or want_ref:
                dir_add(block, agg, prod, ref, seen_ids)
            if not matcher.rx:
                continue
            seen = set()
            folded = block.translate(FOLD)  # same byte positions as block
            for mt in matcher.rx.finditer(folded):
                s = block.rfind(b"\n", 0, mt.start()) + 1
                if s in seen:
                    continue
                seen.add(s)
                e = block.find(b"\n", mt.end())
                c = parse_line(block[s:e].rstrip(b"\r"))
                if len(c) != 24 or c[0] == "Entry/DOC/Line":
                    continue
                fei = c[7].strip()
                if fei in matcher.fei:
                    batch.append(row_obj(c, "fei", None, file_name, m["name"]))
                elif fei not in matcher.all_feis and matcher.sups:
                    sid = matcher.name_supplier(c[8], c[12].strip().upper())
                    if not sid:
                        continue
                    batch.append(row_obj(c, "name", sid, file_name, m["name"]))
                else:
                    continue
                kept += 1
                counts[batch[-1]["match_type"]] = counts.get(batch[-1]["match_type"], 0) + 1
                if len(batch) >= 1000:
                    flush()
        if carry.strip():
            scanned += 1
            if want_dir or want_prod or want_ref:
                dir_add(carry + b"\n", agg, prod, ref, seen_ids)
    flush()
    if want_dir:
        counts["firms"] = dir_send(month, agg)
    if want_prod:
        counts["products"] = prod_send(month, prod)
    if want_ref:
        counts["refused"] = ref_send(month, ref)
    secs = round(time.time() - t0, 1)
    vettly("file_done", file=file_name, etag=head["etag"], rows_scanned=scanned, rows_kept=kept, seconds=secs, keys=sorted(keys))
    log(f"{file_name}: scanned {scanned:,} rows, kept {kept} {counts} in {secs}s")


def head_file(month):
    try:
        with http(BASE + f"Shipment-Details-{month}.zip", method="HEAD") as r:
            lm = r.headers.get("Last-Modified")
            return {"etag": (r.headers.get("ETag") or "").strip('"') or f"lm:{lm}", "size": int(r.headers["Content-Length"]),
                    "last_modified": datetime.datetime.strptime(lm, "%a, %d %b %Y %H:%M:%S GMT").isoformat() + "Z" if lm else None}
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def months():
    y, m = map(int, FROM_MONTH.split("-"))
    today = datetime.date.today()
    while (y, m) <= (today.year, today.month):
        yield f"{y}-{m:02d}"
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def more_to_do():
    """Tell the workflow to queue the next run straight away (the time budget ran out with files left)."""
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a") as f:
            f.write("more=1\n")


def main():
    cfg = vettly("config", runner=os.environ.get("GITHUB_RUN_ID"))
    all_keys = {f"fei:{f['fei_number']}" for f in cfg["feis"]} | {f"name2:{s['supplier_id']}" for s in cfg["names"]} | {DIR_KEY, PROD_KEY, REF_KEY}
    log(f"{len({f['fei_number'] for f in cfg['feis']})} FEIs, {len(cfg['names'])} suppliers to match")
    files = {f["file_name"]: f for f in cfg["files"]}
    done, failed = 0, []
    for month in (ONLY_MONTHS or list(months())):
        if time.time() - T0 > TIME_BUDGET or (MAX_FILES and done >= MAX_FILES):
            log("stopping here (time or file limit); the next run continues")
            more_to_do()
            break
        head = head_file(month)
        if not head:
            log(f"{month}: not posted yet")
            continue
        name = f"Shipment-Details-{month}.zip"
        if done or failed:
            # Another load may be running alongside (manual extra loads): re-read what's already done before each file,
            # so the same month isn't loaded twice.
            fresh = vettly("config")
            cfg["coverage"], files = fresh["coverage"], {f["file_name"]: f for f in fresh["files"]}
        prev = files.get(name)
        same = prev and prev["status"] == "done" and prev["etag"] == head["etag"] and prev["size_bytes"] == head["size"]
        need = all_keys - set(cfg["coverage"].get(f"{name}|{head['etag']}", [])) if same else all_keys
        if not need:
            continue
        log(f"{name}: {'rescanning for ' + str(len(need)) + ' new keys' if same else 'new or changed, full scan'} ({head['size'] / 1e6:.0f} MB)")
        try:
            scan_file(month, head, Matcher(cfg, need), need)
        except Exception as e:
            log(f"{name}: FAILED {e}")
            vettly("file_error", file=name, error=str(e))
            failed.append(name)
            continue
        done += 1
    log(f"finished: {done} file(s) processed" + (f", {len(failed)} failed: {', '.join(failed)}" if failed else ""))
    # A failed file is retried by the next run and shown on Admin > System, so the GitHub run itself never fails.


if __name__ == "__main__":
    # Never fail the GitHub run: anything that goes wrong (FDA site or Vettly briefly unreachable) is logged, any file
    # it was working on is marked failed in Vettly (Admin > System), and the next scheduled run tries again.
    try:
        main()
    except Exception as e:
        log(f"run stopped early: {e!r}; the next scheduled run tries again")

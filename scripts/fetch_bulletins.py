"""Fetch the two public bulletins. No third-party runtime dependencies."""
import hashlib
import html
import http.client
import json
import re
import struct
import subprocess
import sys
import urllib.request
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit

ROOT = Path(__file__).resolve().parents[1]
JST = timezone(timedelta(hours=9))
JAN = "https://data.nadare.jp/"
NISEKO = "https://niseko.nadare.info/"
ARCHIVE = JAN + "avalanche_informations?locale=en"
API = NISEKO + "wp-json/wp/v2/posts?per_page=7"
ZONES = {"ALP": "Alpine", "TL": "Treeline", "BTL": "Below Treeline"}
RATINGS = ["No rating", "Low", "Moderate", "Considerable", "High", "Extreme"]
GLOSSARY = {"ふきだまり": "wind drift / wind-deposited snow", "雪庇": "cornice",
            "弱層": "weak layer", "沢": "gully / creek", "見込み": "expected / anticipated",
            "森林限界": "treeline", "森林帯": "forested zone",
            "山麓": "mountain base (often rendered as Moiwa base)"}


def allowed(url):
    u = urlsplit(url)
    return u.scheme == "https" and u.netloc in ("data.nadare.jp", "niseko.nadare.info")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch(url, hops=4):
    if not allowed(url) or hops < 0:
        raise ValueError("Invalid source or redirect")
    # Inspect redirects before following, including on the curl TLS fallback.
    try:
        with urllib.request.build_opener(NoRedirect).open(url, timeout=16) as r:
            return r.read()
    except (OSError, http.client.HTTPException):
        result = subprocess.run(
            ["curl", "-q", "-fsSL", "--max-redirs", "0", "--proto", "=https",
             "--retry", "1", "--max-time", "25", "-w", "\n%{redirect_url}", url],
            capture_output=True)
        body, _, location = result.stdout.rpartition(b"\n")
        if result.returncode == 47 and location:
            return fetch(location.decode(), hops - 1)
        result.check_returncode()
        return body


def page(url):
    return fetch(url).decode("utf-8")


class Markup(HTMLParser):
    """Flat document order for headings, text blocks and inline assets."""
    def __init__(self, source):
        super().__init__()
        self.events = []
        self.pending = []
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("tr", "a", "meta", "img"):
            self.events.append((tag, a))
        if tag in ("td", "title", "span", "h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "blockquote") or (
                tag == "div" and "whitespace-pre-line" in a.get("class", "")):
            self.pending.append((tag, []))
        if tag == "br":
            self.handle_data("\n")

    def handle_data(self, data):
        for _, chunks in self.pending:
            chunks.append(data)

    def handle_endtag(self, tag):
        if self.pending and self.pending[-1][0] == tag:
            _, chunks = self.pending.pop()
            self.events.append((tag, "".join(chunks).strip().replace("\r\n", "\n")))
        if tag in ("tr", "a"):
            self.events.append(("/" + tag, None))


def archive_rows(source):
    rows = {}
    ident = area = None
    images = []
    for tag, val in Markup(source).events:
        if tag == "tr":
            area, images, ident = False, [], None
        elif tag == "a":
            match = re.fullmatch(r"/avalanche_informations/(\d+)(?:\?.*)?", val.get("href", ""))
            if match:
                ident = match[1]
        elif tag == "td" and val == "SW Hokkaido":
            area = True
        elif tag == "img" and ident:
            images.append(val.get("alt"))
        elif tag == "/tr" and area and ident:
            rows[ident] = images if len(images) == 3 else [None] * 3
            ident = None
    return rows


def home_id(source):
    current = None
    for tag, v in Markup(source).events:
        if tag == "a":
            current = re.match(r"/avalanche_informations/(\d+)", v.get("href", ""))
            if current and "SW Hokkaido" in v.get("aria-label", ""):
                return current[1]
        if tag == "h2" and v == "SW Hokkaido" and current:
            return current[1]
        if tag == "/a":
            current = None


def png_ratings(raw):
    """Read only the known 900x390 JAN template. Unknown colours stay missing."""
    if raw[:8] != b"\x89PNG\r\n\x1a\n" or struct.unpack(">IIBBBBB", raw[16:29]) not in (
            (900, 390, 8, 6, 0, 0, 0), (900, 390, 8, 2, 0, 0, 0)):
        return [None] * 3
    i, parts, bpp = 8, [], 4 if raw[25] == 6 else 3
    while i < len(raw):
        n = int.from_bytes(raw[i:i+4], "big")
        if raw[i+4:i+8] == b"IDAT":
            parts.append(raw[i+8:i+8+n])
        i += n + 12
    stride = 900*bpp + 1
    buf = zlib.decompress(b"".join(parts))
    prev = bytearray(stride-1)
    result = []
    palette = ["50B848", "FFF200", "F7941E", "ED1C24", "231F20"]
    for y in range(390):
        f = buf[y*stride]
        row = bytearray(buf[y*stride+1:(y+1)*stride])
        for x in range(len(row)):
            a = row[x-bpp] if x >= bpp else 0
            b = prev[x]
            c = prev[x-bpp] if x >= bpp else 0
            if f == 4:
                p = a+b-c
                predictor = min((a, b, c), key=lambda v: abs(p-v))
            else:
                predictor = (0, a, b, (a+b)//2)[f]
            row[x] = (row[x]+predictor) & 255
        prev = row
        if y in (28, 158, 288):
            samples = [row[x*bpp:x*bpp+3] for x in (560, 700, 780)]
            result.append(next((RATINGS[k+1] for k, color in enumerate(palette)
                                if all(max(abs(u-v) for u, v in zip(pixel, bytes.fromhex(color))) <= 12
                                       for pixel in samples)), None))
    return result


def parse_jan(source, ident, ratings):
    events = Markup(source).events
    title = " ".join(v if t == "title" else v.get("content", "") for t, v in events
                     if t == "title" or (t == "meta" and v.get("property") == "og:title"))
    stamp = re.search(r"\d{4}/\d\d/\d\d \d\d:\d\d", title)
    if not stamp or ("h2", "SW Hokkaido") not in events:
        raise ValueError("JAN region or date mismatch")
    published = datetime.strptime(stamp[0], "%Y/%m/%d %H:%M").replace(tzinfo=JST)
    blocks, summary, problems = {}, {}, []
    section = zone = image = advice = None
    for tag, val in events:
        if tag == "h2":
            section = val
        elif section == "SW Hokkaido":
            if tag == "span" and val in ZONES.values():
                zone = next(k for k in ZONES if ZONES[k] == val)
                blocks[zone] = {"confidence": None, "note": ""}
            elif tag == "span" and zone and val in ("Good", "Fair", "Low"):
                blocks[zone]["confidence"] = val
            elif tag == "div" and zone:
                blocks[zone]["note"] = val
            elif tag == "img" and val.get("width") == "900":
                image = urljoin(JAN, val["src"])
        elif section == "Travel and Terrain Advice" and tag == "div":
            advice = val
        elif section == "Avalanche Problem":
            if tag == "h3":
                problems.append(dict(name=val, rose={k: {} for k in ZONES},
                                     likelihood=[], sizes=[], description=""))
            elif tag == "img" and problems:
                src = val.get("src", "")
                problem = problems[-1]
                if m := re.search(r"info2_(alp|tl|btl)_(n|ne|e|se|s|sw|w|nw)_([ab])-", src):
                    problem["rose"][m[1].upper()][m[2].upper()] = m[3]
                if m := re.search(r"info3_graph_(certain|very_likely|likely|possible|unlikely)_on-", src):
                    problem["likelihood"].append(m[1].replace("_", " ").capitalize())
                if m := re.search(r"info4_size_(10|15|20|25|30|35|40)_on-", src):
                    problem["sizes"].append(int(m[1])/10)
            elif tag == "div" and problems:
                problems[-1]["description"] = val
        elif section in ("Avalanche", "Snowpack", "Weather") and tag == "div":
            summary[section] = val
    if set(blocks) != set(ZONES) or advice is None or len(summary) != 3:
        raise ValueError(f"Incomplete JAN structure {ident}")
    if not advice or not all(summary.values()) or any(not v["confidence"] for v in blocks.values()):
        raise ValueError(f"Missing JAN content {ident}")
    if any(not p["likelihood"] or not p["sizes"] or not p["description"] or
           not any(p["rose"].values()) for p in problems):
        raise ValueError(f"Incomplete JAN problem {ident}")
    fallback = None
    for k, zone in enumerate(ZONES):
        rating = ratings[k]
        origin = "archive"
        if rating not in RATINGS:
            if fallback is None and image:
                try:
                    fallback = png_ratings(fetch(image))
                except (ValueError, OSError, subprocess.SubprocessError):
                    fallback = [None] * 3
            rating = fallback[k] if fallback else None
            origin = "png" if rating else None
        blocks[zone].update(rating=rating, rating_source=origin,
                            level=RATINGS.index(rating) if rating in RATINGS[1:] else None)
    return dict(published_jst=published.isoformat(), elevations=blocks, advice=advice,
                problems=problems, summary=summary,
                source_url=f"{JAN}avalanche_informations/{ident}?locale=en")


def match(pattern, source):
    found = re.search(pattern, source, re.I)
    return found[0] if found else None


def observations(en, jp):
    header = en.split("\n")[0]
    stations = re.split(r"(?=\b(?:Moiwa 800\s*m?\b|Hirafu|Annupuri|Mikaeri|Coastal data))", header, flags=re.I)
    moiwa = next((s for s in stations if re.match(r"moiwa 800(?:\s*m|\b)", s, re.I)), "")
    hirafu = next((s for s in stations if s.lower().startswith("hirafu")), "")
    temp = r"[+−-]?\d+(?:\.\d+)?\s*(?:℃|°C)"
    wind = r"\b[NESW]{1,3}\s*\d+(?:\.\d+)?\s*m/s|\b(?:light|strong) winds?\b"
    snow = r"\d+(?:\.\d+)?(?:[-–~]\d+)?\s*cm(?=\s+(?:of powder snow|new snow|snowfall|snow\b))|(?:no|light) snowfall"
    base_snow = match(snow, stations[0])
    jp_snow = match(r"降雪\d+(?:[-–~]\d+)?cm", jp.split("モイワ")[0].split("\n")[0])
    return dict(base_temp=match(temp, stations[0]), base_snow=base_snow or jp_snow,
                moiwa_temp=match(temp, moiwa), moiwa_wind=match(wind, moiwa),
                hirafu_temp=match(temp, hirafu), hirafu_wind=match(wind, hirafu),
                hirafu_snow=match(snow, hirafu), hirafu_elevation=match(r"1000\s*m", hirafu),
                pressure=match(r"\d{3,4}\s*hPa", header),
                coastal_wind=match(r"Coastal data:[^.]*?(?=,\s*\d+\s*hPa)", header))


def wording(jp, en):
    flags = []

    def flag(kind, ja, eng, note):
        if ja and eng:
            flags.append(dict(kind=kind, japanese=ja, english=eng, note=note))

    flag("Polarity", match(r"顕著な降雪[^。]*?はない", jp),
         match(r"there is significant snowfall", en),
         "Japanese ends in a negative. The published English uses affirmative snowfall wording.")
    flag("Quantity", match(r"雪[^。]{0,12}少ない", jp),
         match(r"\b(?:abundant|plentiful) snow\b", en), "少ない indicates a small amount.")
    flag("Timing", match(r"まだ[^。]*?(?:できない|出来ない)", jp), match(r"\bis now possible\b", en),
         "まだ with a negative means not yet.")
    flag("Intensity", match(r"非常に高い", jp), match(r"\bEXTREME\b", en),
         "Japanese 非常に高い ('very high') is rendered in English as EXTREME.")
    for gate, sentence in re.findall(r"(\d+)番([^。]*?見込み)", jp):
        flag("Gate timing", gate + "番" + sentence,
             match(rf"Gate {gate}\b[^.]*\.", en),
             "見込み expresses an expectation. It does not confirm opening.")
    if match(r"降雪\d+cm", jp.split("モイワ")[0]) and not match(r"\d+cm", en.split("Moiwa 800")[0]):
        flag("Base snowfall", match(r"降雪\d+cm", jp.split("モイワ")[0]), en.split("Moiwa 800")[0].strip(),
             "The Japanese base observation includes a snowfall amount absent from the English base line.")
    return flags


def parse_niseko(post):
    title = html.unescape(post["title"]["rendered"])
    if not post["link"].startswith(NISEKO):
        raise ValueError("Unrecognised Niseko post")
    number = re.search(r"(?:第\s*|No\.\s*)(\d+)", title, re.I)
    paragraphs, extra, chart = [], [], None
    for tag, v in Markup(post["content"]["rendered"]).events:
        if tag == "img" and v.get("src", "").startswith(NISEKO + "wp-content/uploads/"):
            chart = chart or v["src"]
        if tag in ("p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote") and v:
            if chart or v.startswith("出典") or v.startswith("この情報はコース外滑走"):
                extra.append(v)
            else:
                paragraphs.append(v)
    content = "\n\n".join(paragraphs)
    if not content and extra:
        content, extra = "\n\n".join(extra), []
    # Some posts include masthead paragraphs and others join the two languages.
    start = re.search(r"(?m)^\s*(?:山麓|モイワ|ニセコ山麓)", content)
    offset = start.start() if start else 0
    body = content[offset:]
    boundary = re.search(r"(?:Moiwa|Mountain|Niseko)\s+base\b|^\s*Base\s*:", body, re.I | re.M)
    if not boundary:
        # Fallback for notices or alternate English headers (e.g. "No report today", opening post)
        boundary = re.search(r"(?m)^\s*(?:[A-Z][A-Za-z0-9,.:;/'\"°℃()\s-]{18,})$", body)
    if boundary:
        jp = body[:boundary.start()].strip()
        en = body[boundary.start():].strip()
    elif re.search(r"[\u3040-\u30ff\u4e00-\u9fff]", body):
        jp, en = body.strip(), ""
    else:
        jp, en = "", body.strip()
    if not jp and not en:
        raise ValueError("Empty Niseko post")
    sentences = re.split(r"(?<=[.!?])\s+", en) if en else []
    gates = [dict(number=int(n), quote=s) for s in sentences for n in re.findall(r"\bGate\s*(\d+)", s, re.I)]
    risks = [s for s in sentences if re.search(
        r"avalanche (?:risk|hazard|danger)|avalanches?\b[^.]*\b(?:likely|possible|occur|high|extreme|dangerous)",
        s, re.I)]
    hazards = [s for s in sentences if re.search(r"\b(stumps?|rocks?|gull(?:ies|y)|creeks?|gates?|trees?|suffocat\w*|colli\w*|bushes|visibility)\b", s, re.I)]
    return dict(title=title, bulletin_number=int(number[1]) if number else None, source_url=post["link"],
                published_jst=datetime.fromisoformat(post["date"]).replace(tzinfo=JST).isoformat(),
                jma_map_url=chart, masthead=content[:offset].strip(), footer="\n\n".join(extra),
                japanese_verbatim=jp, english_verbatim=en, observations=observations(en, jp),
                gates=gates, risks=risks, hazards=hazards, translation_flags=wording(jp, en))


def comparison(day, window):
    jan, local = day["jan"], day["niseko"]
    scope = "JAN covers SW Hokkaido. Niseko describes local conditions. Its narrative has no direct conversion to JAN’s elevation ratings."
    problems = [p["name"] for p in jan["problems"]] if jan else []
    notes = []
    if not jan or not local:
        notes.append("Only one source is present on this date. No paired comparison.")
    else:
        mentioned = [p for p in problems if p.lower() in local["english_verbatim"].lower()]
        if mentioned:
            notes.append("Terms appearing in both reports: " + ", ".join(mentioned) + ".")
        regional_text = " ".join([jan["advice"], *jan["summary"].values(),
                                  *(p["description"] for p in jan["problems"])])
        words = ("wind", "snowfall", "snowpack", "crust", "weak layer", "snowdrifts", "cornices")
        shared = [term for term in words
                  if all(match(r"\b" + term + r"\b", text)
                         for text in (regional_text, local["english_verbatim"]))]
        if shared:
            notes.append("Shared English terms in the reports: " + ", ".join(shared) + ".")
        if not local["risks"]:
            notes.append("No explicit English avalanche risk, hazard or danger phrase matched.")
        else:
            notes.append("JAN separates three elevation bands. Niseko’s quoted wording applies only in its stated context.")
        if local["gates"]:
            notes.append("Numbered gate notices appear in the local report.")
    trend = []
    for date, data in window:
        regional = (data.get("jan") or {}).get("elevations", {})
        obs = (data.get("niseko") or {}).get("observations", {})
        trend.append(dict(date=date, levels=[regional.get(k, {}).get("level") for k in ZONES],
                          confidence=[regional.get(k, {}).get("confidence") for k in ZONES],
                          **{k: obs.get(k) for k in ("pressure", "base_snow", "moiwa_wind")}))
    first, last = trend[0], trend[-1]

    def delta(k, pattern):
        values = [re.fullmatch(pattern, r[k] or "", re.I) for r in (first, last)]
        return round(float(values[1][1]) - float(values[0][1]), 2) if all(values) else None

    change = dict(levels=[b-a if a and b else None for a, b in zip(first["levels"], last["levels"])],
                  confidence=[[a, b] for a, b in zip(first["confidence"], last["confidence"])],
                  pressure=delta("pressure", r"(\d+)\s*hPa"),
                  base_snow=delta("base_snow", r"(?:降雪)?(\d+(?:\.\d+)?)\s*cm"),
                  moiwa_wind=delta("moiwa_wind", r"[NESW]+\s*(\d+(?:\.\d+)?)\s*m/s"))
    return dict(scope=scope, problems=problems, notes=notes, trend=trend, delta=change,
                regional={k: {f: v[f] for f in ("rating", "confidence")} for k, v in
                          (jan or {}).get("elevations", {}).items()},
                local_risk=(local or {}).get("risks", []), local_hazards=(local or {}).get("hazards", []),
                translation_flags=(local or {}).get("translation_flags", []), glossary=GLOSSARY)


def pair(jans, locals_):
    index = {}
    for key, reports in (("jan", jans), ("niseko", locals_)):
        for report in sorted(reports, key=lambda x: x["published_jst"]):
            date = report["published_jst"][:10]
            index.setdefault(date, dict(date=date, jan=None, niseko=None))[key] = report
    days = []
    for date in sorted(index, reverse=True)[:7]:
        day = index[date]
        dates = [(datetime.fromisoformat(date)-timedelta(days=n)).date().isoformat()
                 for n in (2, 1, 0)]
        day["cross_check"] = comparison(day, [(d, index.get(d, {})) for d in dates])
        days.append(day)
    return days


def regional_reports():
    try:
        rows = archive_rows(page(ARCHIVE))
    except (OSError, subprocess.SubprocessError):
        rows = {}
    try:
        latest = home_id(page(JAN+"?locale=en"))
    except (OSError, subprocess.SubprocessError):
        latest = None
    if len(rows) < 7:
        try:
            rows.update(archive_rows(page(JAN+"avalanche_informations?area_id=6&locale=en")))
        except (OSError, subprocess.SubprocessError):
            if not (latest or rows):
                raise
    if latest and latest not in rows:
        rows = {latest: [None]*3, **rows}
    if not rows:
        raise ValueError("No SW Hokkaido rows")

    def get(ident):
        try:
            return parse_jan(page(f"{JAN}avalanche_informations/{ident}?locale=en"), ident, rows[ident])
        except (ValueError, OSError, http.client.HTTPException, subprocess.SubprocessError) as err:
            print(f"JAN bulletin {ident} skipped:", err, file=sys.stderr)
            return None

    with ThreadPoolExecutor(3) as pool:
        results = [r for r in pool.map(get, list(rows)[:7]) if r]
    if not results:
        raise ValueError("No parseable JAN bulletins")
    return results


def local_reports():
    raw_posts = json.loads(page(API))
    if not isinstance(raw_posts, list):
        raise ValueError("Unexpected Niseko API payload")
    posts = []
    for p in raw_posts:
        if not isinstance(p, dict):
            continue
        try:
            posts.append(parse_niseko(p))
        except (ValueError, KeyError, TypeError) as err:
            print(f"Niseko post {p.get('id')} skipped:", err, file=sys.stderr)
    if not posts:
        raise ValueError("No parseable Niseko posts")
    return posts


def merge_source_reports(fresh, saved):
    """Merge fresh reports with previously saved reports by date without rolling back or losing ratings."""
    by_date = {r["published_jst"][:10]: r for r in saved}
    for r in sorted(fresh, key=lambda x: x["published_jst"]):
        date = r["published_jst"][:10]
        prev = by_date.get(date)
        if prev is None or r["published_jst"] >= prev["published_jst"]:
            # If a fresh JAN parse lost archive ratings on the same publication, preserve saved zone ratings.
            if prev and "elevations" in r and "elevations" in prev and r["published_jst"] == prev["published_jst"]:
                r = dict(r, elevations={
                    z: (dict(v, rating=prev["elevations"][z]["rating"],
                             level=prev["elevations"][z]["level"],
                             rating_source=prev["elevations"][z].get("rating_source"))
                        if v.get("level") is None and prev["elevations"].get(z, {}).get("level") is not None else v)
                    for z, v in r["elevations"].items()
                })
            by_date[date] = r
    return [by_date[d] for d in sorted(by_date, reverse=True)[:7]]


def cache_map(report):
    url = report["jma_map_url"]
    if not url:
        return
    filename = "data/" + hashlib.sha256(url.encode()).hexdigest()[:20] + ".png"
    path = ROOT / filename
    if not path.exists():
        raw = fetch(url)
        if not raw.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("Unexpected chart format")
        path.write_bytes(raw)
    report["map_file"] = filename


def main():
    directory = ROOT/"data"
    directory.mkdir(exist_ok=True)
    previous = directory/"latest.json"
    saved = json.loads(previous.read_text(encoding="utf-8"))["days"] if previous.exists() else []
    saved_by_key = {k: [d[k] for d in saved if d.get(k)] for k in ("jan", "niseko")}

    fresh_by_key = {}
    try:
        fresh_by_key["jan"] = regional_reports()
    except (ValueError, OSError, http.client.HTTPException, subprocess.SubprocessError) as err:
        print("JAN fetch degraded (preserving prior JAN if present):", err, file=sys.stderr)
        fresh_by_key["jan"] = []
    try:
        fresh_by_key["niseko"] = local_reports()
    except (ValueError, OSError, http.client.HTTPException, subprocess.SubprocessError, json.JSONDecodeError) as err:
        print("Niseko fetch degraded (preserving prior Niseko if present):", err, file=sys.stderr)
        fresh_by_key["niseko"] = []

    jans = merge_source_reports(fresh_by_key["jan"], saved_by_key["jan"])
    posts = merge_source_reports(fresh_by_key["niseko"], saved_by_key["niseko"])

    if not jans and not posts:
        raise ValueError("Both JAN and Niseko sources unavailable")

    for item in posts:
        try:
            cache_map(item)
        except (ValueError, OSError, subprocess.SubprocessError) as err:
            print("Chart unavailable:", err, file=sys.stderr)
    days = pair(jans, posts)
    # Preserve the snapshot marker on identical polls to avoid empty cron commits.
    if previous.exists() and (directory/"history.json").exists():
        old = json.loads(previous.read_text(encoding="utf-8"))
        if old["days"] == days and previous.read_bytes() == (directory/"history.json").read_bytes():
            print(old["build_marker"], "unchanged")
            return
    now = datetime.now(JST).replace(microsecond=0)
    payload = dict(generated_at_jst=now.isoformat(), generated_at_utc=now.astimezone(timezone.utc).isoformat(),
                   build_marker=now.strftime("%Y%m%d-%H%M%SJ"), days=days)
    for name in ("history", "latest"):
        temp = directory / (name+".tmp")
        temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
        temp.replace(directory / (name+".json"))
    for chart in directory.glob("?"*20 + ".png"):
        if chart.relative_to(ROOT).as_posix() not in {p.get("map_file") for p in posts}:
            chart.unlink()
    print(payload["build_marker"], len(days), "days")
    for d in days:
        print(d["date"], d["cross_check"]["trend"][-1]["levels"],
              (d["niseko"] or {}).get("bulletin_number"), [f["kind"] for f in d["cross_check"]["translation_flags"]])


if __name__ == "__main__":
    main()

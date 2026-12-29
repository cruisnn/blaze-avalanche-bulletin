import json
import re
import struct
import subprocess
import zlib
from datetime import datetime
from pathlib import Path

import pytest

from scripts import fetch_bulletins as f

ROOT = Path(__file__).resolve().parents[1]
FEED = json.loads((ROOT / "data/latest.json").read_text(encoding="utf-8"))


def test_archive_is_region_specific():
    row = ('<tr><td><a href="/avalanche_informations/42">2026/12/29 06:00</a></td>'
           '<td>SW Hokkaido</td><td><img alt="High"><img alt="No rating"><img alt="Low"></td></tr>')
    assert f.archive_rows(row + row.replace("SW Hokkaido", "Central Hokkaido").replace("42", "41")) == {
        "42": ["High", "No rating", "Low"]}
    assert f.home_id('<a href="/avalanche_informations/42"><h2>SW Hokkaido</h2></a>') == "42"


def test_jan_asset_parser_and_confidence():
    zones = ''.join(f'<span>{z}</span><span>Low</span><div class="whitespace-pre-line">Note &amp; text</div>'
                    for z in f.ZONES.values())
    source = f'''<title>SW Hokkaido 2026/12/29 06:00</title><h2>SW Hokkaido</h2>{zones}
        <h2>Travel and Terrain Advice</h2><div class="whitespace-pre-line">Exact.</div>
        <h2>Avalanche Problem</h2><h3>Wind slab</h3>
        <img src="/assets/info2_btl_nw_b-h.png"><img src="/assets/info2_tl_se_a-h.png">
        <img src="/assets/info3_graph_very_likely_on-h.png"><img src="/assets/info3_graph_likely_off-h.png">
        <img src="/assets/info4_size_25_on-h.png"><img src="/assets/info4_size_30_off-h.png">
        <div class="whitespace-pre-line">Text.</div>'''
    source += ''.join(f'<h2>{v}</h2><div class="whitespace-pre-line">{v}.</div>'
                      for v in ("Snowpack", "Avalanche", "Weather"))
    j = f.parse_jan(source, "42", ["High", "Moderate", "No rating"])
    assert j["elevations"]["ALP"]["confidence"] == "Low"
    assert j["elevations"]["ALP"]["level"] == 4
    assert j["elevations"]["BTL"]["level"] is None
    assert j["elevations"]["TL"]["note"] == "Note & text"
    assert j["problems"] == [dict(name="Wind slab", rose={"ALP": {}, "TL": {"SE": "a"}, "BTL": {"NW": "b"}},
                                   likelihood=["Very likely"], sizes=[2.5], description="Text.")]
    assert j["summary"]["Weather"] == "Weather."
    with pytest.raises(ValueError):
        f.parse_jan(source.replace("SW Hokkaido", "Other"), "42", ["High"]*3)


def test_png_unknown_colour_is_never_a_rating():
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag+data))
    pixels = b''.join((b'\0'+bytes.fromhex(color)*900)*130 for color in ("F7941E", "FFF200", "FFFFFF"))
    png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack(">IIBBBBB", 900, 390, 8, 2, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(pixels)) + chunk(b'IEND', b''))
    assert f.png_ratings(png) == ["Considerable", "Moderate", None]
    assert f.png_ratings(b"not an image") == [None]*3


def test_polarity_no_14():
    jp = "等圧線の幅広く顕著な降雪、ふきだまりの発達はない。"
    en = "With widely spaced isobars, there is significant snowfall but little snowdrift development."
    flag, = f.wording(jp, en)
    assert flag["kind"] == "Polarity"
    assert flag["japanese"] in jp and flag["english"] in en
    assert not f.wording(jp, "There is no significant snowfall.")
    assert f.wording("6番は近日中に開けられる見込み。", "Gate 6 should open soon.")[0]["kind"] == "Gate timing"


def test_mixed_paragraph_and_gate_quotes():
    post = dict(title={"rendered": "第18号"}, link=f.NISEKO+"x", date="2026-12-29T07:46:55",
                content={"rendered": '<p>山麓降雪8cm。Moiwa base -8℃, 8cm snowfall.</p>'
                        '<p>Gate 6 should open soon. Gate 10 is closed.</p>'})
    n = f.parse_niseko(post)
    assert n["japanese_verbatim"] == "山麓降雪8cm。"
    assert n["english_verbatim"].startswith("Moiwa base")
    assert n["gates"][0] == {"number": 6, "quote": "Gate 6 should open soon."}
    assert n["observations"]["moiwa_temp"] is None
    assert n["observations"]["base_snow"] == "8cm"
    assert n["published_jst"].endswith("+09:00")


def test_staleness_and_prepublication():
    j, n = FEED["days"][0]["jan"], FEED["days"][0]["niseko"]
    result = f.pair([dict(j, published_jst="2026-12-29T06:00:00+09:00")],
                    [dict(n, published_jst="2026-12-28T07:45:00+09:00")])
    assert not result[0]["niseko"] and not result[1]["jan"]
    assert result[0]["cross_check"]["delta"]["pressure"] is None
    source = (ROOT / "app.js").read_text(encoding="utf-8")
    functions = source[source.index("const jst ="):source.index("const pretty =")]
    functions += source[source.index("function warnings("):source.index("function tick(")]
    script = functions + '''
      const days=[{date:'2026-12-29',jan:{}},{date:'2026-12-28',niseko:{}}];
      const now=jst(Date.parse("2026-12-28T21:15:00Z")).slice(0,10);
      console.log(JSON.stringify([now,warnings(days,now,now),warnings(days,days[1].date,now)]));
    '''
    now, warnings, historical = json.loads(subprocess.check_output(["node", "-e", script]))
    assert now == "2026-12-29"
    assert len(warnings) == 1 and "Niseko" in warnings[0] and "yesterday" in warnings[0]
    assert "Archive" in historical[0]


@pytest.mark.parametrize("filename", ["latest.json", "history.json"])
def test_live_schema_contract(filename):
    payload = json.loads((ROOT/"data"/filename).read_text(encoding="utf-8"))
    assert datetime.fromisoformat(payload["generated_at_jst"]) == datetime.fromisoformat(payload["generated_at_utc"])
    assert payload["build_marker"]
    days = payload["days"]
    assert 1 <= len(days) <= 7
    assert [d["date"] for d in days] == sorted({d["date"] for d in days}, reverse=True)
    for d in days:
        j, n, c = d["jan"], d["niseko"], d["cross_check"]
        assert j or n
        for item in (j, n):
            if item:
                assert item["published_jst"].startswith(d["date"]) and item["published_jst"].endswith("+09:00")
                assert f.allowed(item["source_url"])
        if j:
            assert list(j["elevations"]) == ["ALP", "TL", "BTL"]
            assert all(j["summary"].values()) and j["advice"]
            for v in j["elevations"].values():
                assert v["confidence"] in ("Good", "Fair", "Low")
                assert v["rating"] == f.RATINGS[v["level"] or 0]
            for p in j["problems"]:
                assert p["description"] and p["likelihood"] and p["sizes"]
                assert all(a in ("a", "b") for ring in p["rose"].values() for a in ring.values())
        if n:
            assert n["japanese_verbatim"] and n["english_verbatim"]
            assert all(g["quote"] in n["english_verbatim"] for g in n["gates"])
            assert all(v is None or v in n["english_verbatim"] or v in n["japanese_verbatim"]
                       for v in n["observations"].values())
            if n["jma_map_url"]:
                assert (ROOT/n["map_file"]).read_bytes().startswith(b"\x89PNG")
        assert len(c["trend"]) == 3 and c["trend"][-1]["date"] == d["date"]
        if d["date"] == "2026-12-29" and j and n:
            assert c["trend"][-1]["levels"] == [3, 2, 2]
            assert c["trend"][-1]["confidence"] == ["Low", "Low", "Fair"]
            assert n["bulletin_number"] == 18 and n["observations"]["pressure"] == "1010hPa"
            assert n["observations"]["moiwa_temp"] == "-12.2℃" and n["observations"]["moiwa_wind"] == "WNW5m/s"
            assert {g["number"] for g in n["gates"]} == {12, 10, 6}
        if d["date"] == "2026-12-25" and n:
            assert n["bulletin_number"] == 14 and n["translation_flags"][0]["kind"] == "Polarity"


def test_offline_export_integrity():
    source = (ROOT/"app.js").read_text(encoding="utf-8")
    export = source[source.index("async function exportDay"):source.index("function modal")]
    compact = re.sub(r"\s+", "", export)
    assert "cssRules" in export and "readAsDataURL" in export
    assert "janPanel(d.jan,true,true)" in compact and "nisekoPanel(d.niseko,true,true,chart)" in compact
    assert "default-src 'none'" in export
    assert not re.search(r'<script[^>]+src=|<link ', export)
    sw = (ROOT/"sw.js").read_text(encoding="utf-8")
    for file in ("index.html", "app.js", "svg-diagrams.js", "style.css", "manifest.webmanifest",
                 "brand.json", "icon-192.png", "icon-512.png", "data/latest.json", "data/history.json"):
        assert file in sw and (ROOT/file).is_file()
    # Service worker must store the feed before caching charts asynchronously and use caches.keys() in activate.
    assert "saveFeed" in sw and "event.waitUntil(cacheMaps" in sw and "Promise.allSettled" in sw
    assert "await caches.keys()" in sw and "for(const key of await cache.keys()) if(key.startsWith" not in sw
    assert json.loads((ROOT/"manifest.webmanifest").read_text(encoding="utf-8"))["name"] == json.loads((ROOT/"brand.json").read_text(encoding="utf-8"))["name"]


def test_merge_isolation_and_base_header(monkeypatch):
    # Base: header variant (e.g. 26 Mar 2026)
    p = dict(
        title={"rendered": "No.110"}, link=f.NISEKO + "2026/03/26/no-110/", date="2026-03-26T08:00:00",
        content={"rendered": "<p>山麓-1度降雪0cm。</p><p>Base: -1℃, no snowfall. Gate 6 is open.</p>"},
    )
    parsed = f.parse_niseko(p)
    assert parsed["english_verbatim"].startswith("Base:")
    assert parsed["gates"] == [{"number": 6, "quote": "Gate 6 is open."}]

    # Merging fresh subset with saved preserves missing/withdrawn/timed-out days and accepts newer dates
    saved = [
        {"published_jst": "2026-12-29T06:00:00+09:00", "id": "old29"},
        {"published_jst": "2026-12-28T06:00:00+09:00", "id": "old28"},
    ]
    fresh_missing_29 = [{"published_jst": "2026-12-28T06:00:00+09:00", "id": "new28"}]
    merged = f.merge_source_reports(fresh_missing_29, saved)
    assert [r["published_jst"][:10] for r in merged] == ["2026-12-29", "2026-12-28"]
    assert merged[0]["id"] == "old29"

    fresh_with_30 = [{"published_jst": "2026-12-30T06:00:00+09:00", "id": "new30"}]
    merged2 = f.merge_source_reports(fresh_with_30, saved)
    assert [r["published_jst"][:10] for r in merged2] == ["2026-12-30", "2026-12-29", "2026-12-28"]

    # WordPress JSON error dict must raise ValueError cleanly (not AttributeError)
    monkeypatch.setattr(f, "page", lambda url: '{"code":"rest_error","message":"oops"}')
    with pytest.raises(ValueError):
        f.local_reports()

    # Unrated fresh JAN copy for the same publication must NOT erase previously saved zone ratings
    saved_jan = [{"published_jst": "2026-12-29T06:00:00+09:00", "elevations": {
        "ALP": {"rating": "Considerable", "level": 3, "rating_source": "archive", "confidence": "Low", "note": ""},
        "TL": {"rating": "Moderate", "level": 2, "rating_source": "archive", "confidence": "Low", "note": ""},
        "BTL": {"rating": "Moderate", "level": 2, "rating_source": "archive", "confidence": "Fair", "note": ""},
    }}]
    fresh_unrated = [{"published_jst": "2026-12-29T06:00:00+09:00", "elevations": {
        "ALP": {"rating": None, "level": None, "rating_source": None, "confidence": "Low", "note": ""},
        "TL": {"rating": None, "level": None, "rating_source": None, "confidence": "Low", "note": ""},
        "BTL": {"rating": None, "level": None, "rating_source": None, "confidence": "Fair", "note": ""},
    }}]
    preserved = f.merge_source_reports(fresh_unrated, saved_jan)
    assert [preserved[0]["elevations"][z]["level"] for z in ("ALP", "TL", "BTL")] == [3, 2, 2]

    # http.client.IncompleteRead must be caught by fetch() and trigger the curl fallback cleanly
    import http.client
    class BrokenOpener:
        def open(self, *a, **kw):
            raise http.client.IncompleteRead(b"part")
    monkeypatch.setattr(f.urllib.request, "build_opener", lambda *a: BrokenOpener())
    monkeypatch.setattr(f.subprocess, "run", lambda *a, **kw: subprocess.CompletedProcess(a[0], 0, b"ok\n", b""))
    assert f.fetch(f.JAN) == b"ok"


def test_niseko_historical_variants_and_h5_verbatim():
    # Mountain base header + Moiwa 800 without "m" + h5 safety disclaimer
    post = dict(
        title={"rendered": "ニセコ雪崩情報第115号 Niseko Avalanche Info No.115"},
        link=f.NISEKO + "2026/03/31/no-115/",
        date="2026-03-31T08:00:00",
        content={"rendered": (
            "<p>山麓-2度降雪0cm。モイワ800m-5度北西3m。</p>"
            "<p>Mountain base: -2℃, no snowfall. Moiwa 800: -5℃, NW3m/s, 1018hPa. "
            "Large scale surface slab avalanches will be highly likely to occur.</p>"
            "<h5>This information is not to guarantee the safety of out of bounds riding.</h5>"
        )},
    )
    n = f.parse_niseko(post)
    assert n["bulletin_number"] == 115
    assert n["observations"]["moiwa_temp"] == "-5℃"
    assert n["observations"]["moiwa_wind"] == "NW3m/s"
    assert any("highly likely to occur" in r for r in n["risks"])
    assert "not to guarantee the safety" in (n["english_verbatim"] + "\n" + n["footer"])

    # Non-numbered "No report today" notice must parse cleanly instead of raising
    notice = dict(
        title={"rendered": "No report today"},
        link=f.NISEKO + "2026/01/11/no-report/",
        date="2026-01-11T08:00:00",
        content={"rendered": "<p>本日は休止します。</p><p>There is no avalanche report issued today due to maintenance.</p>"},
    )
    n2 = f.parse_niseko(notice)
    assert n2["bulletin_number"] is None
    assert "本日は休止" in n2["japanese_verbatim"]
    assert "no avalanche report" in n2["english_verbatim"]


def test_wording_kanji_timing_and_extreme_intensity():
    assert f.wording("コース外はまだ出来ない。", "Backcountry skiing is now possible.")[0]["kind"] == "Timing"
    assert f.wording("雪崩リスクは非常に高い。", "The avalanche risk is EXTREME.")[0]["kind"] == "Intensity"


@pytest.mark.parametrize("url", ["http://niseko.nadare.info/", "https://data.nadare.jp.example.org/",
                                  "https://data.nadare.jp@untrusted.invalid/"])
def test_reject_out_of_scope(url):
    with pytest.raises(ValueError):
        f.fetch(url)

"""Generate install-time assets from brand.json with only the standard library."""
from pathlib import Path
import hashlib
import re
import json
import struct
import zlib

root = Path(__file__).resolve().parents[1]
brand = json.loads((root/"brand.json").read_text(encoding="utf-8"))


def chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag+data))


def icon(n):
    points = brand["mark"]
    bg, sun = [bytes.fromhex(brand[key][1:]) for key in ("header", "sun")]
    raw = bytearray()
    for j in range(n):
        y = (j+.5)*100/n
        raw.append(0)
        edges = [a+(y-b)*(c-a)/(d-b) for (a, b), (c, d) in zip(points, points[1:]+points[:1])
                 if min(b, d) <= y < max(b, d)]
        for i in range(n):
            x = (i+.5)*100/n
            color = sun if (x-71)**2+(y-25)**2 < 11**2 else bg
            raw.extend(b'\xff'*3 if sum(v > x for v in edges) % 2 else color)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


manifest = dict(name=brand["name"], short_name=brand["short_name"], start_url="./",
                scope="./", display="standalone", background_color=brand["light"]["canvas"],
                theme_color=brand["header"], icons=[])
for size in (192, 512):
    filename = f"icon-{size}.png"
    (root/filename).write_bytes(icon(size))
    manifest["icons"].append(dict(src=filename, sizes=f"{size}x{size}", type="image/png"))
(root/"manifest.webmanifest").write_text(json.dumps(manifest, indent=2)+"\n", encoding="utf-8")


# Give a changed client bundle a new cache on the next service-worker update.
worker = root/"sw.js"
template = re.sub(r"const CACHE=PREFIX\+'[^']+';", "const CACHE=PREFIX+'BUILD';", worker.read_text(encoding="utf-8"))
digest = hashlib.sha256(template.encode())
for file in ("index.html", "app.js", "svg-diagrams.js", "style.css", "brand.json",
             "manifest.webmanifest", "icon-192.png", "icon-512.png"):
    digest.update((root/file).read_bytes())
worker.write_text(template.replace("PREFIX+'BUILD'", "PREFIX+'" + digest.hexdigest()[:12] + "'"), encoding="utf-8")

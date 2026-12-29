"""Optional live text audit independent of the app's HTML event parser."""
from concurrent.futures import ThreadPoolExecutor
from html import unescape
import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts import fetch_bulletins as f

days = json.loads((f.ROOT/'data/latest.json').read_text(encoding='utf-8'))['days']
posts = {p['link']: p['content']['rendered'] for p in json.loads(f.page(f.API))}


def text(source):
    return unescape(re.sub('<[^>]+>', '', re.sub(r'<br\s*/?>', '\n', source))).strip().replace('\r\n', '\n')


def check(d):
    j, n = d['jan'], d['niseko']
    if j:
        body = f.page(j['source_url'])
        raw = re.findall(r'<div class="[^"]*whitespace-pre-line[^"]*">(.*?)</div>', body, re.S)
        parsed = [v['note'] for v in j['elevations'].values()] + [j['advice']]
        parsed += [p['description'] for p in j['problems']] + list(j['summary'].values())
        assert list(map(text, raw)) == parsed, d['date']
    if n:
        raw = re.findall(r'<(?:p|h[1-6]|li|blockquote)\b[^>]*>(.*?)</(?:p|h[1-6]|li|blockquote)>', posts[n['source_url']], re.S)
        parsed = ''.join(n[k] for k in ('masthead', 'japanese_verbatim', 'english_verbatim', 'footer'))
        # Different WordPress posts use either separate paragraphs or joined languages.
        assert ''.join(map(text, raw)).replace('\n', '') == parsed.replace('\n', ''), d['date']
    return d['date']


with ThreadPoolExecutor(3) as pool:
    print('Live text audit PASS', *pool.map(check, days))

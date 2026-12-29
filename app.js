'use strict';
const $ = s => document.querySelector(s);
const escapeText = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const e = escapeText;
const prose = (value, lang = 'en') => `<div class="prose" lang="${lang}">${e(value)}</div>`;
const paths = {
  refresh: 'M20 5v6h-6 M20 11a8 8 0 1 0-2 7',
  moon: 'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  save: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  share: 'M12 16V3m-5 5 5-5 5 5M6 11H4v10h16V11h-2',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2',
  chevron: 'M6 9l6 6 6-6',
  feedback: 'M3 4h18v13H9l-6 4Z M7 9h10M7 13h6',
  external: 'M14 4h6v6M10 14 20 4M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6'
};
const icon = name => `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
const button = (action, label, glyph = '', cls = '') =>
  `<button data-action="${action}" class="${cls}" title="${label}" aria-label="${label}">${glyph ? icon(glyph) : ''}<span>${label}</span></button>`;
const storePrefix = new URL('.', location.href).pathname;
const stored = key => { try { return localStorage.getItem(storePrefix + key) } catch { return null } };
const storedJSON = key => { try { const raw = stored(key); return raw ? JSON.parse(raw) : null } catch { return null } };
const validFeed = x => Boolean(x && typeof x.generated_at_jst === 'string' && Array.isArray(x.days) && x.days.length &&
  x.days.every(d => d && typeof d.date === 'string' && (d.jan?.elevations?.ALP || d.niseko?.english_verbatim || d.niseko?.japanese_verbatim)));
function save(key, value) { try { localStorage.setItem(storePrefix + key, value); return true } catch { return false } }
const jst = ms => new Date(ms + 9 * 3600000).toISOString();
const today = () => jst(Date.now()).slice(0, 10);
const dateLabel = (d, opts = { day: 'numeric', month: 'short' }) =>
  new Date(d + 'T00:00:00+09:00').toLocaleDateString('en-GB', { ...opts, timeZone: 'Asia/Tokyo' });
const timeLabel = s => s.slice(11, 16) + ' JST';
const reportDate = d => dateLabel(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const pretty = s => s ? e(s) : '—';
const localURL = file => /^data\/[a-f0-9]{20}\.png$/.test(file) ? file : '';

let brand, data, selected, dark = stored('theme') === 'dark', nisekoLang = 'en', expandJan = false;
let snapshot = false, saved = false, noticeTimer, loading = false, lastSyncMs = 0;

const active = () => data.days.find(d => d.date === selected);

function notify(message) {
  $('#toast').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $('#toast').textContent = '', 3200);
}

function warnings(days, date, now) {
  const messages = [];
  if (date !== now) messages.push('Archive · ' + reportDate(date) + ' JST');
  for (const key of ['jan', 'niseko']) {
    const latest = days.find(d => d[key])?.date;
    if (latest === now) continue;
    const label = key === 'jan' ? 'JAN' : 'Niseko';
    const yesterday = new Date(now) - new Date(latest) === 86400000;
    messages.push(`${label} · No report for today yet. ${latest ? 'Latest: ' + (yesterday ? 'yesterday, ' : '') + dateLabel(latest) + '.' : 'No saved report.'}`);
  }
  return messages;
}

function tick() {
  $('#clock').innerHTML = icon('clock') + timeLabel(jst(Date.now()));
  if (!data) return;
  const offline = !navigator.onLine || snapshot;
  $('#status').classList.toggle('offline', offline);
  $('#status').textContent = (offline ? 'Offline snapshot' : saved ? 'Saved Offline' : 'Online') +
    ' · Synced ' + dateLabel(data.generated_at_jst.slice(0, 10)) + ' ' + timeLabel(data.generated_at_jst);
  $('#warning').innerHTML = warnings(data.days, selected, today()).map(w => `<div>${e(w)}</div>`).join('');
}

function header() {
  document.title = brand.name;
  $('#identity').innerHTML = `<svg aria-hidden="true" viewBox="0 0 100 100"><circle fill="var(--sun)" cx="71" cy="25" r="11"/><polygon fill="white" points="${e(brand.mark.join(' '))}"/></svg><span>${e(brand.name)}</span>`;
  $('meta[name=theme-color]').content = brand.header;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const tokens = { header: brand.header, sun: brand.sun, ...brand[dark ? 'dark' : 'light'] };
  for (const [k, v] of Object.entries(tokens)) document.documentElement.style.setProperty('--' + k, v);
  $('#tools').innerHTML =
    button('export', 'Save Offline Copy', 'save', 'icon-btn') +
    button('share', 'Share', 'share', 'icon-btn') +
    button('refresh', 'Refresh', 'refresh', 'icon-btn') +
    button('theme', dark ? 'Sunlight mode' : 'Dark mode', dark ? 'sun' : 'moon', 'icon-btn');
  tick();
}

function trendStrip() {
  $('#days').innerHTML = data.days.map(d => `<button data-date="${e(d.date)}" aria-pressed="${selected === d.date}">
    <span>${dateLabel(d.date)}</span><span class="dots">${zones.map(z => {
      const v = d.jan?.elevations[z];
      return `<i class="d${v?.level || 0}" title="${z} · ${e(v?.rating || 'Unavailable')}">${v?.level || '–'}</i>`;
    }).join('')}</span></button>`).join('');
  const chosen = $('#days [aria-pressed=true]');
  if (chosen) $('#days').scrollLeft = chosen.offsetLeft - $('#days').offsetLeft - 8;
}

function disclosure(label, body, open = false, cls = '') {
  return `<details class="${cls}" ${open ? 'open' : ''}><summary>${label}${icon('chevron')}</summary>${body}</details>`;
}

function sourceLink(item, name) {
  return `<a class="source-link" href="${e(item.source_url)}" target="_blank" rel="noopener noreferrer">${name} ${icon('external')}</a>`;
}

function firstSentence(text, maxLen = 190) {
  if (!text) return '';
  const clean = text.replace(/\s+/g, ' ').trim();
  const match = clean.match(/^[^.!?]+[.!?]/);
  const s = match ? match[0] : clean;
  return s.length > maxLen ? s.slice(0, maxLen - 1).trimEnd() + '…' : s;
}

function gateSummary(gates) {
  if (!gates?.length) return '';
  const seen = new Map();
  for (const g of gates) {
    if (seen.has(g.number)) continue;
    const q = g.quote.toLowerCase();
    const state = /\bclosed\b/.test(q) ? 'closed' : /\b(?:open soon|should open|expected)\b/.test(q) ? 'soon' : /\bopen(?:ed|ing)?\b/.test(q) ? 'open' : 'noted';
    seen.set(g.number, state);
  }
  return [...seen.entries()].map(([n, state]) => `<span class="gate-pill ${state}">Gate ${n} · ${state}</span>`).join('');
}

function mergedHero(day) {
  const j = day.jan, n = day.niseko;
  const janMeta = j ? `JAN · ${timeLabel(j.published_jst)}` : 'JAN · pending';
  const nisekoMeta = n ? `Niseko${n.bulletin_number != null ? ' No. ' + n.bulletin_number : ''} · ${timeLabel(n.published_jst)}` : 'Niseko · pending';

  const janLine = j
    ? `<b>SW Hokkaido (JAN):</b> ${zones.map(z => `${z} ${j.elevations[z].level || '–'} ${j.elevations[z].rating} (${j.elevations[z].confidence} conf)`).join(' · ')}.` +
      (j.problems.length ? ` Problems: ${j.problems.map(p => e(p.name)).join(', ')}.` : '') +
      (j.advice ? ` ${e(firstSentence(j.advice, 175))}` : '')
    : '<b>SW Hokkaido (JAN):</b> Not yet published for this date.';

  let nisekoLine = '<b>Niseko Local:</b> Not yet published for this date.';
  if (n) {
    const riskBit = n.risks?.length ? firstSentence(n.risks[0], 165) : firstSentence(n.english_verbatim.split('\n\n')[1] || n.english_verbatim, 165);
    const hazardBit = n.hazards?.length && (!n.risks?.length || n.hazards[0] !== n.risks[0])
      ? ' ' + firstSentence(n.hazards[0], 140) : '';
    nisekoLine = `<b>Niseko Local${n.bulletin_number != null ? ' (No. ' + n.bulletin_number + ')' : ''}:</b> ${e(riskBit)}${e(hazardBit)}`;
  }

  const dangerPills = j ? `<div class="hero-danger">${zones.map(z => {
    const v = j.elevations[z];
    return `<div class="mini-band d${v.level || 0}"><span>${z}</span><b>${v.level || '–'} ${pretty(v.rating)}</b><em>${pretty(v.confidence)}</em></div>`;
  }).join('')}</div>` : '';

  const problemChips = j?.problems?.length ? `<div class="hero-problems">${j.problems.map((p, idx) =>
    `<button class="prob-chip" data-action="jump-problem" data-idx="${idx}" title="Jump to ${e(p.name)}">${rose(p, true)}<span><b>${e(p.name)}</b><small>${pretty(p.likelihood.join(', '))}</small></span></button>`
  ).join('')}</div>` : '';

  const o = n?.observations;
  const stats = o ? `<div class="hero-stats">
    <div><small>Base</small><b>${pretty(o.base_temp)}</b><span>${pretty(o.base_snow)}</span></div>
    <div><small>Moiwa 800m</small><b>${pretty(o.moiwa_temp)}</b><span>${pretty(o.moiwa_wind)}</span></div>
    <div><small>Hirafu ${e(o.hirafu_elevation || '1000m')}</small><b>${pretty(o.hirafu_temp)}</b><span>${pretty(o.hirafu_snow || o.hirafu_wind)}</span></div>
    <div><small>Pressure</small><b>${pretty(o.pressure?.replace(/\s*hPa/i, ''))}</b><span>hPa</span></div>
  </div>${o.coastal_wind ? '<small class="hero-coast">' + e(o.coastal_wind) + '</small>' : ''}` : '';

  const gatesHtml = n?.gates?.length ? `<div class="hero-gates">${gateSummary(n.gates)}</div>` : '';

  return `<section class="hero-bubble" aria-label="Combined morning summary">
    <div class="hero-top">
      <div>
        <div class="eyebrow">Combined Morning Brief</div>
        <h1>${reportDate(day.date)}</h1>
      </div>
      <div class="hero-sources">
        <a class="src-pill" href="#jan-panel">${e(janMeta)} ↓</a>
        <a class="src-pill" href="#niseko-panel">${e(nisekoMeta)} ↓</a>
      </div>
    </div>
    <div class="hero-copy">
      <p>${janLine}</p>
      <p>${nisekoLine}</p>
    </div>
    <div class="hero-grid">
      <div class="hero-col">${dangerPills}${problemChips}</div>
      <div class="hero-col">${stats}${gatesHtml}</div>
    </div>
    <div class="hero-foot">Merged from both published reports · Read verbatim sources below · Not a guarantee of safety</div>
  </section>`;
}

function problemCard(p, expanded, idx = 0) {
  const marked = [...p.sizes].sort((a, b) => a - b);
  const range = marked.length > 1 && marked.every((n, i) => !i || n - marked[i - 1] === 0.5)
    ? marked[0] + '–' + marked.at(-1) : marked.join(', ');
  const label = `${rose(p, true)}<span class="prob-meta"><b>${e(p.name)}</b><small>${pretty(p.likelihood.join(', '))} · Size ${pretty(range)}</small></span>`;
  return `<details class="problem" id="problem-${idx}" ${expanded ? 'open' : ''}>
    <summary>${label}${icon('chevron')}</summary>
    <div class="charts"><div><b>Aspect</b>${rose(p)}</div>
    ${ladder('Likelihood', likelihoods, p.likelihood)}${ladder('Size', sizes, p.sizes)}</div>
    <div class="legend"><i></i>Primary <i></i>Secondary · ALP → TL → BTL</div>
    <output>Tap a rose sector · Alpine is the centre</output>${prose(p.description)}
  </details>`;
}

function janPanel(item, expanded, exporting = false) {
  const rows = zones.map((z, i) => {
    const v = item.elevations[z];
    return disclosure(`<strong title="${zoneNames[i]}">${z}</strong>
      <span class="band d${v.level || 0}">${diamond(v.level)}<b>${v.level || ''}</b> ${pretty(v.rating)}</span>
      <span class="confidence" aria-label="Confidence: ${pretty(v.confidence)}">${pretty(v.confidence)}</span>`,
      `<div class="note-body"><b>${zoneNames[i]} · Confidence: ${pretty(v.confidence)}</b>${prose(v.note || 'No note published.')}</div>`, false, 'rating');
  }).join('');
  const openAll = expanded || expandJan;
  const problems = item.problems.map((p, idx) => problemCard(p, openAll, idx)).join('');
  const isToday = !exporting && item.published_jst.slice(0, 10) === today();
  return `<article class="card" id="jan-panel">
    <div class="card-head">
      <div>
        <div class="eyebrow">Japan Avalanche Network</div>
        <h2>SW Hokkaido</h2>
        <small>Published ${dateLabel(item.published_jst.slice(0, 10))} · ${timeLabel(item.published_jst)}</small>
      </div>
      ${sourceLink(item, 'Original JAN')}
    </div>
    <div class="pad">
      <div class="rating-head"><span>Zone</span><span>Danger rating</span><span>Confidence</span></div>
      ${rows}
      <small class="scale-note">${isToday ? 'Current conditions' : 'Published conditions'} · Tap any band for confidence notes</small>
      <div class="sec-head">
        <h3>Avalanche problems <em>${item.problems.length}</em></h3>
        ${!exporting ? `<button class="text-btn" data-action="toggle-jan">${expandJan ? 'Collapse all' : 'Expand all'}</button>` : ''}
      </div>
      ${problems}
      ${disclosure('Travel and Terrain Advice', prose(item.advice), openAll)}
      ${disclosure('Summary · Avalanche, Snowpack & Weather',
        Object.entries(item.summary).map(([label, v]) => '<h4>' + e(label) + '</h4>' + prose(v)).join(''), openAll)}
    </div>
  </article>`;
}

function nisekoPanel(item, expanded, exporting = false, embedded = '') {
  const gates = [...new Set(item.gates.map(g => g.number))];
  const map = embedded || (!exporting && localURL(item.map_file));
  const mapSection = item.jma_map_url ? disclosure('JMA Weather Map',
    map ? `<img src="${map}" alt="Published JMA chart, ${item.published_jst.slice(0, 10)}"><small>Source · JMA via Niseko Avalanche Info</small>` :
      '<p>Chart unavailable in this copy. See original report.</p>', exporting) : '';

  const showBoth = exporting || !item.english_verbatim || !item.japanese_verbatim;
  const langToggle = !showBoth ? `<div class="lang-switch" role="group" aria-label="Niseko report language">
    <button data-action="lang-en" aria-pressed="${nisekoLang === 'en'}">English · Verbatim</button>
    <button data-action="lang-ja" aria-pressed="${nisekoLang === 'ja'}">日本語原文</button>
  </div>` : '';

  const bodyProse = showBoth
    ? `${item.english_verbatim ? disclosure('Published English · Verbatim', prose(item.english_verbatim), true, 'english') : ''}
       ${item.japanese_verbatim ? disclosure('日本語原文 · Japanese', prose(item.japanese_verbatim, 'ja'), true) : ''}`
    : (nisekoLang === 'en'
      ? `<div class="english">${prose(item.english_verbatim)}</div>`
      : `<div class="japanese">${prose(item.japanese_verbatim, 'ja')}</div>`);

  return `<article class="card" id="niseko-panel">
    <div class="card-head">
      <div>
        <div class="eyebrow">Niseko Avalanche Info${item.bulletin_number != null ? ' · No. ' + e(item.bulletin_number) : ''}</div>
        <h2>Niseko Local</h2>
        <small>Published ${dateLabel(item.published_jst.slice(0, 10))} · ${timeLabel(item.published_jst)}</small>
      </div>
      ${sourceLink(item, 'Original Niseko')}
    </div>
    <div class="pad">
      ${gates.length ? `<div class="gates">${gates.map(n => disclosure('Gate ' + n,
        item.gates.filter(g => g.number === n).map(g => prose(g.quote)).join(''), expanded)).join('')}</div>` : ''}
      ${langToggle}
      ${bodyProse}
      ${mapSection}
      ${item.footer || item.masthead ? disclosure('Source credits & notices', prose([item.masthead, item.footer].filter(Boolean).join('\n\n')), exporting) : ''}
    </div>
  </article>`;
}

function missing(key, date, exporting = false) {
  const name = key === 'jan' ? 'SW Hokkaido (JAN)' : 'Niseko Local';
  const older = data.days.find(d => d.date < date && d[key]);
  return `<article class="card pad" id="${key}-panel"><h2>${name}</h2><p>No report saved for ${dateLabel(date)} JST.</p>
    ${older && !exporting ? `<button data-date="${e(older.date)}">View ${name} · ${dateLabel(older.date)}</button>` : ''}</article>`;
}

function render() {
  header();
  trendStrip();
  const d = active();
  $('#reports').className = 'brief-stack';
  $('#reports').innerHTML = mergedHero(d) +
    `<div class="columns">
      ${d.jan ? janPanel(d.jan, false) : missing('jan', selected)}
      ${d.niseko ? nisekoPanel(d.niseko, false) : missing('niseko', selected)}
    </div>`;
  $('footer').innerHTML = `<div>${button('install', 'Install on Phone', 'save', 'ghost')}${button('export', 'Save Offline HTML', 'save', 'ghost')}${button('feedback', 'Feedback', 'feedback', 'ghost')}</div>
    <small>Snapshot ${e(data.generated_at_jst.slice(0, 10))} ${timeLabel(data.generated_at_jst)} · Build ${e(data.build_marker)}</small>`;
}

function inspect(event) {
  const part = event.target.closest('.sector[role]');
  if (!part || (event.type === 'keydown' && !['Enter', ' '].includes(event.key))) return;
  event.preventDefault();
  const panel = part.closest('.problem');
  panel.querySelector('.picked')?.classList.remove('picked');
  part.classList.add('picked');
  panel.querySelector('output').textContent = part.getAttribute('aria-label');
}
document.addEventListener('keydown', inspect);
document.addEventListener('click', inspect);

async function exportDay() {
  const d = active();
  const generated = data.generated_at_jst;
  let chart = '';
  const file = localURL(d.niseko?.map_file);
  if (file) {
    try {
      const response = await fetch(file, { signal: AbortSignal.timeout(5000) });
      if (response.ok) {
        const blob = await response.blob();
        chart = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      }
    } catch {}
  }
  const css = Array.from(document.styleSheets[0].cssRules, r => r.cssText).join('\n');
  const html = `<!doctype html><html lang="en" style="${e(document.documentElement.style.cssText)}" data-theme="${dark ? 'dark' : 'light'}">
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
    <title>${e(brand.name)} · ${e(d.date)}</title><style>${css}</style>
    <body><main class="wrap" style="padding:18px 0">
    <div class="caution"><strong>${e(brand.name)} · Offline Copy · ${reportDate(d.date)} JST</strong>
    <div>Fixed snapshot · Synced ${e(generated.slice(0, 10))} ${timeLabel(generated)}</div></div>
    ${mergedHero(d)}
    <section class="columns" style="margin-top:16px">${d.jan ? janPanel(d.jan, true, true) : missing('jan', d.date, true)}
    ${d.niseko ? nisekoPanel(d.niseko, true, true, chart) : missing('niseko', d.date, true)}</section>
    </main><script>${inspect.toString()}
    document.addEventListener('click',inspect);document.addEventListener('keydown',inspect);<\/script></body></html>`;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  link.download = 'bulletin-' + d.date + '.html';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function modal(title, content) {
  $('dialog section').innerHTML = '<h2>' + e(title) + '</h2>' + content;
  if (!$('dialog').open) $('dialog').showModal();
}

async function share(text, copyOnly = false) {
  if (navigator.share && !copyOnly) {
    try { await navigator.share({ text }); return }
    catch (err) { if (err.name === 'AbortError') return }
  }
  try {
    await navigator.clipboard.writeText(text);
    $('dialog').close();
    notify('Copied to clipboard');
  } catch {
    modal('Copy text', '<textarea readonly>' + e(text) + '</textarea>');
    $('textarea').select();
  }
}

function selectDate(date) {
  selected = date;
  history.replaceState(null, '', '?date=' + date);
  render();
  window.scrollTo(0, 0);
}

document.addEventListener('click', async ev => {
  const target = ev.target.closest('button');
  if (!target) return;
  const { date, action, idx } = target.dataset;
  if (date) return selectDate(date);
  switch (action) {
    case 'jump-problem': {
      const el = document.getElementById('problem-' + idx);
      if (el) { el.open = true; el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      break;
    }
    case 'toggle-jan': expandJan = !expandJan; render(); break;
    case 'lang-en': nisekoLang = 'en'; render(); break;
    case 'lang-ja': nisekoLang = 'ja'; render(); break;
    case 'theme':
      dark = !dark;
      save('theme', dark ? 'dark' : 'light');
      header();
      break;
    case 'refresh': await load(true); break;
    case 'export':
      try { await exportDay(); notify('Offline HTML saved'); }
      catch { notify('Could not save this copy. Refresh and retry.'); }
      break;
    case 'share': await share(document.title + ' · ' + selected + ' JST\n' + location.href); break;
    case 'install': modal('Install on Phone', '<p>iOS Safari · Share → Add to Home Screen<br>Android Chrome · Menu → Install app</p>'); break;
    case 'feedback':
      modal('Field feedback', '<label>What worked or got in the way?<textarea maxlength="1500"></textarea></label><div>' + button('copy', 'Copy') + button('send', 'Share feedback', 'share') + '</div>');
      break;
    case 'copy': case 'send':
      if ($('textarea').value.trim()) await share($('textarea').value.trim(), action === 'copy');
      else $('textarea').focus();
      break;
  }
});

async function readJSON(file) {
  const response = await fetch(file, { cache: 'no-store', signal: AbortSignal.timeout(14000) });
  if (!response.ok) throw Error('Unavailable');
  if (response.headers.get('X-Snapshot')) snapshot = true;
  return response.json();
}

async function load(refresh = false) {
  if (loading) return;
  loading = true;
  snapshot = false;
  try {
    if (refresh) $('#status').textContent = 'Refreshing…';
    try {
      brand = await readJSON('brand.json');
      save('brand', JSON.stringify(brand));
    } catch { brand = brand || storedJSON('brand') }
    if (!brand) throw Error('Brand unavailable');
    let fresh;
    try {
      fresh = await readJSON('data/latest.json');
      if (!validFeed(fresh)) throw Error('Empty');
    } catch {
      snapshot = true;
      fresh = await readJSON('data/history.json').catch(() => null);
    }
    const prevCandidate = data || storedJSON('bulletins');
    const previous = validFeed(prevCandidate) ? prevCandidate : null;
    if (!validFeed(fresh) || (previous && previous.generated_at_jst > fresh.generated_at_jst)) {
      fresh = previous;
      snapshot = true;
    }
    if (!validFeed(fresh)) throw Error('No data');
    data = fresh;
    lastSyncMs = Date.now();
    save('bulletins', JSON.stringify(data));
    const query = new URLSearchParams(location.search);
    const requested = refresh ? null : query.get('date');
    selected = data.days.find(d => d.date === requested)?.date || data.days[0].date;
    if (refresh || (requested && requested !== selected)) {
      history.replaceState(null, '', location.pathname);
      if (requested) notify('Requested date unavailable · Showing latest saved day');
    }
    render();
    if (refresh) notify(snapshot ? 'Showing saved snapshot' : 'Latest snapshot loaded');
  } catch {
    $('#reports').innerHTML = '<div class="card pad"><p>Bulletins unavailable. Connect and retry.</p>' + button('refresh', 'Retry') + '</div>';
    $('#status').textContent = 'Unavailable';
  } finally { loading = false }
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready)
    .then(() => { saved = true; tick() }).catch(() => notify('Offline installation unavailable'));
}
window.addEventListener('offline', tick);
window.addEventListener('online', () => load(false));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && navigator.onLine && Date.now() - lastSyncMs > 60000) load(false);
});
window.addEventListener('pageshow', ev => { if (ev.persisted && navigator.onLine) load(false) });
setInterval(tick, 15000);
load();

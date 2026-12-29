'use strict';
const $ = s => document.querySelector(s);
const escapeText = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const e = escapeText;
const prose = (value,lang='en') => `<div class="prose" lang="${lang}">${e(value)}</div>`;
const tabs = ['Morning Brief','JAN Regional','Niseko Local','Cross-Check Lab'];
const paths = {
  refresh:'M20 5v6h-6 M20 11a8 8 0 1 0-2 7',
  moon:'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z',
  sun:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  save:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  share:'M12 16V3m-5 5 5-5 5 5M6 11H4v10h16V11h-2',
  brief:'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3',
  regional:'M2 19 10 4l5 8 2-4 6 11H2ZM7 10l3 2 3-2',
  local:'M12 22S4 14 4 10a8 8 0 0 1 16 0c0 4-8 12-8 12Zm3-12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  lab:'M9 3h6m-5 0v7L4 20h16l-6-10V3M8 14h8',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2',
  snow:'M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3M4 11l4-1-1-4M20 13l-4 1 1 4M7 18l1-4-4-1M17 6l-1 4 4 1',
  wind:'M3 8h12a3 3 0 1 0-3-3M3 12h16a2 2 0 1 0-2-2M3 16h10a3 3 0 1 1-3 3',
  gauge:'M4 19a10 10 0 1 1 16 0H4Zm8-5 5-6M6 12h1m10 0h1M12 6v1',
  gate:'M3 21V4h3v17M18 21V4h3v17M6 7h12M6 17h12M6 7l12 10',
  chevron:'M6 9l6 6 6-6',
  feedback:'M3 4h18v13H9l-6 4Z M7 9h10M7 13h6'
};
const icon = name => `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
const button = (action, label, glyph='', cls='') =>
  `<button data-action="${action}" class="${cls}" title="${label}" aria-label="${label}">${glyph?icon(glyph):''}<span>${label}</span></button>`;
const storePrefix = new URL('.',location.href).pathname;
const stored = key => { try {return localStorage.getItem(storePrefix+key)} catch {return null} };
const storedJSON = key => { try { const raw=stored(key); return raw?JSON.parse(raw):null } catch { return null } };
const validFeed = x => Boolean(x && typeof x.generated_at_jst==='string' && Array.isArray(x.days) && x.days.length && x.days.every(d=>d && typeof d.date==='string' && (d.jan?.elevations?.ALP || d.niseko?.english_verbatim || d.niseko?.japanese_verbatim)));
function save(key,value) { try {localStorage.setItem(storePrefix+key,value);return true} catch {return false} }
const jst = ms => new Date(ms + 9*3600000).toISOString();
const today = () => jst(Date.now()).slice(0,10);
const dateLabel = (d,opts={day:'numeric', month:'short'}) =>
  new Date(d+'T00:00:00+09:00').toLocaleDateString('en-GB',{...opts,timeZone:'Asia/Tokyo'});
const timeLabel = s => s.slice(11,16)+' JST';
const reportDate = d => dateLabel(d,{weekday:'long', day:'numeric', month:'long',year:'numeric'});
const pretty = s => s ? e(s) : '—';
const localURL = file => /^data\/[a-f0-9]{20}\.png$/.test(file)? file : '';
let brand, data, selected, tab=0, dark=stored('theme')==='dark', snapshot=false, saved=false;
let noticeTimer, loading=false, lastSyncMs=0;
const active = () => data.days.find(d=>d.date===selected);
function notify(message) {
  $('#toast').textContent=message;
  clearTimeout(noticeTimer);
  noticeTimer=setTimeout(()=>$('#toast').textContent='',3500);
}
function warnings(days, date, now) {
  const messages=[];
  if(date!==now) messages.push('Archive view · '+reportDate(date)+' JST');
  for(const key of ['jan','niseko']) {
    const latest=days.find(d=>d[key])?.date;
    if(latest===now) continue;
    const label=key==='jan'?'JAN':'Niseko';
    const yesterday=new Date(now)-new Date(latest)===86400000;
    messages.push(`${label} · No report for today in this snapshot. ${latest?'Latest: '+(yesterday?'yesterday, ':'')+dateLabel(latest)+'.':'No saved report.'}`);
  }
  return messages;
}
function tick() {
  $('#clock').innerHTML=icon('clock')+timeLabel(jst(Date.now()));
  if(!data) return;
  const offline=!navigator.onLine || snapshot;
  $('#status').title=offline?'Offline snapshot':'Online';
  $('#status').classList.toggle('offline',offline);
  $('#status').textContent=(offline?'Offline snapshot':saved?'Saved Offline':'Online')+' · Synced '+dateLabel(data.generated_at_jst.slice(0,10))+' '+timeLabel(data.generated_at_jst);
  $('#warning').innerHTML=warnings(data.days,selected,today()).map(w=>`<div>${e(w)}</div>`).join('');
}
function header() {
  document.title=tab===3 ? tabs[3] : brand.name;
  $('#identity').innerHTML=tab===3 ? icon('lab')+tabs[3] :
    `<svg aria-hidden="true" viewBox="0 0 100 100"><circle fill="var(--sun)" cx="71" cy="25" r="11"/><polygon fill="white" points="${e(brand.mark.join(' '))}"/></svg>${e(brand.name)}`;
  $('meta[name=theme-color]').content=brand.header;
  document.documentElement.dataset.theme=dark?'dark':'light';
  const tokens={header:brand.header, sun:brand.sun,...brand[dark?'dark':'light']};
  for (const [k,v] of Object.entries(tokens)) document.documentElement.style.setProperty('--'+k,v);
  $('#tools').innerHTML=button('refresh','Refresh','refresh','square')+
    button('theme',dark?'Outdoor Sunlight':'Dawn Patrol Dark',dark?'sun':'moon','square');
  tick();
}
function trendStrip() {
  $('#days').innerHTML=data.days.map(d=>`<button data-date="${e(d.date)}" aria-pressed="${selected===d.date}">
    <span>${dateLabel(d.date)}</span><span class="dots">${zones.map(z=>{
      const v=d.jan?.elevations[z];
      return `<i class="d${v?.level||0}" title="${z} · ${e(v?.rating||'Unavailable')}">${v?.level||'–'}</i>`;
    }).join('')}</span></button>`).join('');
  const chosen=$('#days [aria-pressed=true]');
  if(chosen) $('#days').scrollLeft=chosen.offsetLeft-$('#days').offsetLeft-10;
}
function disclosure(label,body,open=false,cls='') {
  return `<details class="${cls}" ${open?'open':''}><summary>${label}${icon('chevron')}</summary>${body}</details>`;
}
function sourceLink(item, name) {
  return `<a class="source" href="${e(item.source_url)}" target="_blank" rel="noopener noreferrer">Open Original ${name} ↗</a>`;
}
function panelTitle(item, local) {
  const num = item.bulletin_number != null ? ' · No. '+e(item.bulletin_number) : '';
  return `<div class="panel-top">${scene(local)}<div>
    <div class="eyebrow">${local?'Niseko Avalanche Info'+num:'Japan Avalanche Network'}</div>
    <h2>${local?'Niseko Local':'SW Hokkaido'}</h2>
    <small>Published ${dateLabel(item.published_jst.slice(0,10))} · ${timeLabel(item.published_jst)}</small></div></div>`;
}
function problemCard(p, expanded) {
  const marked=[...p.sizes].sort((a,b)=>a-b);
  const range=marked.length>1 && marked.every((n,i)=>!i||n-marked[i-1]===0.5)
    ? marked[0]+'–'+marked.at(-1) : marked.join(', ');
  const label = `${rose(p,true)}<span><b>${e(p.name)}</b><small>${pretty(p.likelihood.join(', '))} · Size ${pretty(range)}</small></span>`;
  return disclosure(label,`<div class="charts"><div><b>Aspect</b>${rose(p)}</div>
    ${ladder('Likelihood',likelihoods,p.likelihood)}${ladder('Size',sizes,p.sizes)}</div>
    <div class="legend"><i></i>Primary <i></i>Secondary · ALP → TL → BTL</div>
    <output>Tap a sector · Alpine is the inner ring</output>${prose(p.description)}`, expanded, 'problem');
}
function janPanel(item, expanded, exporting=false) {
  const rows=zones.map((z,i)=>{
    const v=item.elevations[z];
    return disclosure(`<strong title="${zoneNames[i]}">${z}</strong>
      <span class="band d${v.level||0}">${diamond(v.level)}<b>${v.level||''}</b> ${pretty(v.rating)}</span>
      <span class="confidence" aria-label="Confidence: ${pretty(v.confidence)}">${pretty(v.confidence)}</span>`,
      `<b>${zoneNames[i]} · Confidence: ${pretty(v.confidence)}</b>${prose(v.note||'No note published.')}`, false, 'rating');
  }).join('');
  const problems=item.problems.map(p=>problemCard(p,expanded)).join('');
  const details=`<h3>Avalanche problems <em>${item.problems.length}</em></h3>${problems}
      ${disclosure('Travel and Terrain Advice',prose(item.advice),expanded)}
      ${disclosure('Summary',Object.entries(item.summary).map(([label,v])=>'<h4>'+e(label)+'</h4>'+prose(v)).join(''),expanded)}
      ${sourceLink(item,'JAN')}`;
  const isToday = !exporting && item.published_jst.slice(0,10) === today();
  return `<article>${panelTitle(item,false)}<div class="pad">
      <div class="rating-head"><span>Zone</span><span>Danger rating</span><span>Confidence</span></div>
      ${rows}<small class="scale-note">${isToday?'Current conditions':'Published conditions'} · Tap a row for confidence notes</small>
      ${!expanded && matchMedia('(max-width:810px)').matches ?
        disclosure(`<span>${item.problems.length} problems · Advice & summary<small>${e(item.problems.map(p=>p.name).join(' · '))}</small></span>`,details,false,'compact') : details}</div></article>`;
}
function nisekoPanel(item, expanded, exporting=false, embedded='') {
  const o=item.observations;
  const stations=[['Base',o.base_temp,o.base_snow,'snow'],['Moiwa 800m',o.moiwa_temp,o.moiwa_wind,'wind'],
    ['Hirafu '+(o.hirafu_elevation||''),o.hirafu_temp,o.hirafu_wind,'wind'],['Pressure',o.pressure,'hPa','gauge']];
  const gates=[...new Set(item.gates.map(g=>g.number))];
  const map=embedded || (!exporting && localURL(item.map_file));
  const mapSection=item.jma_map_url?disclosure('JMA Weather Map',
    map?`<img src="${map}" alt="Published JMA chart, ${item.published_jst.slice(0,10)}"><small>Source · JMA via Niseko Avalanche Info</small>`:
    '<p>Chart unavailable in this copy. See original report.</p>',exporting):'';
  return `<article>${panelTitle(item,true)}<div class="pad">
    <div class="telemetry">${stations.map(([name,value,detail,glyph])=>`<div><small>${e(name)}</small>
      <b>${pretty(name==='Pressure'?value?.replace(/\s*hPa/i,''):value)}</b>
      <small>${icon(glyph)}${pretty(detail)}${detail?.startsWith('降雪')?' (JP)':''}</small></div>`).join('')}</div>
    ${o.hirafu_snow?'<small class="coast">Hirafu snowfall · '+e(o.hirafu_snow)+'</small>':''}
    ${o.coastal_wind?'<small class="coast">'+e(o.coastal_wind)+'</small>':''}
    ${gates.length?`<h3>${icon('gate')} Gate mentions</h3><div class="gates">${gates.map(n=>disclosure('Gate '+n,
      item.gates.filter(g=>g.number===n).map(g=>prose(g.quote)).join(''),expanded)).join('')}</div>`:''}
    ${!exporting&&item.translation_flags.length?button('flags','JP / EN · '+item.translation_flags.length+' wording checks ↗','','flag'):''}
    ${item.english_verbatim?disclosure('Published English · Verbatim',prose(item.english_verbatim),expanded,'english'):''}
    ${item.japanese_verbatim?disclosure('日本語原文 · Japanese',prose(item.japanese_verbatim,'ja'),exporting||!item.english_verbatim):''}
    ${mapSection}
    ${item.footer||item.masthead?disclosure('Source credits & notices',prose([item.masthead,item.footer].filter(Boolean).join('\n\n')),exporting):''}
    ${sourceLink(item,'Niseko')}</div></article>`;
}
function missing(key, date, exporting=false) {
  const name=key==='jan'?'JAN':'Niseko';
  const older=data.days.find(d=>d.date<date && d[key]);
  return `<article class="pad"><h2>${name}</h2><p>No report saved for ${dateLabel(date)} JST.</p>
    ${older&&!exporting?`<button data-date="${e(older.date)}">View ${name} · ${dateLabel(older.date)}</button>`:''}</article>`;
}
function lab(day) {
  const c=day.cross_check;
  const quotes=lines=>lines.length?lines.map(s=>'<p>“'+e(s)+'”</p>').join(''):'<p>No matching wording extracted.</p>';
  const signed=x=>x==null?'—':(x>0?'+':'')+x;
  const change=c.delta;
  const trendRow=(title,field,delta)=>`<tr><th>${title}</th>${c.trend.map(r=>'<td>'+field(r)+'</td>').join('')}<td>${delta}</td></tr>`;
  return `<div class="caution"><strong>Experimental · Not an avalanche forecast or guarantee of safety.</strong>
    <div>${e(c.scope)}</div></div>
    <div class="columns"><article class="pad"><h2>SW Hokkaido · Regional</h2>
    ${Object.entries(c.regional).map(([k,v])=>`<p><b>${k}</b> · ${pretty(v.rating)} · Confidence: ${pretty(v.confidence)}</p>`).join('')}
    <p>JAN problems · ${pretty(c.problems.join(', '))}</p><h3>Comparison notes</h3>
    ${c.notes.map(s=>'<p>'+e(s)+'</p>').join('')}</article>
    <article class="pad"><h2>Niseko · Local</h2>${quotes(c.local_risk)}
    ${disclosure('Local hazards & notices',quotes(c.local_hazards))}</article></div>
    <article class="pad"><h2>Three days · JST</h2><small>JAN by ALP / TL / BTL. Changes compare first and last dates. A dash means unavailable.</small>
    <div class="scroll"><table><thead><tr><th>Measure</th>${c.trend.map(d=>'<th>'+dateLabel(d.date)+'</th>').join('')}<th>Change</th></tr></thead>
    <tbody>${trendRow('Danger',r=>r.levels.map(pretty).join(' / '),change.levels.map(signed).join(' / '))}
    ${zones.map((z,i)=>trendRow(z+' confidence',r=>pretty(r.confidence[i]),change.confidence[i].map(pretty).join(' → '))).join('')}
    ${trendRow('Pressure',r=>pretty(r.pressure),signed(change.pressure)+' hPa')}
    ${trendRow('Base snow',r=>pretty(r.base_snow),signed(change.base_snow)+' cm')}
    ${trendRow('Moiwa 800m',r=>pretty(r.moiwa_wind),signed(change.moiwa_wind)+' m/s')}</tbody></table></div></article>
    <div class="columns"><article class="pad" id="wording" tabindex="-1"><h2>Automated wording checks</h2>
    <small>JP / EN · Pattern matches only. Neither text has been corrected.</small>
    ${c.translation_flags.map(f=>`<h3>${e(f.kind)}</h3><p lang="ja">${e(f.japanese)}</p><p>“${e(f.english)}”</p><p>${e(f.note)}</p>`).join('')||'<p>No matching patterns.</p>'}</article>
    <article class="pad"><h2>Backcountry glossary</h2>${Object.entries(c.glossary).map(([k,v])=>`<p><b lang="ja">${e(k)}</b> · ${e(v)}</p>`).join('')}</article></div>`;
}
function render() {
  header();
  trendStrip();
  $('nav').innerHTML=tabs.map((name,i)=>`<button aria-pressed="${i===tab}" data-tab="${i}">${icon(['brief','regional','local','lab'][i])}<span>${name}</span></button>`).join('');
  $('#bar').innerHTML=`<h1>${reportDate(selected)}</h1><div>${tab===3?'':button('export','Save Offline Copy','save')}${button('share','Share','share')}</div>`;
  const d=active();
  $('#reports').className=tab===0?'columns':tab===3?'lab':'single';
  $('#reports').innerHTML=tab===3?lab(d):
    (tab===2?'':d.jan?janPanel(d.jan,tab===1):missing('jan',selected))+
    (tab===1?'':d.niseko?nisekoPanel(d.niseko,tab===2):missing('niseko',selected));
  $('footer').innerHTML=`<div>${button('install','Install on Phone','save')}${button('feedback','Feedback','feedback')}</div>
    <small>Snapshot · ${e(data.generated_at_jst.slice(0,10))} ${timeLabel(data.generated_at_jst)} · Build ${e(data.build_marker)}</small>`;
}
function inspect(event) {
  const part=event.target.closest('.sector[role]');
  if(!part || (event.type==='keydown' && !['Enter',' '].includes(event.key))) return;
  event.preventDefault();
  const panel=part.closest('.problem');
  panel.querySelector('.picked')?.classList.remove('picked');
  part.classList.add('picked');
  panel.querySelector('output').textContent=part.getAttribute('aria-label');
}
document.addEventListener('keydown',inspect);
document.addEventListener('click',inspect);

async function exportDay() {
  const d=active();
  const generated=data.generated_at_jst;
  let chart='';
  const file=localURL(d.niseko?.map_file);
  if(file) {
    try {
      const response=await fetch(file,{signal:AbortSignal.timeout(5000)});
      if(response.ok) {
        const blob=await response.blob();
        chart=await new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(reader.result);
          reader.onerror=reject;
          reader.readAsDataURL(blob);
        });
      }
    } catch {}
  }
  const css=Array.from(document.styleSheets[0].cssRules,r=>r.cssText).join('\n');
  const html=`<!doctype html><html lang="en" style="${e(document.documentElement.style.cssText)}" data-theme="${dark?'dark':'light'}">
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
    <title>${e(brand.name)} · ${e(d.date)}</title><style>${css}</style>
    <body><main class="wrap"><h1>${e(brand.name)}</h1>
    <div class="caution"><strong>Offline copy · ${reportDate(d.date)} JST</strong>
    <div>Fixed snapshot · Generated ${e(generated.slice(0,10))} ${timeLabel(generated)}</div></div>
    <section class="columns">${d.jan?janPanel(d.jan,true,true):missing('jan',d.date,true)}
    ${d.niseko?nisekoPanel(d.niseko,true,true,chart):missing('niseko',d.date,true)}</section>
    </main><script>${inspect.toString()}
    document.addEventListener('click',inspect);document.addEventListener('keydown',inspect);<\/script></body></html>`;
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
  link.download='bulletin-'+d.date+'.html';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
function modal(title, content) {
  $('dialog section').innerHTML='<h2>'+e(title)+'</h2>'+content;
  if(!$('dialog').open) $('dialog').showModal();
}
async function share(text,copyOnly=false) {
  if(navigator.share && !copyOnly) {
    try { await navigator.share({text}); return }
    catch(err) { if(err.name==='AbortError') return }
  }
  try {
    await navigator.clipboard.writeText(text);
    $('dialog').close();
    notify('Copied to clipboard');
  } catch {
    modal('Copy text','<textarea readonly>'+e(text)+'</textarea>');
    $('textarea').select();
  }
}
function select(date,view) {
  selected=date;
  tab=view;
  history.replaceState(null,'','?date='+date+(view===3?'&view=lab':''));
  render();
  window.scrollTo(0,0);
}
document.addEventListener('click',async ev=>{
  const target=ev.target.closest('button');
  if(!target) return;
  const {date,tab:view,action}=target.dataset;
  if(date) return select(date,tab);
  if(view) return select(selected,Number(view));
  switch(action) {
    case 'flags':
      select(selected,3);
      $('#wording').focus({preventScroll:true});
      $('#wording').scrollIntoView();
      break;
    case 'theme':
      dark=!dark;
      save('theme',dark?'dark':'light');
      header();
      break;
    case 'refresh': await load(true); break;
    case 'export':
      try { await exportDay() } catch { notify('Could not save this copy. Refresh and retry.') }
      break;
    case 'share': await share(document.title+' · '+selected+' JST\n'+location.href); break;
    case 'install': modal('Install on Phone','<p>iOS Safari · Share → Add to Home Screen<br>Android · Browser menu → Install app</p>'); break;
    case 'feedback':
      modal('Field feedback','<label>What worked or got in the way?<textarea maxlength="1500"></textarea></label><div>'+button('copy','Copy')+button('send','Share feedback','share')+'</div>');
      break;
    case 'copy': case 'send':
      if($('textarea').value.trim()) await share($('textarea').value.trim(),action==='copy');
      else $('textarea').focus();
      break;
  }
});
async function readJSON(file) {
  const response=await fetch(file,{cache:'no-store',signal:AbortSignal.timeout(14000)});
  if(!response.ok) throw Error('Unavailable');
  if(response.headers.get('X-Snapshot')) snapshot=true;
  return response.json();
}
async function load(refresh=false) {
  if(loading) return;
  loading=true;
  snapshot=false;
  try {
    if(refresh) $('#status').textContent='Refreshing…';
    try {
      brand=await readJSON('brand.json');
      save('brand',JSON.stringify(brand));
    } catch {brand=brand||storedJSON('brand')}
    if(!brand) throw Error('Brand unavailable');
    let fresh;
    try {
      fresh=await readJSON('data/latest.json');
      if(!validFeed(fresh)) throw Error('Empty');
    } catch {
      snapshot=true;
      fresh=await readJSON('data/history.json').catch(()=>null);
    }
    const prevCandidate=data || storedJSON('bulletins');
    const previous=validFeed(prevCandidate)?prevCandidate:null;
    if(!validFeed(fresh) || (previous && previous.generated_at_jst>fresh.generated_at_jst)) {
      fresh=previous;
      snapshot=true;
    }
    if(!validFeed(fresh)) throw Error('No data');
    data=fresh;
    lastSyncMs=Date.now();
    save('bulletins',JSON.stringify(data));
    const query=new URLSearchParams(location.search);
    const requested=refresh?null:query.get('date');
    selected=data.days.find(d=>d.date===requested)?.date || data.days[0].date;
    if(!refresh && query.get('view')==='lab') tab=3;
    if(refresh || requested && requested!==selected) {
      history.replaceState(null,'',location.pathname+(tab===3?'?view=lab':''));
      if(requested) notify('Requested date unavailable · Showing latest saved day');
    }
    render();
    if(refresh) notify(snapshot?'Showing saved snapshot':'Latest snapshot loaded');
  } catch(error) {
    $('#reports').innerHTML='<p>Bulletins unavailable. Connect and retry.</p>'+button('refresh','Retry');
    $('#status').textContent='Unavailable';
  } finally {loading=false}
}
if('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready)
    .then(()=>{saved=true;tick()}).catch(()=>notify('Offline installation unavailable'));
}
window.addEventListener('offline',tick);
window.addEventListener('online',()=>load(false));
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible' && navigator.onLine && Date.now()-lastSyncMs>60000) load(false);
});
window.addEventListener('pageshow',ev=>{ if(ev.persisted && navigator.onLine) load(false) });
setInterval(tick,15000);
load();

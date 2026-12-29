// Use Playwright Core from the host. No dependency is served with the app.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const os=require('node:os');
const url=process.env.TEST_URL || 'http://127.0.0.1:8765/';
const feed=JSON.parse(fs.readFileSync('data/latest.json','utf8'));
const dest=fs.mkdtempSync(path.join(os.tmpdir(),'bulletin-check-'));
const errors=[];
function watch(page) {
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text())});
  page.on('pageerror',err=>errors.push(String(err)));
  page.on('response',r=>{if(r.status()>=400) errors.push(r.status()+' '+r.url())});
  page.on('request',r=>{if(/^https?:/.test(r.url()) && !r.url().startsWith(url)) errors.push(r.url())});
}
async function run(browser,width,height) {
  const context=await browser.newContext({viewport:{width,height},timezoneId:'America/New_York',
    permissions:['clipboard-read','clipboard-write'],acceptDownloads:true,isMobile:width<600,hasTouch:width<600});
  const p=await context.newPage();
  watch(p);
  p.setDefaultTimeout(7500);
  const click=sel=>p.locator(sel).first().click();
  const action=name=>click('[data-action="'+name+'"]');
  const view=i=>click('[data-tab="'+i+'"]');
  const choose=date=>click('[data-date="'+date+'"]');
  const text=sel=>p.locator(sel).first().textContent();
  const fits=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow');
  await p.goto(url);
  await p.waitForSelector('.rating');
  await p.evaluate(()=>navigator.serviceWorker.ready);
  await p.waitForFunction(()=>navigator.serviceWorker.controller);
  assert.equal(await p.locator('article').count(),2);
  assert.equal(await p.locator('#days button').count(),feed.days.length);
  assert.match(await text('#clock'),/JST/);
  await fits();
  await click('.rating summary');
  assert.match(await text('.rating[open]'),/Confidence/);
  await action('theme');
  assert.equal(await p.locator('html').getAttribute('data-theme'),'dark');
  await action('theme');
  await action('install');
  assert.match(await text('dialog'),/iOS Safari/);
  await click('.close');
  await action('feedback');
  await p.fill('textarea','Display test');
  await action('copy');
  assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),'Display test');
  await action('share');
  await p.waitForFunction(()=>navigator.clipboard.readText().then(s=>s.includes(location.origin)));
  await view(1);
  await fits();
  const rose=p.locator('.charts .rose').first();
  assert.equal(await rose.locator('[role=button]').count(),24);
  await rose.locator('[aria-label^="Treeline · E ·"]').click();
  assert.match(await text('output'),/Treeline · E/);
  await view(2);
  await fits();
  assert.equal((await text('.english .prose')),feed.days[0].niseko.english_verbatim);
  await click('summary:has-text("日本語原文")');
  assert.equal(await text('.prose[lang=ja]'),feed.days[0].niseko.japanese_verbatim);
  await click('summary:has-text("JMA Weather Map")');
  await p.waitForFunction(()=>document.querySelector('img')?.naturalWidth>0);
  await view(3);
  assert.match(await text('.caution'),/Not an avalanche forecast/);
  assert(!(await text('#identity')).includes("Blaze"));
  await fits();
  await view(0);
  for(const d of feed.days){
    await choose(d.date);
    await fits();
    if(d.jan) assert.equal(await p.locator('.rating').count(),3);
  }
  const example=feed.days.find(d=>d.niseko?.bulletin_number===14 && d.date==='2026-12-25');
  if(example){
    await choose(example.date);
    await action('flags');
    assert.match(await text('#wording'),/there is significant snowfall/);
    assert.match(await text('#wording'),/顕著な降雪、ふきだまりの発達はない/);
    assert.match(await text('#warning'),/Archive/);
  }
  await view(0);
  await action('refresh');
  await p.waitForFunction(date=>document.querySelector('#days button[aria-pressed=true]').dataset.date===date,feed.days[0].date);
  await context.setOffline(true);
  await p.reload();
  await p.waitForSelector('.rating');
  assert.match(await text('#status'),/Offline snapshot/);
  const entries=await p.evaluate(async()=>Promise.all(['data/history.json','data/latest.json'].map(async f=>(await (await caches.match(f)).json()).days.length)));
  assert.deepEqual(entries,[feed.days.length,feed.days.length]);
  await view(2);
  await click('summary:has-text("JMA Weather Map")');
  await p.waitForFunction(()=>document.querySelector('img')?.naturalWidth>0);
  const [dl]=await Promise.all([p.waitForEvent('download'),action('export')]);
  const file=path.join(dest,width+'.html');
  await dl.saveAs(file);
  const html=fs.readFileSync(file,'utf8');
  assert(!/<(?:link|script|img)\b[^>]*(?:src|href)="(?:https?:|\.\/|data\/)/i.test(html));
  assert(html.includes('data:image/png;base64,'));
  const copy=await context.newPage();
  watch(copy);
  await copy.goto(pathToFileURL(file).href);
  assert.equal(await copy.locator('.english .prose').textContent(),feed.days[0].niseko.english_verbatim);
  assert.equal(await copy.locator('.prose[lang=ja]').textContent(),feed.days[0].niseko.japanese_verbatim);
  assert.equal(await copy.locator('.problem').count(),feed.days[0].jan.problems.length);
  assert(await copy.evaluate(()=>document.querySelector('img').naturalWidth>0));
  await copy.locator('.charts .rose [role=button]').first().press('Enter');
  assert.match(await copy.locator('output').first().textContent(),/Alpine/);
  assert.deepEqual(errors,[]);
  console.log(width+'x'+height+' PASS · 4 views, '+feed.days.length+' days, No.14 '+(example?'PASS':'outside window')+', rose, theme, dialogs, clipboard, SW offline, chart, HTML '+html.length+' chars · 0 console/page/HTTP errors');
  await context.close();
}
async function partial(browser) {
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:375,height:812}});
  const page=await context.newPage();
  const partial=structuredClone(feed);
  partial.days[0].niseko=null;
  await page.route('**/data/latest.json',route=>route.fulfill({json:partial}));
  await page.clock.setFixedTime(new Date(partial.days[0].date+'T06:10:00+09:00'));
  await page.goto(url);
  await page.waitForSelector('.rating');
  assert.match(await page.locator('#warning').textContent(),/Niseko.*yesterday/);
  assert.equal(await page.locator('.telemetry').count(),0);
  assert.equal(await page.locator('#clock').textContent(),'06:10 JST');
  await page.route('**/data/*.json',route=>route.fulfill({json:{days:[]}}));
  await page.reload();
  await page.waitForSelector('.rating');
  assert.match(await page.locator('#status').textContent(),/Offline snapshot/);
  await context.close();
  console.log('375px PASS · partial publication at 06:10 JST and localStorage fallback');
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || undefined});
  try {for(const [w,h] of [[1280,800],[390,844]]) await run(browser,w,h); await partial(browser)}
  finally {await browser.close();fs.rmSync(dest,{recursive:true,force:true})}
})().catch(err=>{console.error(err,errors);process.exitCode=1});

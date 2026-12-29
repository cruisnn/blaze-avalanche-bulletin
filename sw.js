const PREFIX='avalanche-'+self.registration.scope+'-';
const CACHE=PREFIX+'7d9f10681b19';
const shell=['./','index.html','brand.json','style.css','app.js','svg-diagrams.js',
  'manifest.webmanifest','icon-192.png','icon-512.png'];
const url=file=>new URL(file,self.registration.scope).href;

async function saveFeed(cache,response) {
  const data=await response.clone().json();
  if(!data.days?.length) throw Error('Incomplete snapshot');
  const files=['data/latest.json','data/history.json'];
  const current=await cache.match(url(files[0]));
  if(current && (await current.json()).generated_at_jst>data.generated_at_jst) return [];
  await Promise.all(files.map(f=>cache.put(url(f),response.clone())));
  return data.days.map(d=>d.niseko?.map_file).filter(f=>/^data\/[a-f0-9]{20}\.png$/.test(f));
}

async function cacheMaps(cache,maps) {
  if(!maps?.length) return;
  await Promise.allSettled(maps.map(async f=>{
    if(await cache.match(url(f))) return;
    const res=await fetch(url(f),{signal:AbortSignal.timeout(8000)});
    if(res.ok) await cache.put(url(f),res);
  }));
  for(const key of await cache.keys()) {
    if(key.url.startsWith(url('data/')) && key.url.endsWith('.png') && !maps.includes(key.url.slice(url('').length))) {
      await cache.delete(key);
    }
  }
}

self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.addAll(shell.map(f=>new Request(url(f),{cache:'reload'})));
  try {
    const response=await fetch(url('data/latest.json'),{cache:'no-store',signal:AbortSignal.timeout(9000)});
    if(response.ok) {
      const maps=await saveFeed(cache,response);
      await cacheMaps(cache,maps);
    }
  } catch {}
  await self.skipWaiting();
})()));

self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys()) if(key.startsWith(PREFIX) && key!==CACHE) await caches.delete(key);
  await self.clients.claim();
})()));

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||!request.url.startsWith(url(''))) return;
  const isFeed=['data/latest.json','data/history.json'].some(f=>url(f)===request.url);
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    if(isFeed) {
      try {
        const response=await fetch(request,{signal:AbortSignal.timeout(9000)});
        if(!response.ok) throw Error('No feed');
        const maps=await saveFeed(cache,response);
        event.waitUntil(cacheMaps(cache,maps));
        return response;
      } catch {
        const old=await cache.match(request);
        return old?new Response(old.body,{headers:{'Content-Type':'application/json','X-Snapshot':'1'}}):Response.error();
      }
    }
    const hit=await cache.match(request.mode==='navigate'?url('./'):request);
    return hit || fetch(request);
  })());
});

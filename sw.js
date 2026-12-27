const VERSION='pocket-rates-v33';
// Keep model weights across shell updates. Bump when vendor/mobile changes.
const MOBILE_CACHE='pocket-rates-mobile-v1';
const ASSETS=['./','./styles.css','./app.js','./amount.js','./rates.js','./prices.js','./scanner.js','./mobile-reader.js','./mobile-worker.js','./idr-detector.js','./idr-weights.js','./idr-features.js','./price-context.js','./price-weights.js','./price-tracking.js','./quick-price.js','./tilt.js','./preview-worker.js','./tag-region.js','./glyph-model.js','./price-simd.wasm','./shelf.js','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png','./icons/apple-touch-icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(VERSION).then(c=>c.addAll(ASSETS.map(url=>new Request(url,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>(k.startsWith('rupiah-pocket-')||k.startsWith('pocket-rates-'))&&k!==VERSION && k!==MOBILE_CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(u.origin!==self.location.origin||e.request.method!=='GET')return;
  // Pages redirects index.html to /. Cache the canonical document to avoid
  // returning a redirected response to a navigation request.
  // Navigation and modules still share one installed shell version.
  e.respondWith((async()=>{
    const mobile=u.href.startsWith(new URL('./vendor/mobile/',self.location.href).href);
    const cache=await caches.open(mobile ? MOBILE_CACHE : VERSION);
    const cached=await cache.match(e.request.mode==='navigate'?'./':e.request);
    if(cached) return cached;
    const response=await fetch(e.request);
    if(response.ok && u.href.startsWith(new URL('./vendor/',self.location.href).href)){
      await cache.put(e.request,response.clone()).catch(() => {});
    }
    return response;
  })());
});

/* مختبر مسك الطبي — service worker: lets the app open offline */
const CACHE = 'misk-lab-v53';
// libraries and fonts live in their own cache that is NOT wiped when the app version changes,
// so an update downloaded just before the internet drops never leaves the app without them
const LIB_CACHE = 'misk-lab-libs-v1';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
const LIBS = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',
  'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
];
const LIB_HOSTS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

// a fetch that gives up after ms (internet "connected" but not working can hang for minutes)
function fetchT(req, ms){
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    fetch(req).then(r => { clearTimeout(t); resolve(r); }, e => { clearTimeout(t); reject(e); });
  });
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(CORE);
    const lc = await caches.open(LIB_CACHE);
    // keep fonts/libraries already saved by older versions
    try{
      for(const k of await caches.keys()){
        if(k === CACHE || k === LIB_CACHE) continue;
        const old = await caches.open(k);
        for(const r of await old.keys()){
          if(LIB_HOSTS.includes(new URL(r.url).hostname) && !(await lc.match(r))){
            const res = await old.match(r); if(res) await lc.put(r, res);
          }
        }
      }
    }catch(err){}
    await Promise.all(LIBS.map(async u => {
      try{
        if(await lc.match(u)) return;
        const r = await fetch(new Request(u, { mode: 'no-cors' }));
        if(r && (r.ok || r.type === 'opaque')) await lc.put(u, r);
      }catch(err){}
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== LIB_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // never cache Supabase data — it must always come live from the cloud
  if (url.hostname.endsWith('supabase.co')) return;

  // the app page: try the network first (to get updates), fall back to the saved copy offline
  if (req.mode === 'navigate') {
    e.respondWith(
      fetchT(req, 5000).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put('./index.html', copy));
        }
        return res;
      }).catch(() => caches.match('./index.html'))
    );
    return;
  }

  const isLib = LIB_HOSTS.includes(url.hostname);
  const isOwn = url.origin === self.location.origin;
  // version checks (index.html?v=...) and anything else: straight to the network, never stored
  if (!isLib && !(isOwn && !url.search)) return;

  // fonts, libraries, icons: saved copy first, refreshed in the background
  const cacheName = isLib ? LIB_CACHE : CACHE;
  e.respondWith(
    caches.match(req).then(cached => {
      const net = fetchT(req, 15000).then(res => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(cacheName).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => cached || Response.error());
      if (cached) { e.waitUntil(net.catch(() => {})); return cached; }
      return net;
    })
  );
});

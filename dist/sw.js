const CACHE='controle-financeiro-shell-v2';
const SHELL=['./','./index.html','./styles.css','./app.js','./data.js','./domain.js','./monthly.js','./importer.js','./config.js','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png','./vendor/supabase.js','./vendor/xlsx.full.min.js'];
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('controle-financeiro-shell-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  // Nunca interceptar autenticação ou dados do Supabase.
  if (event.request.method!=='GET'||url.origin!==self.location.origin) return;
  const allowed=SHELL.some(path=>new URL(path,self.registration.scope).pathname===url.pathname);
  if (!allowed&&event.request.mode!=='navigate') return;
  event.respondWith(fetch(event.request).then(response=>{
    // Páginas de login do host e redirecionamentos não substituem a interface.
    if(response.ok&&!response.redirected&&allowed&&response.type==='basic') {
      const clone=response.clone();
      caches.open(CACHE).then(cache=>cache.put(event.request,clone));
    }
    return response;
  }).catch(async()=>{
    const cached=await caches.match(event.request);
    if(cached) return cached;
    if(event.request.mode==='navigate') return (await caches.match('./index.html'))||Response.error();
    return Response.error();
  }));
});

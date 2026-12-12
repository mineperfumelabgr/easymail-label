// Network-only service worker: never cache or persist order/customer data.
self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
self.addEventListener("fetch",event=>{
  if(event.request.method==="GET"&&event.request.mode==="navigate"){
    event.respondWith(fetch(event.request).catch(()=>new Response("<!doctype html><meta name='viewport' content='width=device-width'><title>Packing Station</title><body style='background:#172536;color:white;font:18px system-ui;padding:40px'>Packing Station needs an internet connection. Reconnect and reload.</body>",{status:503,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}})));
  }
});

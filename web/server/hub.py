from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
page=Path('/opt/openrdk/index.html').read_bytes()
import hashlib
worker = ('''const key="openrdk-hub-''' + hashlib.sha256(page).hexdigest() + '''";
self.addEventListener("install",e=>e.waitUntil((async()=>{
 const c=await caches.open(key);
 const r=await fetch("/",{cache:"reload"});
 if(!r.ok || !r.headers.get("content-type")?.includes("text/html") || r.redirected) throw Error();
 await c.put("/",r);
 await self.skipWaiting();
})()));
self.addEventListener("activate",e=>e.waitUntil((async()=>{
 for(const name of await caches.keys()) if(name.startsWith("openrdk-hub-") && name!==key) await caches.delete(name);
 await clients.claim();
})()));
self.addEventListener("fetch",e=>{
 const url=new URL(e.request.url);
 if(e.request.mode==="navigate" && url.origin===location.origin && ["/","/index.html"].includes(url.pathname))
 e.respondWith((async()=>await caches.match("/",{cacheName:key}) || fetch(e.request))());
});
''').encode()
class Web(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(8)
    def do_HEAD(self):
        if self.path=="/offline.js":
            self.send_response(200)
            self.send_header("Content-Type","application/javascript")
            self.send_header("Cache-Control","no-cache")
            self.send_header("Content-Length",str(len(worker)))
            self.end_headers()
            return True
        if self.path.split('?')[0] not in ('/','/index.html'):
            self.send_error(404)
            return False
        self.send_response(200)
        self.send_header('Content-Type','text/html; charset=utf-8')
        self.send_header('Content-Length',str(len(page)))
        self.send_header('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; worker-src 'self' blob:; connect-src 'self' data: blob:; media-src data: blob:; frame-ancestors 'none'")
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Cache-Control','no-cache')
        self.end_headers()
        return True
    def do_GET(self):
        if self.do_HEAD():self.wfile.write(worker if self.path=="/offline.js" else page)
ThreadingHTTPServer(('127.0.0.1',8181),Web).serve_forever()

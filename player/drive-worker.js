// Only admin.html is controlled. The page owns the token and validates each
// request against its current random playback URL. No Drive data is persisted.
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope + "/media/")) return;
  event.respondWith(serve(event));
});

async function serve({ request, clientId }) {
  const client = clientId && await self.clients.get(clientId);
  if (!client || !["GET","HEAD"].includes(request.method)) return new Response(null, {status:404});
  function ask(offset) {
    return new Promise((resolve, reject) => {
      const {port1, port2} = new MessageChannel();
      const timer = setTimeout(() => finish(null), 45000);
      function finish(value) {
        clearTimeout(timer);
        port1.close();
        if (value) resolve(value);
        else reject(Error("Drive stream unavailable"));
      }
      port1.onmessage = e => finish(e.data);
      client.postMessage({type:"drive-range", url:request.url, offset}, [port2]);
    });
  }
  const size = await ask(-1);
  const range = request.headers.get("Range");
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  let start = 0, end = size - 1;
  if (match) {
    if (match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else start = Math.max(0, size - Number(match[2]));
  }
  if ((range && !match) || start > end)
    return new Response(null, {status:416, headers:{"Content-Range":"bytes */" + size}});
  const headers = {
    "Cache-Control":"no-store", "Accept-Ranges":"bytes", "Content-Type":"video/mp4",
    "Content-Length": String(end - start + 1)
  };
  if (range) headers["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
  let offset = start, stopped = false;
  const body = request.method === "HEAD" ? null : new ReadableStream({
    async pull(controller) {
      const data = await ask(offset);
      if (stopped) return;
      const bytes = new Uint8Array(data, 0, Math.min(data.byteLength, end - offset + 1));
      if (!bytes.length) throw Error("Empty Drive response");
      controller.enqueue(bytes);
      offset += bytes.length;
      if (offset > end) controller.close();
    },
    cancel() { stopped = true; }
  });
  return new Response(body, {status:range ? 206 : 200, headers});
}

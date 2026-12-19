// A bad connection, for tests: cuts the first `first` requests before they reach the client, then every `every`-th one.
import http from "node:http";
export function startFlaky(target, { first = 12, every = 25 } = {}) {
  const to = new URL(target); let n = 0; const S = { seen: 0, cut: 0 };
  const server = http.createServer((req, res) => {
    S.seen = ++n;
    if (n <= first || n % every === 0) { S.cut++; req.socket.destroy(); return; }
    const up = http.request({ host: to.hostname, port: to.port, path: to.pathname, method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on("error", () => res.destroy()); req.pipe(up);
  });
  return new Promise(r => server.listen(0, "127.0.0.1", () => r({ S, url: `http://127.0.0.1:${server.address().port}${to.pathname}`, close: () => server.close() })));
}

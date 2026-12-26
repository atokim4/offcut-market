// What stands in front of the app on a host like Render: takes HTTPS, passes plain HTTP on and says so in x-forwarded-* headers.
// node dev/proxy.ts KEY CERT PORT APP_PORT     HOST_MODE=inside: the app sees an inner name, the public one only in x-forwarded-host
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
const [key, cert, port, app] = process.argv.slice(2) as [string, string, string, string];
const agent = new http.Agent({ keepAlive: true });
https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  const headers: http.OutgoingHttpHeaders = { ...req.headers, "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.7" };
  if (process.env.HOST_MODE === "inside") { headers["x-forwarded-host"] = req.headers.host; headers.host = "inside.internal:10000"; }
  const up = http.request({ host: "127.0.0.1", port: app, method: req.method, path: req.url, headers, agent }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
  up.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
  req.pipe(up);
}).listen(Number(port), "127.0.0.1");

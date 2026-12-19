// Robotu taklit eden yerel sunucu. Ek paket gerekmez:
//   node web/mock-server.js
// Sonra tarayıcıda http://localhost:8080 adresini açın ve arayüzde
// bağlantı olarak "Yerel sunucu"yu seçin.
// Aynı zamanda web/ klasöründeki dosyaları da sunar.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { createMockRobot } = require("./mock-robot.js");

const PORT = Number(process.env.PORT) || 8080;
const API = new Set(["/ping", "/move", "/stop", "/status", "/thermal"]);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const robot = createMockRobot();

http.createServer((req, res) => {
  const url = req.url || "/";
  const p = url.split("?")[0];

  if (API.has(p)) {
    const { status, body } = robot.handle(url);
    const headers = { "Access-Control-Allow-Origin": "*", "Connection": "close" };
    if (body) headers["Content-Type"] = "application/json";
    res.writeHead(status, headers);
    res.end(body ? JSON.stringify(body) : undefined);
    return;
  }

  // Statik dosyalar (sadece web/ klasörü).
  const file = path.join(__dirname, p === "/" ? "index.html" : path.normalize(p));
  if (!file.startsWith(__dirname) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" });
    res.end('{ "ok": false }');
    return;
  }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => {
  console.log(`Sahte robot hazır: http://localhost:${PORT}`);
});

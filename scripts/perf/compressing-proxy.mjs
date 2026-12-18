#!/usr/bin/env node
/**
 * Loopback reverse proxy that gzips uncompressed text and JSON responses, as
 * Vercel's edge does for the hosted app. `next start` leaves App Router API
 * responses uncompressed, which would overstate bytes on a slow phone network.
 * Usage: node scripts/perf/compressing-proxy.mjs <listen-port> <app-port>
 */
import http from "node:http";
import zlib from "node:zlib";

const [listen, target] = process.argv.slice(2).map(Number);
const compressible = /^(application\/(json|javascript|manifest\+json)|text\/|image\/svg)/;

http
  .createServer((req, res) => {
    const upstream = http.request(
      { host: "127.0.0.1", port: target, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${target}` } },
      (r) => {
        const headers = { ...r.headers };
        const gzip =
          /\bgzip\b/.test(String(req.headers["accept-encoding"] || "")) &&
          !headers["content-encoding"] &&
          compressible.test(String(headers["content-type"] || "")) &&
          r.statusCode !== 204 && r.statusCode !== 304;
        if (!gzip) {
          res.writeHead(r.statusCode, headers);
          return r.pipe(res);
        }
        delete headers["content-length"];
        headers["content-encoding"] = "gzip";
        headers.vary = headers.vary ? `${headers.vary}, Accept-Encoding` : "Accept-Encoding";
        res.writeHead(r.statusCode, headers);
        r.pipe(zlib.createGzip({ level: 6 })).pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  })
  .listen(listen, "127.0.0.1", () => console.log(`gzip proxy :${listen} -> :${target}`));

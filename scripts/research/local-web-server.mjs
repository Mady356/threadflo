// Serves the reviewed Explorer build directly over HTTPS on loopback, so Next sees the same origin the browser uses
// (https://research.localhost:8443) and its same-origin checks hold. Run with cwd = the clean release worktree.
//   node local-web-server.mjs <cert.pem> <key.pem>
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import { join } from "node:path";

const [cert, key] = process.argv.slice(2);
const require = createRequire(join(process.cwd(), "package.json"));
const next = require("next");
const app = next({ dev: false, dir: process.cwd(), hostname: "research.localhost", port: 8443 });
await app.prepare();
const handle = app.getRequestHandler();
createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (req, res) => handle(req, res))
  .listen(8443, "127.0.0.1", () => console.log("Explorer: https://research.localhost:8443/internal/research"));

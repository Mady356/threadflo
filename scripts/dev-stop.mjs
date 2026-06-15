import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";

const port = process.argv[2] || "3001";
const runtimeDir = "/private/tmp";
const files = [`satvaseekr-dev-${port}.pid`, `satvaseekr-dev-${port}-child.pid`].map((file) => resolve(runtimeDir, file));
let stopped = false;

for (const file of files) {
  if (!existsSync(file)) continue;
  const pid = Number(readFileSync(file, "utf8").trim());
  if (Number.isFinite(pid) && pid > 0) {
    try {
      process.kill(pid, "SIGTERM");
      console.log(`[satvaseekr] stopped process ${pid}`);
      stopped = true;
    } catch (error) {
      console.log(`[satvaseekr] process ${pid} was not running`);
    }
  }
  unlinkSync(file);
}

if (!stopped) console.log("[satvaseekr] no keep-alive dev server pid found");

import { runCloudAccounting } from "../lib/bridge/zoho/worker";
/** Set protected server credentials in the process environment. Never loads a production .env implicitly. */
async function main() {
  do {
    try {
      console.info("[bridge-cloud]", await runCloudAccounting(5));
    } catch (error) {
      console.error(
        "[bridge-cloud]",
        error instanceof Error ? error.message : "Worker unavailable",
      );
      if (process.argv.includes("--once")) process.exitCode = 1;
    }
    if (process.argv.includes("--once")) break;
    await new Promise((r) => setTimeout(r, 30_000));
  } while (true);
}
void main();

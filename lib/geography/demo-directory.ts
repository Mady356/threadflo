import { readFile } from "node:fs/promises";
import path from "node:path";
import { importPinDirectory, type PinDirectory, type PinSource } from "./india-pin";

const DIR = path.join(process.cwd(), "fixtures", "geography");
/** The preview's bounded two-market slice: Mumbai/Thane (400…) and Barmer/Balotra (344…). */
export const DEMO_PIN_PREFIXES = ["400", "344"];

let cached: Promise<PinDirectory> | null = null;
export function loadDemoDirectory() {
  cached ??= (async () => {
    const [csv, source] = await Promise.all([
      readFile(path.join(DIR, "india-pin-directory.synthetic.csv"), "utf8"),
      readFile(path.join(DIR, "india-pin-directory.synthetic.source.json"), "utf8"),
    ]);
    return importPinDirectory(csv, JSON.parse(source) as PinSource, { pinPrefixes: DEMO_PIN_PREFIXES });
  })();
  return cached;
}

export function loadDemoOrders() {
  return readFile(path.join(DIR, "sample-orders.synthetic.csv"), "utf8");
}

export async function loadContextDemo() {
  return JSON.parse(await readFile(path.join(DIR, "context-demo.synthetic.json"), "utf8"));
}

export async function loadV3Demo() {
  return JSON.parse(await readFile(path.join(DIR, "v3-demo.synthetic.json"), "utf8"));
}

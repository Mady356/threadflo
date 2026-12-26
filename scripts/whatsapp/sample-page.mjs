// One HTML file with every WhatsApp screen on made-up data: npm run whatsapp:sample -- out.html
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { build } from "esbuild";

const data = (path, type) => `data:${type};base64,${readFileSync(path).toString("base64")}`;
export async function samplePage({ fragment = false, note = "" } = {}) {
  const photos = Object.fromEntries(["maroon-lehenga", "ivory-kurta", "blue-dupatta", "bandhani-set", "organza-dupatta"].map((n) => [`/samples/whatsapp/${n}.webp`, data(`public/samples/whatsapp/${n}.webp`, "image/webp")]));
  const { outputFiles } = await build({ bundle: true, write: false, minify: true, format: "iife", outdir: "out", jsx: "automatic", alias: { "@": process.cwd() }, define: { "process.env.NODE_ENV": '"production"' }, legalComments: "none",
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `import {createRoot} from "react-dom/client";import {SampleWhatsApp} from "./components/threadflo/whatsapp/SampleWhatsApp";const P=${JSON.stringify(photos)};const w=window as any;createRoot(document.getElementById("wa-root")!).render(<SampleWhatsApp now={w.waNow} start={w.waRows} photos={(p)=>P[p]??p}/>);` } });
  const js = outputFiles.find((f) => f.path.endsWith(".js")).text, css = outputFiles.find((f) => f.path.endsWith(".css")).text, globals = readFileSync("app/globals.css", "utf8"), at = globals.indexOf("--tf-background:");
  const tokens = globals.slice(globals.lastIndexOf("{", at) + 1, globals.indexOf("}", at)), shell = ["threadflo.css", "approved.css", "foundation.css"].map((f) => readFileSync(`components/threadflo/${f}`, "utf8")).join("\n").replace(/@import[^;]+;/g, "");
  const body = `<title>WhatsApp screens, made-up data</title><style>@font-face{font-family:Manrope;src:url(${data("public/fonts/threadflo/Manrope-VariableFont.ttf", "font/ttf")});font-weight:200 800}:root{${tokens}}*{box-sizing:border-box}body{margin:0;background:var(--tf-background)}${shell}${css}.wa-sample-note{max-width:480px;margin:0 auto;padding:10px 24px;font:500 13px/18px var(--tf-font);color:var(--tf-muted)}</style>${note ? `<p class="wa-sample-note">${note}</p><script>/* The people are made up, so nothing opens in WhatsApp here. */window.open=()=>null</script>` : ""}<div id="wa-root"></div><script>${js.replaceAll("</script", "<\\/script")}</script>`;
  return fragment ? body : `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${body}</body></html>`;
}
if (process.argv[1] && basename(process.argv[1]) === "sample-page.mjs") { const out = process.argv[2]; if (!out) { console.error("Say where to save it: npm run whatsapp:sample -- out.html"); process.exitCode = 1; } else { writeFileSync(out, await samplePage({ fragment: process.argv.includes("--fragment"), note: "Made-up names, amounts and messages. WhatsApp does not open from here." })); console.log(`Saved ${out}`); } }

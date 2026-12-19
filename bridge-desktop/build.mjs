import { build } from "esbuild";
import { mkdir, copyFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root = path.dirname(fileURLToPath(import.meta.url));
await mkdir(path.join(root, "dist/fonts"), { recursive: true });
const signed = process.env.THREADFLO_BRIDGE_SIGNED_RELEASE === "true";
const publisher = process.env.THREADFLO_BRIDGE_PUBLISHER || "";
if (signed && !publisher.trim())
  throw Error("Signed builds require the exact certificate publisher");
await writeFile(
  path.join(root, "dist/release-policy.json"),
  JSON.stringify({ signed, publisher }),
);
await build({
  entryPoints: [path.join(root, "renderer.tsx")],
  outdir: path.join(root, "dist"),
  bundle: true,
  minify: true,
  sourcemap: false,
  platform: "browser",
  external: ["./fonts/*"],
  jsx: "automatic",
  alias: { "@": path.dirname(root) },
  define: { "process.env.NODE_ENV": '"production"' },
  metafile: true,
});
for (const font of [
  "Inter-VariableFont.woff2",
  "TiroDevanagariHindi-Regular.woff2",
])
  await copyFile(
    path.join(root, "../bridge-agent/ui/fonts", font),
    path.join(root, "dist/fonts", font),
  );
await copyFile(
  path.join(root, "../public/fonts/threadflo/Manrope-VariableFont.ttf"),
  path.join(root, "dist/fonts/Manrope-VariableFont.ttf"),
);
await copyFile(
  path.join(root, "../bridge-agent/src-tauri/icons/32x32.png"),
  path.join(root, "dist/icon.png"),
);
await writeFile(
  path.join(root, "dist/index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><title>Threadflo Bridge</title><link rel="stylesheet" href="./renderer.css"></head><body><div id="root"></div><script src="./renderer.js"></script></body></html>`,
);

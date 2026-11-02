const fs = require("node:fs"),
  path = require("node:path");
const root = path.join(__dirname, "..", "docs", "design-review");
const files = fs
  .readdirSync(path.join(root, "screenshots"))
  .filter((f) => f.endsWith(".png"))
  .sort();
const escape = (s) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const cards = files
  .map((file) => {
    const label = file.replace(/\.png$/, "").replaceAll("-", " ");
    return `<article data-title="${escape(label)}" class="${/-(1024|1280|1440)\.png$/.test(file) ? "desktop" : ""}"><a href="screenshots/${encodeURIComponent(file)}"><img src="screenshots/${encodeURIComponent(file)}" loading="lazy" alt="${escape(label)}"></a><p>${escape(label)}</p></article>`;
  })
  .join("\n");
const refs = fs
  .readdirSync(path.join(root, "references"))
  .filter((f) => f.endsWith(".png"))
  .sort()
  .map(
    (file) =>
      `<a href="references/${encodeURIComponent(file)}">${escape(file)}</a>`,
  )
  .join(" · ");
fs.writeFileSync(
  path.join(root, "index.html"),
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Threadflo · Redesign screenshot gallery</title><style>@font-face{font-family:Inter;src:url(../../public/fonts/threadflo/Inter-VariableFont.woff2)}*{box-sizing:border-box}body{margin:0;background:#F7F3EA;color:#3D372F;font:14px/1.5 Inter,system-ui,sans-serif}header{padding:28px max(20px,4vw);border-bottom:1px solid #E4D9C8;background:#FBF8F1}h1{font-size:25px;letter-spacing:-.6px;margin:0 0 5px}p{margin:5px 0;color:#776F63}a{color:#17452F}input{padding:12px;border:1px solid #E4D9C8;background:#FBF8F1;border-radius:9px;font:inherit;max-width:440px;width:100%;margin:18px 0 0}main{padding:24px max(20px,4vw)}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:24px;align-items:start}article{padding:9px;background:#FBF8F1;border:1px solid #E4D9C8;border-radius:13px;min-width:0}article img{width:100%;height:460px;object-fit:contain;object-position:top;background:#F2ECE4;border-radius:7px}article p{font-size:12px;padding:4px 5px}article.desktop{grid-column:span 2}article.desktop img{height:400px}article[hidden]{display:none}details{margin:20px 0;padding:14px;border:1px solid #E4D9C8;border-radius:10px;background:#FBF8F1}summary{cursor:pointer}details div{padding-top:12px;font-size:12px;line-height:2}@media(max-width:550px){article.desktop{grid-column:auto}.grid{grid-template-columns:1fr}article img{height:600px}}</style><header><h1>threadflo / complete design review</h1><p>${files.length} saved images · 360 / 390 / 430 px phones · 1024 / 1280 / 1440 px desktop</p><p><a href="README.md">Implementation, preview and limits</a> · <a href="SCREEN-MAP.md">Screen map</a> · <a href="VALIDATION.md">Validation results</a> · <a href="http://127.0.0.1:3105/design-review">Open local interactive preview</a></p><input id="search" type="search" aria-label="Filter screenshots" placeholder="Filter by module, screen, sheet or width"></header><main><details><summary>Approved reference boards and original prototype captures</summary><div>${refs}</div></details><div class="grid">${cards}</div></main><script>document.getElementById('search').addEventListener('input',event=>{const term=event.target.value.toLowerCase();document.querySelectorAll('article').forEach(card=>card.hidden=!card.dataset.title.includes(term));});</script></html>`,
);
console.log(`Generated screenshot gallery with ${files.length} images.`);

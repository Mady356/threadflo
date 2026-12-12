/** Writes the blinded review page from review/cases.jsonl. It embeds only ids, questions and replies. */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const src = "scripts/fixtures/communication-availability/review/cases.jsonl";
const raw = readFileSync(src, "utf8");
const cases = raw.trim().split("\n").map(l => JSON.parse(l)).map(({ id, question, reply }) => ({ id, question, reply }));
const sha = createHash("sha256").update(raw).digest("hex");
const data = JSON.stringify({ sha, cases }).replace(/</g, "\\u003c");
writeFileSync("docs/communications/lab/review/availability-review.html", `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Shop reply review</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1a1a1a}
fieldset{border:1px solid #ccc;border-radius:8px;margin:0 0 1rem;padding:1rem}
legend{font-weight:600;padding:0 .3rem}.msg{margin:.2rem 0}.who{font-weight:600;display:inline-block;width:5.5rem}
label{display:block;margin:.4rem 0}input[type=text],textarea{width:100%;box-sizing:border-box;font:inherit;padding:.35rem}
.row label{display:inline-block;margin-right:1rem}.warn{color:#a33;font-size:.9rem;min-height:1.2em}
.bar{position:sticky;bottom:0;background:#fff;border-top:1px solid #ccc;padding:.7rem 0;display:flex;gap:1rem;align-items:center}
button{font:inherit;padding:.45rem 1rem}
</style></head><body>
<h1>Shop reply review</h1>
<p>Each card is one WhatsApp exchange between a customer and a cap shop. All are invented. For each card:</p>
<ol><li><b>Requested item</b>: what exactly the customer asked for, including colour or size.</li>
<li><b>Status</b>, judged only from the shop's reply: <b>available</b> means the reply establishes that the requested item is in stock now. <b>Unavailable</b> means it establishes that the requested item is not in stock now. <b>Unconfirmed</b> means the reply doesn't settle it.</li>
<li><b>Supporting words</b>: copy the exact words from the shop's reply that decide your reading.</li></ol>
<p>If a case is genuinely unclear, tick <b>Ambiguous</b> and say why. You may still choose the status you think is most likely, or leave it blank. Work alone and don't look at other files in this folder. Your answers save in this browser automatically. When you're done, press <b>Download labels</b> and send the file back.</p>
<fieldset><legend>Reviewer</legend>
<label>Your name <input type="text" id="reviewer" autocomplete="name"></label>
<label><input type="checkbox" id="bilingual"> I read both English and Roman Hindi comfortably</label>
<label><input type="checkbox" id="independent"> I did not write these exchanges and have not seen any suggested answers or model output for them</label>
</fieldset>
<div id="cases"></div>
<div class="bar"><button id="dl">Download labels</button><span id="progress" aria-live="polite"></span></div>
<script>
const DATA = ${data};
const KEY = "threadflo-availability-review-" + DATA.sha.slice(0, 12);
// Storage can be blocked (private windows, some file:// viewers); the page still works, it just won't remember answers.
let store = null; try { store = window.localStorage; store.getItem(KEY); } catch { store = null; }
const saved = JSON.parse(store?.getItem(KEY) || "{}");
const root = document.getElementById("cases");
const text = s => document.createTextNode(s);
for (const c of DATA.cases) {
  const f = document.createElement("fieldset");
  f.innerHTML = '<legend></legend><p class="msg"><span class="who">Customer</span><span data-q></span></p>' +
    '<p class="msg"><span class="who">Shop</span><span data-r></span></p>' +
    '<label>Requested item <input type="text" data-k="variant"></label>' +
    '<div class="row" role="radiogroup" aria-label="Status"><label><input type="radio" value="available" data-k="status"> available</label>' +
    '<label><input type="radio" value="unavailable" data-k="status"> unavailable</label>' +
    '<label><input type="radio" value="unconfirmed" data-k="status"> unconfirmed</label></div>' +
    '<label>Supporting words from the shop reply <input type="text" data-k="support"></label><div class="warn" aria-live="polite"></div>' +
    '<label><input type="checkbox" data-k="ambiguous"> Ambiguous</label>' +
    '<label>Note (optional) <textarea rows="2" data-k="note"></textarea></label>';
  f.querySelector("legend").append(text(c.id));
  f.querySelector("[data-q]").append(text(c.question));
  f.querySelector("[data-r]").append(text(c.reply));
  for (const r of f.querySelectorAll('[data-k="status"]')) r.name = "status-" + c.id;
  const s = saved[c.id] || {};
  for (const el of f.querySelectorAll("[data-k]")) {
    const k = el.dataset.k;
    if (el.type === "radio") el.checked = s.status === el.value;
    else if (el.type === "checkbox") el.checked = !!s[k];
    else el.value = s[k] || "";
  }
  f.dataset.id = c.id; f.dataset.reply = c.reply;
  root.append(f);
}
for (const id of ["reviewer", "bilingual", "independent"]) {
  const el = document.getElementById(id);
  if (el.type === "checkbox") el.checked = !!saved["_" + id]; else el.value = saved["_" + id] || "";
}
function collect() {
  const out = { _reviewer: reviewer.value.trim(), _bilingual: bilingual.checked, _independent: independent.checked };
  for (const f of root.children) {
    const g = k => f.querySelector('[data-k="' + k + '"]');
    const support = g("support").value.trim();
    out[f.dataset.id] = { variant: g("variant").value.trim(), status: f.querySelector('[data-k="status"]:checked')?.value || "",
      support, ambiguous: g("ambiguous").checked, note: g("note").value.trim() };
    f.querySelector(".warn").textContent = support && !f.dataset.reply.toLowerCase().includes(support.toLowerCase())
      ? "These words don't appear exactly in the shop reply." : "";
  }
  return out;
}
function update() {
  const all = collect(); store?.setItem(KEY, JSON.stringify(all));
  const done = DATA.cases.filter(c => all[c.id].variant && (all[c.id].status || all[c.id].ambiguous)).length;
  document.getElementById("progress").textContent = done + " of " + DATA.cases.length + " cases labelled" +
    (store ? "" : " (this browser isn't saving answers: download before closing)");
}
document.addEventListener("input", update); update();
document.getElementById("dl").addEventListener("click", () => {
  const all = collect();
  if (!all._reviewer) { alert("Add your name first."); reviewer.focus(); return; }
  const body = { cases_sha256: DATA.sha, reviewer: all._reviewer, bilingual: all._bilingual, independent: all._independent,
    exported_at: new Date().toISOString(), labels: DATA.cases.map(c => ({ id: c.id, ...all[c.id] })) };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }));
  a.download = "availability-review-labels.json"; a.click();
});
</script></body></html>
`);
console.log("cases sha256", sha);

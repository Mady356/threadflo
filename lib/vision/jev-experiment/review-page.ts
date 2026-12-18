export type ReviewPairView = {
  id: string;
  leftId: string;
  rightId: string;
  leftSrc?: string;
  rightSrc?: string;
  requestedChanges?: { feature: string; requested: string }[];
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));

/** Offline review page. It contains no model score and no Jev answer. */
export function reviewPage(pairs: ReviewPairView[]) {
  const cards = pairs.map((pair) => {
    const changes = (pair.requestedChanges ?? []).map((change) => `<tr><td>${escapeHtml(change.feature)}</td><td>${escapeHtml(change.requested)}</td><td><input data-observed="${escapeHtml(change.feature)}" /></td><td><select data-assessment="${escapeHtml(change.feature)}"><option>Match</option><option>Mismatch</option><option>Not visible</option><option>Cannot evaluate</option><option>Needs review</option></select></td></tr>`).join("");
    const table = changes ? `<table><thead><tr><th>Feature</th><th>Requested change</th><th>Observed in finished photograph</th><th>Assessment</th></tr></thead><tbody>${changes}</tbody></table>` : "";
    return `<article data-pair="${escapeHtml(pair.id)}"><h2>${escapeHtml(pair.id)}</h2><div class="pair"><figure><img alt="${escapeHtml(pair.leftId)}" src="${escapeHtml(pair.leftSrc || "")}" /><figcaption>${escapeHtml(pair.leftId)}</figcaption></figure><figure><img alt="${escapeHtml(pair.rightId)}" src="${escapeHtml(pair.rightSrc || "")}" /><figcaption>${escapeHtml(pair.rightId)}</figcaption></figure></div>${table}<label>Relationship <select data-label><option value="">Choose</option><option>exact_visual_design</option><option>same_design_different_colourway</option><option>bespoke_derivative</option><option>different_design</option><option>cannot_assess</option></select></label><p class="note">Photographs do not verify measurements, fabric, construction, or hidden details.</p></article>`;
  }).join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Jev design match review</title><style>body{font:15px system-ui;margin:24px;color:#17333a} .pair{display:grid;grid-template-columns:1fr 1fr;gap:12px} img{width:100%;max-height:520px;object-fit:contain;background:#f3f5f5;cursor:zoom-in} img.zoomed{transform:scale(2);transform-origin:center;cursor:zoom-out} table{border-collapse:collapse;width:100%} td,th{border:1px solid #c5d0d3;padding:6px;text-align:left} .note{color:#567078}</style><h1>Independent review</h1><p>Label the photographs before any model prediction is available. Scores stay outside this page until a label is stored.</p>${cards}<script>document.querySelectorAll("img").forEach(img=>img.addEventListener("click",()=>img.classList.toggle("zoomed")));</script>`;
}

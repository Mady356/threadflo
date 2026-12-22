import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { atlas, ROOT_ID } from "../lib/living-map/atlas";
import { GRAPH_NODES } from "../lib/living-map/graph";
import { judgeable, manifestoEditUrl, manifestoFor, manifestoId, manifestoIds, manifestoPath, NO_CRITERIA, parseManifesto, ROOT_MANIFESTO,
  sections, sourceUrl } from "../lib/living-map/manifesto";
import { bodyRevision, manifestoRevision } from "../lib/living-map/manifesto-revision";
// @ts-ignore A plain script with no type declarations.
import { bundlePath, draft, partOf, plan } from "./manifesto-generate.mjs";

const ids = GRAPH_NODES.map(node => node.id);
const goalless = ["integration:razorpay", "integration:shopify", "integration:tally", "integration:whatsapp",
  "integration:meta-ads", "integration:shiprocket", "integration:delhivery"];

test("every map item id has one safe manifesto path, and the path leads back to it", () => {
  const paths = ids.map(id => manifestoPath(id));
  assert.equal(new Set(paths).size, ids.length);
  for (const [index, id] of ids.entries()) {
    const path = paths[index]!;
    assert.match(path, /^docs\/manifesto\/(README|[a-z]+\/[a-z0-9][a-z0-9._-]{1,60})\.md$/, id);
    assert.ok(!path.includes("..") || /[a-z0-9]\.\.md$/.test(path), id);
    assert.equal(manifestoId(path), id);
  }
  assert.equal(manifestoPath(ROOT_ID), ROOT_MANIFESTO);
  assert.equal(manifestoPath("module:purchase"), "docs/manifesto/module/purchase.md");
  assert.equal(manifestoPath("workflow:purchase.new"), "docs/manifesto/workflow/purchase.new.md");
  for (const bad of ["", "purchase", "module:", "module:../x", "module:a/b", "Module:purchase", "module:.env", "module:a b", "x:" + "a".repeat(62)]) {
    assert.equal(manifestoPath(bad), null, bad);
  }
  for (const bad of ["docs/manifesto/infra/threadflo.md", "docs/manifesto/module/../README.md", "docs/manifesto/module/purchase.txt", "docs/other/module/purchase.md"]) {
    assert.equal(manifestoId(bad), null, bad);
  }
});

test("every registered map item has a manifesto that parses, on disk and in the bundle", () => {
  assert.deepEqual(manifestoIds().sort(), [...ids].sort());
  assert.deepEqual(Object.keys(atlas).sort(), [...ids].sort());
  for (const id of ids) {
    const path = manifestoPath(id)!;
    const text = readFileSync(path, "utf8");
    const { manifesto, problems } = parseManifesto(text);
    assert.deepEqual(problems, [], path);
    const loaded = manifestoFor(id);
    assert.ok(manifesto && loaded, path);
    assert.deepEqual([loaded.id, loaded.path, loaded.name], [id, path, atlas[id].name]);
    // HQ never trusts the revision written in the file: it is the hash of the body it bundled.
    assert.equal(loaded.revision, manifestoRevision(text));
    assert.equal(loaded.revision, bodyRevision(manifesto.body));
    assert.equal(loaded.status, "draft");
    assert.equal(judgeable(loaded), !goalless.includes(id), id);
    if (id !== ROOT_ID) {
      assert.match(manifesto.body, /^> Draft generated from the Living Map on \d{4}-\d{2}-\d{2}\. Not founder-approved\.\n/);
      assert.equal(manifesto.stored, loaded.revision);
      assert.deepEqual(loaded.criteria.map(item => item.text), atlas[id].goal === null ? [] : atlas[id].criteria);
      assert.deepEqual(loaded.extra, []);
    }
    assert.deepEqual(loaded.criteria.map(item => item.id), loaded.criteria.map((_, index) => "D" + (index + 1)));
  }
  assert.equal(ids.filter(id => !judgeable(manifestoFor(id))).length, 7);
  const root = manifestoFor(ROOT_ID)!;
  assert.deepEqual(root.criteria.map(item => item.text), atlas[ROOT_ID].criteria);
  assert.deepEqual(root.extra.map(part => part.title), ["Principles", "What achieved means", "How item manifestos roll up", "Editing a manifesto"]);
});

test("the generator is deterministic and has nothing left to write", () => {
  const { writes, problems, count, kept } = plan();
  assert.deepEqual([writes.map((write: { path: string }) => write.path), problems, count, kept], [[], [], ids.length, []]);
  assert.equal(draft("module:purchase", "2026-12-20"), draft("module:purchase", "2026-12-20"));
  assert.equal(draft("module:purchase", "2026-12-20"), readFileSync("docs/manifesto/module/purchase.md", "utf8"));
  assert.deepEqual([partOf("module:purchase")[0], partOf("integration:tally")[0], partOf("technology:models")[0]], ["App", "Integrations", "Technologies"]);
  const tally = parseManifesto(draft("integration:tally", "2026-12-20")).manifesto!;
  assert.match(tally.purpose, /^No goal written yet\. Only a founder writes one\./);
  assert.equal(tally.criteria.length, 0);
  assert.ok(draft("integration:tally", "2026-12-20").includes("## Done means\n\n" + NO_CRITERIA + "\n"));
});

test("a run never overwrites an approved or edited manifesto, and refreshes an untouched draft", t => {
  const root = mkdtempSync(join(tmpdir(), "manifesto-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const apply = (run: { writes: { path: string; text: string }[] }) => {
    for (const { path, text } of run.writes) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  };
  const first = plan({ root, date: "2026-01-02" });
  // The Threadflo manifesto is written by people. The generator reports it missing and never invents it.
  assert.deepEqual(first.problems, [ROOT_MANIFESTO + " is missing: the Threadflo manifesto is written by people"]);
  assert.equal(first.writes.length, ids.length - 1 + 1);
  apply(first);
  writeFileSync(join(root, ROOT_MANIFESTO), readFileSync(ROOT_MANIFESTO, "utf8"));
  apply(plan({ root }));
  assert.deepEqual(plan({ root }).writes, []);
  // The date stays the one in the file, so a later run on another day changes nothing.
  assert.ok(readFileSync(join(root, "docs/manifesto/module/sales.md"), "utf8").includes("on 2026-01-02."));

  const edited = join(root, "docs/manifesto/module/purchase.md"), approved = join(root, "docs/manifesto/module/sales.md");
  const stale = join(root, "docs/manifesto/module/production.md");
  writeFileSync(edited, readFileSync(edited, "utf8").replace("1. D1: ", "1. D1: Founder wording. "));
  writeFileSync(approved, readFileSync(approved, "utf8").replace("status: draft", "status: approved"));
  // An untouched draft whose text no longer matches the map is refreshed.
  const was = readFileSync(stale, "utf8"), split = was.indexOf("\n---\n", 3) + 5;
  const body = was.slice(split).replace("## Out of scope", "## Out of scope\n\nOld generated text.");
  writeFileSync(stale, was.slice(0, split).replace(/revision: [0-9a-f]{64}/, "revision: " + bodyRevision(body)) + body);
  const next = plan({ root });
  assert.deepEqual(next.kept.sort(), ["docs/manifesto/module/purchase.md", "docs/manifesto/module/sales.md"]);
  assert.deepEqual(next.writes.map((write: { path: string }) => write.path), ["docs/manifesto/module/production.md", bundlePath]);
  assert.deepEqual(next.problems, []);
  apply(next);
  assert.ok(readFileSync(edited, "utf8").includes("Founder wording."));
  assert.ok(readFileSync(approved, "utf8").includes("status: approved"));
  const bundle = JSON.parse(readFileSync(join(root, bundlePath), "utf8"));
  assert.ok(bundle["module:purchase"].text.includes("Founder wording."));
  // The bundle carries the revision of the edited body, not the one left in its front matter.
  assert.notEqual(bundle["module:purchase"].revision, parseManifesto(bundle["module:purchase"].text).manifesto!.stored);
  assert.equal(bundle["module:purchase"].revision, manifestoRevision(bundle["module:purchase"].text));
  // A file that belongs to no map item is reported.
  writeFileSync(join(root, "docs/manifesto/module/not-registered.md"), "x");
  assert.deepEqual(plan({ root }).problems, ["docs/manifesto/module/not-registered.md does not belong to a registered map item"]);
});

test("the parser holds the shape: front matter, six sections in order, checkable criteria", () => {
  const good = readFileSync("docs/manifesto/module/purchase.md", "utf8");
  const problems = (text: string) => parseManifesto(text).problems;
  assert.deepEqual(problems(good), []);
  assert.deepEqual(problems(good.replace(/\n/g, "\r\n")), []);
  assert.equal(manifestoRevision(good.replace(/\n/g, "\r\n")), manifestoRevision(good));
  assert.notEqual(manifestoRevision(good.replace("D1: ", "D1: Not ")), manifestoRevision(good));
  // The front matter is not part of the revision: approving a manifesto leaves its verdicts valid.
  assert.equal(manifestoRevision(good.replace("status: draft", "status: approved")), manifestoRevision(good));
  assert.equal(parseManifesto(good.replace("status: draft", "status: approved")).manifesto!.status, "approved");
  assert.equal(parseManifesto("no front matter").manifesto, null);
  assert.equal(manifestoRevision("no front matter"), null);
  for (const [bad, why] of [
    [good.replace("status: draft", "status: done"), /status/],
    [good.replace("id: module:purchase", "id: Purchase"), /id/],
    [good.replace("part: App\n", ""), /Front matter/],
    [good.replace(/revision: .*/, "revision: abc"), /revision/],
    [good.replace("## How to check", "## Checking"), /Sections/],
    [good.replace("## Purpose", "## Out of scope").replace(/## Out of scope(?![\s\S]*## Out of scope)/, "## Purpose"), /Sections/],
    [good.replace("2. D2: ", "2. D1: "), /unique/],
    [good.replace("2. D2: ", "- "), /numbered list/],
    [good.replace(/1\. D1: .*\n2\. D2: .*\n3\. D3: .*\n/, "\n"), /no criteria/],
    [good.replace("1. D1: ", "1. D1: " + "x".repeat(400)), /over 400/],
    [good + "x".repeat(12_000), /over 12000/],
  ] as const) assert.ok(problems(bad).some(text => why.test(text)), String(why) + " · " + problems(bad).join(" "));
  const wrapped = parseManifesto(good.replace("1. D1: A posted invoice", "1. D1: A posted\n   invoice")).manifesto!;
  assert.equal(wrapped.criteria[0].text, "A posted invoice adds only the goods received.");
  assert.deepEqual(parseManifesto(good).manifesto!.criteria.map(item => item.id), ["D1", "D2", "D3"]);
  assert.equal(sections.length, 6);
  assert.equal(manifestoEditUrl("docs/manifesto/module/purchase.md"), "https://github.com/Mady356/threadflo/edit/main/docs/manifesto/module/purchase.md");
  assert.equal(sourceUrl("a".repeat(40), "app/purchase/page.tsx", "10-20"), "https://github.com/Mady356/threadflo/blob/" + "a".repeat(40) + "/app/purchase/page.tsx#L10-L20");
  assert.equal(sourceUrl("a".repeat(40), "app/[id]/page.tsx", "x"), "https://github.com/Mady356/threadflo/blob/" + "a".repeat(40) + "/app/%5Bid%5D/page.tsx");
});

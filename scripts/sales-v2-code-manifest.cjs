/** Reproducible tested operational-byte inventory. No credentials, local DB,
 * generated Next caches, QA documents or screenshot contents are inventoried. */
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  { execFileSync } = require("node:child_process"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."),
  target = path.join(root, "docs/sales-v2/evidence/tested-code-manifest.json"),
  sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex"),
  files = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { cwd: root },
  )
    .toString()
    .split("\0");
const selected = [...new Set(files)]
  .filter(
    (file) =>
      file &&
      (/^(app|components|lib|scripts|public)\//.test(file) ||
        /^supabase\/migrations\/\d+_.*\.sql$/.test(file) ||
        /^(package(?:-lock)?\.json|tsconfig\.json|next(?:\.config\.[cm]?[jt]s|-env\.d\.ts)|eslint\.config\.[cm]?[jt]s|\.eslintrc\.json)$/.test(
          file,
        )) &&
      fs.existsSync(path.join(root, file)) &&
      fs.statSync(path.join(root, file)).isFile(),
  )
  .sort();
const entries = selected.map((file) => {
  const bytes = fs.readFileSync(path.join(root, file));
  return { file, bytes: bytes.length, sha256: sha(bytes) };
});
const value = {
  scope:
    "Operational source/assets/config/tests and migration bytes. Excludes documentation/evidence, secrets, generated caches and runtime data. Not hosted/merchant acceptance.",
  fingerprint: sha(JSON.stringify(entries)),
  files: entries.length,
  entries,
};
if (process.argv.includes("--check")) {
  const saved = JSON.parse(fs.readFileSync(target, "utf8"));
  assert.equal(
    value.fingerprint,
    saved.fingerprint,
    "Operational bytes changed after the tested snapshot; rerun affected checks and regenerate the manifest",
  );
  assert.deepEqual(value.entries, saved.entries);
} else {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(value, null, 2) + "\n");
}
console.log(
  `PASS ${process.argv.includes("--check") ? "checked" : "recorded"} ${value.files} operational files; SHA256 ${value.fingerprint}`,
);

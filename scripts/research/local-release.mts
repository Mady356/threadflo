/**
 * Local release build and independent verification for disposable-account trials.
 *
 *   node --import tsx scripts/research/local-release.mts build <commit>
 *       Builds two reproducible bundles from `git archive <commit>` and a container image; writes .research-local/releases/<commit>.json
 *   node --import tsx scripts/research/local-release.mts verify <commit> <provider> [shop]
 *       Run by the reviewer from their own clean clone: rebuilds the bundles independently, compares them byte-for-byte with the
 *       running containers, checks the image, networks and runtime configuration, and prints the attestation record.
 *
 * Reproducibility, not trust in the builder, is what the reviewer relies on: the bundles are a deterministic function of the
 * commit and the lockfile. The image ID is recorded as the deployment build digest.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { egressAllowlist } from "../../lib/research/egress-proxy";

const ROOT = resolve(".");
/** System binaries only: `npm run` prepends every ancestor node_modules/.bin, and an unrelated npm package named `docker` exists there. */
export function systemBin(name: string) {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (!dir || dir.includes("node_modules")) continue;
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`${name} is not installed`);
}
const PROJECT = process.env.RESEARCH_LOCAL_PROJECT ?? "threadflo-research-local";
export const BASE_IMAGE = "node@sha256:dd9d21971ec4395903fa6143c2b9267d048ae01ca6d3ea96f16cb30df6187d94";
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const run = (cmd: string, args: string[], opts: { cwd?: string; input?: string } = {}) =>
  execFileSync(cmd.includes("/") ? cmd : systemBin(cmd), args, { cwd: opts.cwd ?? ROOT, input: opts.input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();

/** Exact environment names each container may carry. Anything else (simulators, fixtures, dev identity, extra secrets) fails. */
export const COLLECTOR_ENV = new Set(["NODE_ENV", "RESEARCH_EGRESS_PROXY", "RESEARCH_EGRESS_PROXY_REQUIRED", "RESEARCH_LIVE_MODE", "RESEARCH_LIVE_AUTHORIZATION_REF",
  "RESEARCH_LIVE_PROVIDERS", "RESEARCH_WORKER_DATABASE_URL", "RESEARCH_CREDENTIAL_PRIVATE_KEYS", "RESEARCH_CREDENTIAL_PUBLIC_KEY", "RESEARCH_REFRESH_HMAC_KEY",
  "ZOHO_RESEARCH_CLIENT_ID_IN", "ZOHO_RESEARCH_CLIENT_SECRET_IN", "ZOHO_RESEARCH_CLIENT_ID_COM", "ZOHO_RESEARCH_CLIENT_SECRET_COM", "RESEARCH_SHOPIFY_CLIENT_ID", "RESEARCH_SHOPIFY_CLIENT_SECRET",
  "RESEARCH_RAZORPAY_CLIENT_ID", "RESEARCH_RAZORPAY_CLIENT_SECRET", "PATH", "NODE_VERSION", "YARN_VERSION"]);
export const PROXY_ENV = new Set(["NODE_ENV", "RESEARCH_EGRESS_PROVIDER", "RESEARCH_EGRESS_SHOP", "PATH", "NODE_VERSION", "YARN_VERSION"]);

/** Deterministic bundles from a clean archive of the commit, resolved against the locked dependency tree. */
export function buildBundles(commit: string, out: string) {
  const full = run("git", ["rev-parse", "--verify", `${commit}^{commit}`]);
  const src = mkdtempSync(join(tmpdir(), "ttt-release-src-"));
  try {
    execFileSync(systemBin("sh"), ["-c", `"${systemBin("git")}" archive ${full} | "${systemBin("tar")}" -x -C "${src}"`], { cwd: ROOT });
    const lock = readFileSync(join(src, "package-lock.json"));
    const installed = join(ROOT, "node_modules", ".package-lock.json");
    // The local dependency tree must be the one the commit locks; otherwise the bundle is not the reviewed code.
    const installedLock = JSON.parse(readFileSync(installed, "utf8")).packages;
    const locked = JSON.parse(lock.toString()).packages;
    for (const [path, meta] of Object.entries<any>(installedLock))
      if (locked[path]?.version !== meta.version || (meta.integrity && locked[path]?.integrity !== meta.integrity)) throw new Error(`installed ${path} differs from the commit lockfile`);
    symlinkSync(join(ROOT, "node_modules"), join(src, "node_modules"));
    mkdirSync(out, { recursive: true });
    const esbuild = join(ROOT, "node_modules", ".bin", "esbuild");
    const common = ["--bundle", "--preserve-symlinks", "--platform=node", "--target=node22", "--format=esm", "--external:pg-native", "--legal-comments=none", "--charset=utf8",
      "--banner:js=import{createRequire as __cr}from'module';const require=__cr(import.meta.url);"];
    run(esbuild, ["scripts/research/research-worker.mts", ...common, `--outfile=${join(out, "research-collector.mjs")}`, "--log-level=error"], { cwd: src });
    run(esbuild, ["scripts/research/egress-proxy.mts", ...common, `--outfile=${join(out, "research-egress-proxy.mjs")}`, "--log-level=error"], { cwd: src });
    return {
      commit: full, tree: run("git", ["rev-parse", `${full}^{tree}`]), lockfileSha256: sha(lock),
      esbuild: run(esbuild, ["--version"]), baseImage: BASE_IMAGE,
      bundles: { "research-collector.mjs": sha(readFileSync(join(out, "research-collector.mjs"))), "research-egress-proxy.mjs": sha(readFileSync(join(out, "research-egress-proxy.mjs"))) },
    };
  } finally { rmSync(src, { recursive: true, force: true }); }
}

export function build(commit: string) {
  const ctx = mkdtempSync(join(tmpdir(), "ttt-release-ctx-"));
  try {
    const release = buildBundles(commit, ctx);
    writeFileSync(join(ctx, "release.json"), JSON.stringify(release, null, 2) + "\n");
    copyFileSync(join(ROOT, "deploy/research-local/Dockerfile"), join(ctx, "Dockerfile"));
    const tag = `threadflo-research-local:${release.commit.slice(0, 12)}`;
    run("docker", ["build", "--pull=false", "--network=none", "--label", `org.threadflo.research.commit=${release.commit}`, "-t", tag, ctx]);
    const imageId = run("docker", ["image", "inspect", tag, "--format", "{{.Id}}"]);
    const record = { ...release, image: tag, imageId, builtAt: new Date().toISOString() };
    mkdirSync(join(ROOT, ".research-local", "releases"), { recursive: true });
    writeFileSync(join(ROOT, ".research-local", "releases", `${release.commit}.json`), JSON.stringify(record, null, 2) + "\n");
    return record;
  } finally { rmSync(ctx, { recursive: true, force: true }); }
}

type Inspect = { Image: string; Name: string; Config: { Env: string[]; User: string; Cmd: string[] }; Mounts: unknown[];
  HostConfig: { ReadonlyRootfs: boolean; CapDrop: string[] | null; CapAdd: string[] | null; Privileged: boolean; SecurityOpt: string[] | null;
    PortBindings: Record<string, unknown> | null; NetworkMode: string; ExtraHosts: string[] | null; PidMode: string; IpcMode: string; Tmpfs?: Record<string, string> | null };
  NetworkSettings: { Networks: Record<string, unknown> } };

/** Pure check of one container's runtime configuration. Returns the list of problems (empty means it matches). */
export function checkContainer(c: Inspect, role: "collector" | "egress-proxy", expected: { imageId: string; provider: string; shop?: string; project: string }) {
  const problems: string[] = [];
  const env = Object.fromEntries(c.Config.Env.map((e) => [e.slice(0, e.indexOf("=")), e.slice(e.indexOf("=") + 1)]));
  const allowedEnv = role === "collector" ? COLLECTOR_ENV : PROXY_ENV;
  for (const name of Object.keys(env)) if (!allowedEnv.has(name)) problems.push(`unexpected environment variable ${name}`);
  if (c.Image !== expected.imageId) problems.push("container image differs from the verified release");
  if (env.NODE_ENV !== "production") problems.push("NODE_ENV must be production");
  if (c.Config.User !== "node") problems.push("must run as the unprivileged node user");
  if (!c.HostConfig.ReadonlyRootfs) problems.push("root filesystem must be read-only");
  if (!(c.HostConfig.CapDrop ?? []).includes("ALL") || (c.HostConfig.CapAdd ?? []).length) problems.push("all capabilities must be dropped");
  if (c.HostConfig.Privileged) problems.push("must not be privileged");
  if (!(c.HostConfig.SecurityOpt ?? []).some((o) => /^no-new-privileges(:true)?$/.test(o))) problems.push("no-new-privileges is required");
  if (Object.keys(c.HostConfig.PortBindings ?? {}).length) problems.push("no published ports");
  if ((c.HostConfig.ExtraHosts ?? []).length) problems.push("no extra hosts");
  if (c.HostConfig.PidMode === "host" || c.HostConfig.IpcMode === "host") problems.push("no host namespaces");
  if (c.Mounts.length) problems.push("no bind mounts or volumes");
  const nets = Object.keys(c.NetworkSettings.Networks).sort();
  const want = (role === "collector" ? ["collector-internal"] : ["collector-internal", "egress"]).map((n) => `${expected.project}_${n}`).sort();
  if (nets.join() !== want.join()) problems.push(`networks must be exactly ${want.join(", ")}`);
  const script = role === "collector" ? "/app/research-collector.mjs" : "/app/research-egress-proxy.mjs";
  if (c.Config.Cmd?.[0] !== "node" || c.Config.Cmd?.[1] !== script) problems.push(`command must run ${script}`);
  if (role === "collector") {
    if (env.RESEARCH_LIVE_MODE && env.RESEARCH_LIVE_MODE !== "disabled") problems.push("live research must remain disabled");
    if (env.RESEARCH_LIVE_AUTHORIZATION_REF) problems.push("live authorization must remain unset");
    if (env.RESEARCH_EGRESS_PROXY !== "http://egress-proxy:3128" || env.RESEARCH_EGRESS_PROXY_REQUIRED !== "1") problems.push("collector must require the egress proxy");
    if (env.RESEARCH_LIVE_PROVIDERS !== expected.provider) problems.push("collector live provider differs from the approved provider");
  } else {
    if (env.RESEARCH_EGRESS_PROVIDER !== expected.provider || (env.RESEARCH_EGRESS_SHOP || undefined) !== expected.shop) problems.push("proxy provider differs from the approval");
    try { egressAllowlist(expected.provider, expected.shop); } catch (e) { problems.push((e as Error).message); }
  }
  return problems;
}

export function verify(commit: string, provider: string, shop?: string) {
  const full = run("git", ["rev-parse", "--verify", `${commit}^{commit}`]);
  const recordFile = join(ROOT, ".research-local", "releases", `${full}.json`);
  if (!existsSync(recordFile)) throw new Error("no build record for this commit");
  const record = JSON.parse(readFileSync(recordFile, "utf8"));
  const out = mkdtempSync(join(tmpdir(), "ttt-release-verify-"));
  const problems: string[] = [];
  try {
    const rebuilt = buildBundles(full, out);
    for (const [file, hash] of Object.entries(rebuilt.bundles)) if (record.bundles[file] !== hash) problems.push(`${file} is not reproducible from ${full}`);
    for (const network of ["collector-internal", "egress"]) {
      const id = `${PROJECT}_${network}`;
      const internal = run("docker", ["network", "inspect", "--format", "{{.Internal}}", id]);
      if (internal !== "true") problems.push(`${id} must be an internal Docker network`);
    }
    for (const role of ["collector", "egress-proxy"] as const) {
      const name = run("docker", ["ps", "-q", "--filter", `label=com.docker.compose.project=${PROJECT}`, "--filter", `label=com.docker.compose.service=${role}`]);
      if (!name || name.includes("\n")) { problems.push(`exactly one running ${role} container is required`); continue; }
      const c = JSON.parse(run("docker", ["inspect", name]))[0] as Inspect;
      problems.push(...checkContainer(c, role, { imageId: record.imageId, provider, shop, project: PROJECT }).map((p) => `${role}: ${p}`));
      const file = role === "collector" ? "research-collector.mjs" : "research-egress-proxy.mjs";
      const inside = run("docker", ["exec", name, "sha256sum", `/app/${file}`]).split(/\s+/)[0];
      if (inside !== rebuilt.bundles[file]) problems.push(`${role}: running bundle differs from the independent rebuild`);
    }
  } finally { rmSync(out, { recursive: true, force: true }); }
  const attestation = { commit: full, tree: record.tree, buildDigest: record.imageId, bundles: record.bundles, provider, shop: shop ?? null,
    project: PROJECT, verifiedAt: new Date().toISOString(), verifier: process.env.USER ?? "unknown", problems };
  return { ...attestation, reference: `local-verify:sha256:${sha(JSON.stringify(attestation))}` };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, commit, provider, shop] = process.argv.slice(2);
  if (cmd === "build" && commit) console.log(JSON.stringify(build(commit), null, 2));
  else if (cmd === "verify" && commit && provider) {
    const result = verify(commit, provider, shop);
    console.log(JSON.stringify(result, null, 2));
    if (result.problems.length) process.exit(1);
  } else {
    console.error("usage: build <commit> | verify <commit> <provider> [shop]");
    process.exit(2);
  }
}

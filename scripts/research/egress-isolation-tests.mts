// Collector network isolation and local release verification. No provider is contacted:
// refusals are checked against real names, and the allowed path tunnels only to local test servers.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createTcpServer, connect, type AddressInfo, type Server as TcpServer } from "node:net";
import { createServer as createTlsServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEgressProxy, egressAllowlist, type EgressDecision } from "../../lib/research/egress-proxy";
import { ZOHO_DATA_CENTRES } from "../../lib/research/adapters/zoho";
import { TRIAL_CONSTANTS as C } from "../../lib/research/trial-rules";
import { pinnedHttpsTransport } from "../../lib/research/http";
import { buildBundles, checkContainer, systemBin } from "./local-release.mts";

const mode = process.argv[2];
const listen = (s: TcpServer | ReturnType<typeof createTlsServer>) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));
const limits = { maxBytes: 1 << 20, timeoutMs: 5000 };
const liveEnv = { NODE_ENV: "production", RESEARCH_LIVE_MODE: "authorized", RESEARCH_LIVE_AUTHORIZATION_REF: "synthetic-isolation-test" };

/** A fake proxy that resolves the allowed name to a local TLS server (test-only; production never overrides resolution). */
async function fakeTunnel(allow: string[], target: number, decisions: EgressDecision[]) {
  const proxy = createEgressProxy({ allow, resolve: async () => [{ address: "93.184.216.34", family: 4 }], log: (d) => decisions.push(d),
    connectTo: () => connect({ host: "127.0.0.1", port: target }) });
  return { proxy, port: await listen(proxy) };
}

// Child mode: the transport through the tunnel, with the test CA trusted via NODE_EXTRA_CA_CERTS by the parent.
if (mode === "--child-transport") {
  const [, , , proxyPort] = process.argv;
  Object.assign(process.env, liveEnv, { RESEARCH_EGRESS_PROXY: `http://127.0.0.1:${proxyPort}`, RESEARCH_EGRESS_PROXY_REQUIRED: "1" });
  const r = await pinnedHttpsTransport({ method: "GET", url: "https://www.zohoapis.in/books/v3/organizations" }, limits);
  console.log(JSON.stringify({ status: r.status, body: Buffer.from(r.bytes).toString() }));
  process.exit(0);
}

let passed = 0;
const pass = (n: string) => { passed++; console.log(`PASS ${n}`); };
const work = mkdtempSync(join(tmpdir(), "ttt-egress-"));
try {
  // E01 allowlists are exactly the reviewed trial origins
  for (const [dc, d] of Object.entries(ZOHO_DATA_CENTRES)) assert.deepEqual(egressAllowlist(`zoho.books.${dc}`), [d.accounts, d.api]);
  assert.deepEqual(egressAllowlist("razorpay.research"), [new URL(C.razorpayApi).host, new URL(C.razorpayAuth).host]);
  assert.deepEqual(egressAllowlist("shiprocket"), [new URL(C.shiprocketApi).host]);
  assert.deepEqual(egressAllowlist("delhivery.staging"), [new URL(C.delhiveryStaging).host]);
  assert.deepEqual(egressAllowlist("meta.ads"), [new URL(C.metaGraph).host]);
  assert.deepEqual(egressAllowlist("shopify.research", "threadflo-test-textiles.myshopify.com"), ["threadflo-test-textiles.myshopify.com"]);
  for (const bad of [["shopify.research", undefined], ["shopify.research", "evil.com"], ["delhivery", undefined], ["synthetic.shiprocket", undefined], ["tally.bridge", undefined]] as const)
    assert.throws(() => egressAllowlist(bad[0], bad[1]));
  pass("E01 one-provider allowlists equal the reviewed trial origins; production Delhivery, synthetic and Tally have none");

  // E02 refusals happen before any DNS lookup or connection
  const decisions: EgressDecision[] = [];
  let resolved = 0;
  const proxy = createEgressProxy({ allow: egressAllowlist("zoho.books.in"), log: (d) => decisions.push(d),
    resolve: async (h) => { resolved++; return h === "accounts.zoho.in" ? [{ address: "10.0.0.5", family: 4 }] : [{ address: "93.184.216.34", family: 4 }, { address: "192.168.1.9", family: 4 }]; } });
  const port = await listen(proxy);
  const connectVia = (target: string) => new Promise<string>((resolve) => {
    const s = connect({ host: "127.0.0.1", port }, () => s.write(`CONNECT ${target} HTTP/1.1\r\nhost: ${target}\r\n\r\n`));
    let head = "";
    s.on("data", (c) => { head += c; if (head.includes("\r\n\r\n")) { s.destroy(); resolve(head.split("\r\n")[0]); } });
    s.on("close", () => resolve(head.split("\r\n")[0]));
  });
  const refused = ["api.supabase.com:443", "zfxfexample.supabase.co:443", "app.threadflo.in:443", "satvaseekr-os.vercel.app:443", "host.docker.internal:443",
    "localhost:443", "db:5432", "169.254.169.254:80", "1.1.1.1:443", "[::1]:443", "www.zohoapis.in:80", "www.zohoapis.in.:443", "graph.facebook.com:443", "zohoapis.in:443"];
  for (const t of refused) assert.match(await connectVia(t), /403|^$/, t);
  assert.equal(resolved, 0, "no refused destination is ever resolved");
  assert.match(await connectVia("accounts.zoho.in:443"), /403/, "allowed name resolving to a private address");
  assert.match(await connectVia("www.zohoapis.in:443"), /403/, "mixed public/private answers (rebinding)");
  const plain = await fetch(`http://127.0.0.1:${port}/`, { headers: { host: "www.zohoapis.in" } });
  assert.equal(plain.status, 405);
  assert.ok(decisions.every((d) => !d.allowed) && decisions.length === refused.length + 3);
  assert.ok(decisions.every((d) => !JSON.stringify(d).includes("authorization")));
  proxy.close();
  pass("E02 operational, internal, metadata, IP-literal, wrong-port, other-provider and rebinding destinations are refused");

  // E03 TLS through the tunnel: certificate and hostname are verified; trusted CA succeeds
  execFileSync(systemBin("openssl"), ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=www.zohoapis.in",
    "-addext", "subjectAltName=DNS:www.zohoapis.in", "-keyout", join(work, "key.pem"), "-out", join(work, "cert.pem")], { stdio: "ignore" });
  execFileSync(systemBin("openssl"), ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=wrong.example",
    "-addext", "subjectAltName=DNS:wrong.example", "-keyout", join(work, "wkey.pem"), "-out", join(work, "wcert.pem")], { stdio: "ignore" });
  const tls = createTlsServer({ key: readFileSync(join(work, "key.pem")), cert: readFileSync(join(work, "cert.pem")) }, (req, res) => res.end(`ok ${req.url}`));
  const tlsPort = await listen(tls);
  const wrong = createTlsServer({ key: readFileSync(join(work, "wkey.pem")), cert: readFileSync(join(work, "wcert.pem")) }, (_q, res) => res.end("impostor"));
  const wrongPort = await listen(wrong);
  const d3: EgressDecision[] = [];
  const good = await fakeTunnel(["www.zohoapis.in"], tlsPort, d3);
  const bad = await fakeTunnel(["www.zohoapis.in"], wrongPort, d3);
  // Async: the in-process proxy must keep serving while the child runs.
  const child = (proxyPort: number, ca: string) => new Promise<{ status: number; stdout: string; stderr: string }>((resolve) =>
    execFile(process.execPath, ["--import", "tsx", "scripts/research/egress-isolation-tests.mts", "--child-transport", String(proxyPort)],
      { env: { ...process.env, NODE_EXTRA_CA_CERTS: ca }, encoding: "utf8", timeout: 20_000 },
      (e, stdout, stderr) => resolve({ status: e ? (typeof e.code === "number" ? e.code : 1) : 0, stdout, stderr })));
  const ok = await child(good.port, join(work, "cert.pem"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout.trim().split("\n").at(-1)!), { status: 200, body: "ok /books/v3/organizations" });
  const untrusted = await child(good.port, join(work, "wcert.pem"));
  assert.notEqual(untrusted.status, 0, "untrusted certificate must fail");
  const impostor = await child(bad.port, join(work, "wcert.pem"));
  assert.notEqual(impostor.status, 0, "certificate for another hostname must fail");
  assert.match(impostor.stderr, /altnames|hostname|ERR_TLS_CERT_ALTNAME_INVALID/i);
  good.proxy.close(); bad.proxy.close(); tls.close(); wrong.close();
  pass("E03 the collector transport tunnels through the proxy and still verifies the provider certificate and hostname");

  // E04 the transport fails closed without the proxy, and when the proxy refuses
  const keys = [...Object.keys(liveEnv), "RESEARCH_EGRESS_PROXY", "RESEARCH_EGRESS_PROXY_REQUIRED"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  Object.assign(process.env, liveEnv, { RESEARCH_EGRESS_PROXY_REQUIRED: "1" });
  delete process.env.RESEARCH_EGRESS_PROXY;
  await assert.rejects(pinnedHttpsTransport({ method: "GET", url: "https://www.zohoapis.in/x" }, limits), /egress proxy is required/);
  const refuser = createEgressProxy({ allow: [], log: () => {} });
  process.env.RESEARCH_EGRESS_PROXY = `http://127.0.0.1:${await listen(refuser)}`;
  await assert.rejects(pinnedHttpsTransport({ method: "GET", url: "https://www.zohoapis.in/x" }, limits), /refused this destination/);
  refuser.close();
  for (const k of keys) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  await assert.rejects(pinnedHttpsTransport({ method: "GET", url: "https://www.zohoapis.in/x" }, limits), /isolated production runtime/, "development still never egresses");
  pass("E04 the collector transport refuses without the required proxy, on proxy refusal, and outside production");

  // E05 runtime-configuration checks reject drift
  const project = "threadflo-research-local";
  const baseline = {
    Image: "sha256:" + "a".repeat(64), Name: "/c", Mounts: [],
    Config: { User: "node", Cmd: ["node", "/app/research-collector.mjs", "--session"], Env: ["NODE_ENV=production", "RESEARCH_EGRESS_PROXY=http://egress-proxy:3128", "RESEARCH_EGRESS_PROXY_REQUIRED=1", "RESEARCH_LIVE_PROVIDERS=zoho.books.in", "PATH=/usr/bin"] },
    HostConfig: { ReadonlyRootfs: true, CapDrop: ["ALL"], CapAdd: null, Privileged: false, SecurityOpt: ["no-new-privileges:true"], PortBindings: {}, NetworkMode: "x", ExtraHosts: null, PidMode: "", IpcMode: "private" },
    NetworkSettings: { Networks: { [`${project}_collector-internal`]: {} } },
  };
  const expect = { imageId: baseline.Image, provider: "zoho.books.in", project };
  assert.deepEqual(checkContainer(baseline, "collector", expect), []);
  const drift: [string, (c: any) => void][] = [
    ["simulators", (c) => c.Config.Env.push("RESEARCH_SIMULATORS=1")], ["dev identity", (c) => c.Config.Env.push("RESEARCH_DEV_IDENTITY=1")],
    ["writable", (c) => { c.HostConfig.ReadonlyRootfs = false; }], ["cap", (c) => { c.HostConfig.CapAdd = ["NET_ADMIN"]; }],
    ["egress network", (c) => { c.NetworkSettings.Networks[`${project}_egress`] = {}; }], ["image", (c) => { c.Image = "sha256:" + "b".repeat(64); }],
    ["mount", (c) => { c.Mounts = [{ Source: "/Users" }]; }], ["port", (c) => { c.HostConfig.PortBindings = { "80/tcp": [] }; }],
    ["provider", (c) => { c.Config.Env[3] = "RESEARCH_LIVE_PROVIDERS=zoho.books.in,meta.ads"; }], ["proxy optional", (c) => { c.Config.Env[2] = "RESEARCH_EGRESS_PROXY_REQUIRED=0"; }],
    ["root", (c) => { c.Config.User = "root"; }], ["host pid", (c) => { c.HostConfig.PidMode = "host"; }], ["dev mode", (c) => { c.Config.Env[0] = "NODE_ENV=development"; }],
    ["live mode", (c) => c.Config.Env.push("RESEARCH_LIVE_MODE=authorized")],
    ["live authorization", (c) => c.Config.Env.push("RESEARCH_LIVE_AUTHORIZATION_REF=unexpected")],
    ["extra secret", (c) => c.Config.Env.push("SUPABASE_SERVICE_ROLE_KEY=x")],
  ];
  for (const [name, mutate] of drift) {
    const c = structuredClone(baseline);
    mutate(c);
    assert.ok(checkContainer(c, "collector", expect).length > 0, name);
  }
  pass("E05 release verification rejects simulator/dev settings, extra secrets, writable or privileged containers, extra networks, mounts, ports and image drift");

  // E06 bundles are reproducible from the commit
  const a = buildBundles("HEAD", join(work, "a")), b = buildBundles("HEAD", join(work, "b"));
  assert.deepEqual(a.bundles, b.bundles);
  assert.ok(!readFileSync(join(work, "a", "research-collector.mjs"), "utf8").includes(tmpdir()), "no build path embedded");
  pass("E06 two independent builds of HEAD produce byte-identical collector and proxy bundles");

  // E07 real Docker networks: the collector network has no route out except the proxy
  if (spawnSync(systemBin("docker"), ["info"], { stdio: "ignore" }).status !== 0) { console.log("SKIP E07 docker unavailable"); }
  else {
    const testProject = `ttt-isolation-${process.pid}`;
    const ctx = join(work, "a");
    writeFileSync(join(ctx, "release.json"), "{}\n");
    execFileSync(systemBin("cp"), ["deploy/research-local/Dockerfile", join(ctx, "Dockerfile")]);
    const image = `ttt-isolation-test:${process.pid}`;
    execFileSync(systemBin("docker"), ["build", "-q", "--pull=false", "--network=none", "-t", image, ctx], { stdio: "ignore" });
    const env = { ...process.env, RESEARCH_LOCAL_IMAGE: image, RESEARCH_LOCAL_OWNER_PASSWORD: "synthetic-test-only", RESEARCH_EGRESS_PROVIDER: "zoho.books.in", RESEARCH_LOCAL_DB_PORT: "0",
      RESEARCH_WORKER_DATABASE_URL: "postgresql://unused@db/research", RESEARCH_CREDENTIAL_PRIVATE_KEYS: "unused", RESEARCH_CREDENTIAL_PUBLIC_KEY: "unused" };
    const compose = (...args: string[]) => execFileSync(systemBin("docker"), ["compose", "-p", testProject, "-f", "deploy/research-local/compose.yaml", ...args], { env, stdio: "pipe" });
    try {
      compose("up", "-d", "db");
      compose("--profile", "session", "up", "-d", "--no-deps", "egress-proxy");
      const probe = `
        const net=require("net");
        const tcp=(h,p)=>new Promise(r=>{const s=net.connect({host:h,port:p});const t=setTimeout(()=>{s.destroy();r("timeout")},4000);s.on("connect",()=>{clearTimeout(t);s.destroy();r("open")});s.on("error",e=>{clearTimeout(t);r(e.code||"error")})});
        const via=(t)=>new Promise(r=>{const s=net.connect({host:"egress-proxy",port:3128},()=>s.write("CONNECT "+t+" HTTP/1.1\\r\\n\\r\\n"));let h="";s.on("data",c=>{h+=c;if(h.includes("\\r\\n\\r\\n")){s.destroy();r(h.split("\\r\\n")[0])}});s.on("error",e=>r(e.code));setTimeout(()=>{s.destroy();r("timeout")},6000)});
        (async()=>{const out={};
          for(let i=0;i<30&&(out.db=await tcp("db",5432))!=="open";i++) await new Promise(r=>setTimeout(r,1000));
          out.internet=await tcp("1.1.1.1",443); out.dns=await tcp("8.8.8.8",53); out.host=await tcp("host.docker.internal",55432);
          out.gateway=await tcp("172.17.0.1",5432); out.metadata=await tcp("169.254.169.254",80);
          out.supabase=await via("api.supabase.com:443"); out.vercel=await via("app.threadflo.in:443"); out.otherProvider=await via("graph.facebook.com:443");
          out.ipLiteral=await via("1.1.1.1:443"); out.plainPort=await via("www.zohoapis.in:80");
          console.log(JSON.stringify(out));})()`;
      const out = JSON.parse(execFileSync(systemBin("docker"), ["run", "--rm", "--network", `${testProject}_collector-internal`, "--read-only", "--cap-drop", "ALL", image, "node", "-e", probe], { encoding: "utf8" }).trim());
      assert.equal(out.db, "open", "collector reaches the research DB");
      for (const k of ["internet", "dns", "host", "gateway", "metadata"]) assert.notEqual(out[k], "open", `${k} must be unreachable`);
      for (const k of ["supabase", "vercel", "otherProvider", "ipLiteral", "plainPort"]) assert.match(out[k], /403/, k);
      pass(`E07 Docker isolation: DB reachable; internet, DNS, host, gateway and metadata unreachable; proxy refuses operational and other destinations (${JSON.stringify(out)})`);
    } finally {
      spawnSync(systemBin("docker"), ["compose", "-p", testProject, "-f", "deploy/research-local/compose.yaml", "--profile", "session", "down", "-v", "--remove-orphans"], { env, stdio: "ignore" });
      spawnSync(systemBin("docker"), ["image", "rm", "-f", image], { stdio: "ignore" });
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`${passed}/7 egress isolation and release verification checks passed`);
if (passed !== 7) process.exit(1);

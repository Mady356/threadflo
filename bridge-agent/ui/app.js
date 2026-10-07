// Threadflo Bridge window. Talks only to Bridge's own commands (no network access from here).
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);

function ago(secs) {
  if (!secs) return "";
  const s = Math.max(0, Math.round(Date.now() / 1000 - secs));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} hr ago`;
}

function text(el, value) { el.textContent = value ?? ""; }

function render(s) {
  $("pair").hidden = s.paired;
  $("status").hidden = !s.paired;
  $("revoked").hidden = !s.revoked;
  if (!s.paired) return;

  text($("device-name"), s.deviceName || "This computer");
  text($("org"), s.businessName ? `Connected to ${s.businessName}` : "Connected to Threadflo");
  const dot = $("pill").querySelector(".dot");
  dot.className = `dot ${s.online ? "on" : "off"}`;
  text($("pill-text"), s.online ? "Online" : "Offline");
  text($("status-line"), s.printing ? `Printing ${s.printing}` : s.online
    ? "Bridge is running in the background. You can close this window."
    : `Can't reach Threadflo${s.lastContact ? ` (last contact ${ago(s.lastContact)})` : ""}. Printing continues; other work waits until the connection is back.`);

  const folders = s.foldersToApprove || [];
  $("folders").hidden = folders.length === 0;
  const fl = $("folder-list");
  fl.replaceChildren(...folders.map((f) => { const li = document.createElement("li"); li.textContent = f; return li; }));

  const list = $("printers");
  if (!s.printers.length) {
    const li = document.createElement("li");
    li.textContent = "No printers found yet.";
    list.replaceChildren(li);
  } else {
    list.replaceChildren(...s.printers.map((p) => {
      const li = document.createElement("li");
      const d = document.createElement("span"); d.className = `dot ${p.status === "online" ? "on" : "off"}`;
      const n = document.createElement("span"); n.textContent = p.systemName;
      const m = document.createElement("span"); m.className = "meta"; m.textContent = p.isDefault ? "Default" : p.status === "online" ? "" : p.status;
      li.append(d, n, m);
      return li;
    }));
  }

  const q = [];
  if (s.pendingJobs) q.push(`${s.pendingJobs} job${s.pendingJobs === 1 ? "" : "s"} in progress`);
  if (s.pendingReports) q.push(`${s.pendingReports} result${s.pendingReports === 1 ? "" : "s"} waiting to send`);
  if (s.autostart === false) q.push("Not set to start with the computer");
  $("queue").hidden = q.length === 0;
  text($("queue"), q.join(" · "));
  text($("version"), `Threadflo Bridge ${s.version}`);
}

// Pairing code: TF-XXX-XXX as you type.
$("code").addEventListener("input", (e) => {
  const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^TF/, "").slice(0, 6);
  e.target.value = raw.length ? `TF-${raw.slice(0, 3)}${raw.length > 3 ? `-${raw.slice(3)}` : ""}` : "";
});

$("pair-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("pair-btn");
  btn.disabled = true; btn.textContent = "Pairing…";
  $("pair-error").hidden = true;
  try {
    render(await invoke("pair_device", { code: $("code").value, name: $("name").value }));
  } catch (err) {
    text($("pair-error"), String(err));
    $("pair-error").hidden = false;
  } finally {
    btn.disabled = false; btn.textContent = "Pair computer";
  }
});

$("allow-folders").addEventListener("click", async () => {
  const folders = [...$("folder-list").children].map((li) => li.textContent);
  render(await invoke("approve_folders", { folders }));
});
$("refresh").addEventListener("click", () => invoke("refresh_printers"));
$("open-web").addEventListener("click", () => invoke("open_web", { path: "/" }));
$("unpair").addEventListener("click", async () => {
  if (confirm("Remove this computer from Threadflo Bridge? It will stop printing and syncing until you pair it again.")) {
    render(await invoke("unpair_device"));
  }
});

(async () => {
  $("name").value = await invoke("suggested_name").catch(() => "");
  render(await invoke("get_status"));
  await listen("bridge://status", (e) => render(e.payload));
})();

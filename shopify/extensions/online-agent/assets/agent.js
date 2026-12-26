/*
 * Threadflo's online agent on a shop's own Shopify pages. It draws a small button and a chat, and nothing else on the page changes.
 * No cookies and no tracking. The page asks once whether the shop has the agent on; nothing is sent about the shopper until she writes.
 * The chat stays in this tab.
 * The shopper puts a piece in the bag herself. That line carries a short code (_threadflo_chat), so the shop can see the chat helped.
 * Everything from the network is written as plain text, never as HTML.
 */
(() => {
  const API = "https://app.threadflo.in/api/shop-chat";
  const WORDS = {
    en: { ask: "Ask us", ai: "AI assistant", close: "Close chat", write: "Write a message", send: "Send", busy: "Writing", hello: "Hello! Ask me about a piece, your size, or when it leaves the shop. English, Hindi or Hinglish.", care: "An AI answers and can be wrong. The shop can read this chat for 30 days. Please don't share your phone, address or card.", person: "Message the shop",
      size: "Choose a size", one: "Choose one", add: "Add to bag", adding: "Adding…", added: "In your bag", bag: "View bag", see: "See this piece", more: "More on its page", gone: "Sold out online", again: "Try again", failed: "That did not work. Check your internet and try again.", notAdded: "It could not be added here. Open the piece and try there.",
      ready: "In the shop now. Leaves by {d}.", here: "In the shop now.", made: "Made after you order. Leaves the shop by {d}.", shopHas: "{s} is sold out online, but the shop has one.", ask4: "Ask for it", start: ["Something for a wedding", "Kurta under ₹3,000", "Can I exchange?"], page: ["Which size for me?", "When will it leave the shop?", "How do I wash this?"], no: {} },
    hi: { ask: "पूछिए", ai: "AI सहायक", close: "चैट बंद करें", write: "संदेश लिखिए", send: "भेजें", busy: "लिख रहे हैं", hello: "नमस्ते! किसी कपड़े, अपने साइज़ या कब निकलेगा, इसके बारे में पूछिए। हिंदी, Hinglish या English में।", care: "जवाब AI देता है और गलत हो सकता है। दुकान यह चैट 30 दिन तक पढ़ सकती है। फ़ोन, पता या कार्ड न लिखें।", person: "दुकान से बात करें",
      size: "साइज़ चुनिए", one: "एक चुनिए", add: "बैग में डालें", adding: "डाल रहे हैं…", added: "बैग में है", bag: "बैग देखें", see: "यह कपड़ा देखें", more: "और इसके पेज पर", gone: "ऑनलाइन खत्म", again: "फिर कोशिश करें", failed: "यह नहीं हुआ। इंटरनेट देखकर फिर कोशिश करें।", notAdded: "यहाँ से नहीं जुड़ा। कपड़े का पेज खोलकर कोशिश करें।",
      ready: "दुकान में है। {d} तक निकलेगा।", here: "दुकान में है।", made: "ऑर्डर के बाद बनेगा। {d} तक निकलेगा।", shopHas: "{s} ऑनलाइन खत्म है, पर दुकान में एक है।", ask4: "इसके लिए पूछें", start: ["शादी के लिए कुछ", "₹3,000 तक कुर्ता", "क्या बदल सकते हैं?"], page: ["मेरा साइज़ कौन सा है?", "यह कब निकलेगा?", "इसे कैसे धोएँ?"],
      no: { off: "यह सहायक अभी उपलब्ध नहीं है।", busy: "एक पल, पिछला जवाब लिखा जा रहा है।", slow: "आज के लिए बहुत संदेश हो गए। दुकान आपकी मदद कर सकती है।", resting: "सहायक आज आराम कर रहा है। दुकान आपकी मदद कर सकती है।", down: "अभी जवाब नहीं दे सका। फिर कोशिश करें।" } },
  };
  const CSS = `:host{all:initial;font-family:inherit}*{box-sizing:border-box;margin:0;font:inherit;letter-spacing:normal;color:inherit}
.box{font:400 15px/1.45 var(--font,system-ui,sans-serif);color:#1d1d1f;-webkit-font-smoothing:antialiased}
button,a{cursor:pointer}button{background:none;border:0;padding:0}:focus-visible{outline:2px solid var(--line);outline-offset:2px}
.launch{position:fixed;bottom:calc(var(--lift) + env(safe-area-inset-bottom,0px));right:16px;z-index:2147483000;display:flex;align-items:center;gap:8px;min-height:48px;padding:0 18px 0 14px;border-radius:24px;background:var(--c);color:var(--on);font-weight:600;box-shadow:0 2px 10px #0003}.left .launch{right:auto;left:16px}
.panel{position:fixed;z-index:2147483000;right:16px;bottom:16px;width:380px;height:560px;height:min(640px,calc(100dvh - 32px));display:flex;flex-direction:column;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 8px 40px #0000002e}.left .panel{right:auto;left:16px}[hidden]{display:none!important}
.in .panel{position:static;width:100%;height:100%;box-shadow:none;border-radius:0}
@media(max-width:480px){.panel{inset:auto 0 0 0!important;width:100%;height:min(92dvh,var(--view,92dvh));border-radius:16px 16px 0 0}.in .panel{height:100%;border-radius:0}}
header{display:flex;align-items:center;gap:8px;padding:12px 8px 12px 16px;border-bottom:1px solid #ececec}header div{flex:1;min-width:0}header strong{display:block;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}header small{font-size:12px;color:#666}
.x{width:44px;height:44px;display:grid;place-items:center;border-radius:50%}
.talk{position:relative;flex:1;overflow-y:auto;overscroll-behavior:contain;padding:16px;display:flex;flex-direction:column;gap:10px}
.say{max-width:86%;padding:9px 13px;border-radius:16px;background:#f3f3f4;white-space:pre-line;overflow-wrap:anywhere;align-self:flex-start;border-bottom-left-radius:5px}.me{align-self:flex-end;background:var(--c);color:var(--on);border-radius:16px 16px 5px 16px}
.dots{display:flex;gap:4px;padding:14px}.dots i{width:6px;height:6px;border-radius:50%;background:#888;animation:b 1s infinite}.dots i:nth-child(2){animation-delay:.15s}.dots i:nth-child(3){animation-delay:.3s}@keyframes b{50%{opacity:.25}}@media(prefers-reduced-motion:reduce){.dots i{animation:none}}
.piece{display:grid;grid-template-columns:92px 1fr;gap:12px;padding:10px;border:1px solid #e6e6e6;border-radius:14px}.piece img,.blank{width:92px;height:116px;border-radius:9px;object-fit:cover;background:#f3f3f4}.piece h3{font-weight:600;font-size:15px;line-height:1.35}.piece h3 a{text-decoration:none}.piece h3 a:hover{text-decoration:underline}
.sizes{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.sizes button{min-width:44px;min-height:40px;padding:0 11px;border:1px solid #cfcfcf;border-radius:10px}.sizes [aria-pressed=true]{border-color:var(--line);box-shadow:inset 0 0 0 1px var(--line);font-weight:600}.sizes :disabled{color:#999;text-decoration:line-through;cursor:default}
.note{margin-top:7px;font-size:13px;color:#555}.note a{color:inherit;font-weight:600}.add{width:100%;min-height:44px;margin-top:9px;border-radius:11px;background:var(--c);color:var(--on);font-weight:600}.add:disabled{background:#eee;color:#666;cursor:default}.more{display:inline-flex;align-items:center;min-height:44px;font-weight:600}
.picks{display:flex;flex-wrap:wrap;gap:8px}.picks button,.wa{min-height:44px;padding:0 14px;border:1px solid #d5d5d5;border-radius:22px;text-align:left}.wa{align-self:flex-start;display:inline-flex;align-items:center;font-weight:600;text-decoration:none}
form{display:flex;gap:8px;padding:10px 12px 6px;border-top:1px solid #ececec}input{flex:1;min-width:0;height:44px;padding:0 14px;border:1px solid #d5d5d5;border-radius:22px;background:#fff;font-size:16px;outline-offset:0}.go{flex:none;width:44px;height:44px;border-radius:50%;background:var(--c);color:var(--on);display:grid;place-items:center}.go:disabled{opacity:.45;cursor:default}
.foot{display:flex;align-items:center;gap:14px;padding:0 16px max(8px,env(safe-area-inset-bottom));font-size:12px;line-height:1.35;color:#666}.foot span{flex:1}.foot a{display:inline-flex;align-items:center;min-height:44px;font-weight:600;color:#1d1d1f}`;
  const PATHS = { chat: "M4 5h16v11H9l-5 4z", x: "M6 6l12 12M18 6L6 18", go: "M12 19V5M6 11l6-6 6 6" };
  const icon = (d) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS(s.namespaceURI, "path"); for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: 20, height: 20, fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v); p.setAttribute("d", PATHS[d]); s.append(p); return s; };
  const h = (tag, props, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props || {})) if (k.startsWith("on")) e[k] = v; else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v); e.append(...kids.filter((x) => x !== null && x !== undefined && x !== false)); return e; };
  /** Dark words on a light colour and light words on a dark one, whatever colour the shop picks. */
  const over = (c) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(c.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#1d1d1f" : "#fff"; };
  const web = (url, hosts) => { try { const u = new URL(url, location.href); return (u.protocol === "https:" || u.origin === location.origin || u.protocol === "data:") && (!hosts || hosts.includes(u.hostname)) ? u.href : null; } catch { return null; } };

  function start(o) {
    const lang = String(o.language || "en").slice(0, 2), t = WORDS[lang] || WORDS.en, root = o.root || "/", key = `threadflo-agent:${o.shop}`, colour = /^#[0-9a-f]{6}$/i.test(o.colour || "") ? o.colour : "#1d1d1f";
    let lines = [], chat = null, ref = null, busy = false, opened = false;
    const keep = () => { if (o.keep === false) return; try { sessionStorage.setItem(key, JSON.stringify({ chat, ref, lines: lines.slice(-30) })); } catch { /* private window: the chat lasts as long as the page */ } };
    try { const s = o.keep === false ? null : JSON.parse(sessionStorage.getItem(key)); if (s && Array.isArray(s.lines)) ({ lines, chat, ref } = s); } catch { /* nothing kept */ }
    const post = o.send || (async (body) => {
      const r = await fetch(API, { method: "POST", credentials: "omit", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body), signal: AbortSignal.timeout ? AbortSignal.timeout(32000) : undefined }), j = await r.json().catch(() => null);
      if (!r.ok || !j) throw Object.assign(Error((j && j.error) || t.failed), { code: j && j.code });
      return j;
    });
    const item = o.item || (async (handle) => { const r = await fetch(`${root}products/${encodeURIComponent(handle)}.js`); if (!r.ok) throw Error(); return r.json(); });
    const put = o.add || (async (id, code) => { const r = await fetch(`${root}cart/add.js`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ items: [{ id, quantity: 1, properties: code ? { _threadflo_chat: code } : {} }] }) }); if (!r.ok) throw Error(r.status === 422 ? t.gone : t.notAdded); });
    const money = (minor) => { const c = o.currency || "INR"; return new Intl.NumberFormat(c === "INR" ? "en-IN" : lang, { style: "currency", currency: c, minimumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100); };
    const day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(lang === "hi" ? "hi-IN" : "en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
    const outside = (href, words, cls) => h("a", { href, target: "_blank", rel: "noopener noreferrer", class: cls }, words);

    const talk = h("div", { class: "talk", role: "log", "aria-live": "polite", tabindex: 0 }), input = h("input", { type: "text", maxlength: 500, placeholder: t.write, "aria-label": t.write, autocomplete: "off", enterkeyhint: "send" }), go = h("button", { class: "go", type: "submit", "aria-label": t.send, disabled: true }, icon("go"));
    const wa = o.whatsapp ? web(o.whatsapp, ["wa.me"]) : null;
    const down = () => { talk.scrollTop = talk.scrollHeight; };

    /** One piece. The sizes and the price come from the store's own page data, so they are always what the shop shows right now. */
    function piece(p) {
      const url = `${root}products/${encodeURIComponent(p.handle)}`, target = o.into ? "_blank" : null, img = p.image && web(p.image), price = h("p", {}, p.price), sizes = h("div", { class: "sizes", role: "group", "aria-label": t.size }), note = h("p", { class: "note" }), add = h("button", { class: "add", type: "button", disabled: true }, "…");
      const right = h("div", {}, h("h3", {}, h("a", { href: url, target }, p.title)), price, sizes, note, add), box = h("article", { class: "piece" }, img ? h("img", { src: img, alt: "", loading: "lazy" }) : h("span", { class: "blank" }), right);
      const missed = () => { sizes.remove(); note.remove(); add.replaceWith(h("a", { class: "more", href: url, target }, t.see)); };
      item(p.handle).then((d) => {
        const all = d.variants || [], only = all.length === 1 ? all[0] : null; let chosen = null;
        if (!all.length) return missed();
        const show = (v) => {
          chosen = v; price.textContent = money(v.price); const n = p.notes[v.id]; for (const b of sizes.children) b.setAttribute("aria-pressed", String(b.dataset.id === String(v.id)));
          note.textContent = n ? (n.by ? (n.kind === "ready" ? t.ready : t.made).replace("{d}", day(n.by)) : n.kind === "ready" ? t.here : "") : ""; add.disabled = false; add.textContent = t.add;
        };
        if (only) { sizes.remove(); if (only.available) show(only); else add.textContent = t.gone; }
        else { sizes.append(...all.slice(0, 24).map((v) => h("button", { type: "button", "aria-pressed": "false", "data-id": v.id, disabled: !v.available, onclick: () => show(v) }, v.title))); const some = all.some((v) => v.available); if (all.length > 24) sizes.after(h("a", { class: "more", href: url, target }, t.more)); add.textContent = some ? (/size/i.test((d.options && (d.options[0].name || d.options[0])) || "size") ? t.size : t.one) : t.gone; }
        const picked = p.pick && all.filter((v) => v.available && v.title.split(" / ").includes(p.pick)); if (picked && picked.length === 1) show(picked[0]);
        // Sold out on the website, yet one is in the shop: worth a message.
        const hidden = all.find((v) => !v.available && p.notes[v.id] && p.notes[v.id].kind === "ready");
        if (hidden && wa) note.after(h("p", { class: "note" }, `${t.shopHas.replace("{s}", only ? p.title : hidden.title)} `, outside(wa, t.ask4)));
        add.onclick = async () => {
          if (!chosen || add.disabled) return; add.disabled = true; add.textContent = t.adding;
          try { await put(chosen.id, ref); add.textContent = `✓ ${t.added}`; add.after(h("a", { class: "more", href: `${root}cart` }, t.bag)); if (chat) post({ shop: o.shop, chat, added: true }).catch(() => {}); setTimeout(() => show(chosen), 4000); }
          catch (e) { note.textContent = e.message || t.notAdded; add.textContent = t.add; add.disabled = false; }
        };
      }).catch(missed);
      return box;
    }
    const picks = (list) => h("div", { class: "picks" }, ...list.map((c) => h("button", { type: "button", onclick: () => send(c) }, c)));
    function draw(l, last, old) {
      talk.querySelectorAll(".picks").forEach((e) => e.remove());
      const first = h("p", { class: l.who === "me" ? "say me" : "say" }, l.text); talk.append(first, ...(old ? [] : l.pieces || []).map(piece));
      const link = l.whatsapp && web(l.whatsapp, ["wa.me"]); if (link) talk.append(outside(link, t.person, "wa"));
      if (last && l.choices && l.choices.length) talk.append(picks(l.choices));
      return first;
    }
    async function send(words) {
      const say = String(words || "").trim(); if (!say || busy) return;
      busy = true; go.disabled = true; input.value = ""; talk.querySelectorAll(".again").forEach((e) => e.remove());
      const mine = { who: "me", text: say }; lines.push(mine); draw(mine); const dots = h("p", { class: "say dots", role: "status", "aria-label": t.busy }, h("i"), h("i"), h("i")); talk.append(dots); down();
      try {
        const r = await post({ shop: o.shop, chat: chat || undefined, say, product: o.product ? String(o.product) : undefined, country: o.country, currency: o.currency, language: o.language });
        dots.remove(); chat = r.chat; ref = r.ref; const l = { who: "it", text: r.say, pieces: r.pieces, choices: r.choices, whatsapp: r.whatsapp }; lines.push(l); const first = draw(l, true); keep(); talk.scrollTop = first.offsetTop - 12;
      } catch (e) {
        dots.remove(); lines.pop(); const off = e.code === "off";
        talk.append(h("div", { class: "again" }, h("p", { class: "say", role: "alert" }, e.code ? t.no[e.code] || e.message : t.failed), off ? null : h("button", { class: "more", type: "button", onclick: () => { talk.lastElementChild.previousElementSibling && talk.lastElementChild.previousElementSibling.remove(); send(say); } }, t.again))); down();
      }
      busy = false; go.disabled = !input.value.trim();
    }
    const launch = h("button", { class: "launch", type: "button", "aria-expanded": "false" }, icon("chat"), t.ask);
    const panel = h("section", { class: "panel", role: "dialog", "aria-label": o.name, tabindex: -1, hidden: true },
      h("header", {}, h("div", {}, h("strong", {}, o.name), h("small", {}, t.ai)), o.into ? null : h("button", { class: "x", type: "button", "aria-label": t.close, onclick: () => shut() }, icon("x"))), talk,
      h("form", { onsubmit: (e) => { e.preventDefault(); send(input.value); } }, input, go), h("div", { class: "foot" }, h("span", {}, o.care || t.care), wa ? outside(wa, t.person) : null));
    input.oninput = () => { go.disabled = busy || !input.value.trim(); };
    function open() {
      panel.hidden = false; launch.hidden = true; launch.setAttribute("aria-expanded", "true");
      if (!opened) { opened = true; talk.append(h("p", { class: "say" }, t.hello)); if (lines.length) lines.forEach((l, i) => draw(l, i === lines.length - 1, i < lines.length - 4)); else talk.append(picks(o.product ? t.page : t.start)); }
      // On a phone the keyboard would cover the shop before anything is asked.
      if (!o.into) (matchMedia("(pointer:fine)").matches ? input : panel).focus(); down();
    }
    function shut() { panel.hidden = true; launch.hidden = false; launch.setAttribute("aria-expanded", "false"); launch.focus(); }
    launch.onclick = open; panel.onkeydown = (e) => { if (e.key === "Escape" && !o.into) shut(); };
    const box = h("div", { class: `box${o.side === "left" ? " left" : ""}${o.into ? " in" : ""}`, style: `--c:${colour};--on:${over(colour)};--line:${over(colour) === "#fff" ? colour : "#1d1d1f"};--lift:${Math.min(160, Math.max(0, Number(o.lift) || 0)) + 16}px;${o.into ? "height:100%" : ""}` }, o.into ? null : launch, panel), // Written on the element itself: many themes, Shopify's own Dawn among them, hide every empty div, and this one looks empty from outside.
      host = h("div", { id: "threadflo-agent-root", lang, style: `display:block!important${o.into ? ";height:100%" : ""}` });
    host.attachShadow({ mode: "open" }).append(h("style", {}, CSS), box); (o.into || document.body).append(host); box.style.setProperty("--font", getComputedStyle(o.into || document.body).fontFamily);
    // With the keyboard up, the chat uses only what is left of the screen.
    const view = window.visualViewport; if (view && !o.into) view.addEventListener("resize", () => { box.style.setProperty("--view", `${Math.round(view.height - 8)}px`); down(); });
    if (o.into || o.open) open();
    return { open, close: shut, remove: () => host.remove() };
  }
  window.threadfloAgent = start;

  // On a store, Shopify's block writes the page's facts next to this script. The button appears only while the shop has the agent on,
  // and always in the theme editor, so the owner can see where it will sit.
  const facts = () => document.getElementById("threadflo-agent"), begin = () => {
    let o; try { o = JSON.parse(facts().textContent); } catch { return; }
    fetch(`${API}?shop=${encodeURIComponent(o.shop)}`, { credentials: "omit" }).then((r) => r.json()).then((c) => { if (c.on || (window.Shopify && window.Shopify.designMode)) start({ ...o, name: c.name || "Online agent", whatsapp: c.whatsapp }); }).catch(() => {});
  };
  const wait = () => { if (facts() && !document.getElementById("threadflo-agent-root")) (window.requestIdleCallback || setTimeout)(begin); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wait); else wait();
})();

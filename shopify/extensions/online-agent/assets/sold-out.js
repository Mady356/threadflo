/*
 * Threadflo's box for a sold out piece, on a shop's own Shopify product pages. When the size a shopper picks is sold out, a small box
 * under the shop's button lets her ask for it. Nothing else on the page changes.
 * How often a sold out size is picked, or its page opened, is counted: one number for each size. Nothing that says who it was is sent, and no
 * cookie is set.
 * A phone number is sent only when she types it and presses the button. This browser then keeps a key, so she can take it back, and so the
 * page can ask whether the number is still kept.
 * Everything from the network is written as plain text, never as HTML.
 */
(() => {
  const API = "https://app.threadflo.in/api/", DAYS = 60, KEPT = "threadflo-asked";
  const WORDS = {
    en: { want: ["Want one?", "Want one in {s}?"], can: "{shop} can message you if there is another.", ask: ["Ask for one", "Ask for {s}"], close: "Close", number: "Your WhatsApp number", only: "Only {shop} sees it, and only for this piece. It is deleted after 60 days.", send: "Ask {shop}", sending: "Sending…", free: "This is not an order. You pay nothing now.",
      asked: ["You asked for one", "You asked for {s}"], has: "{shop} has your number and can message you if there is another.", back: "Take my number back", gone: "Your number is deleted.", wrong: "That number does not look complete.", code: "Start with your country code, like +44.", which: "Which one?", failed: "That did not work. Check your internet and try again.",
      no: { off: "This is not available right now.", stopped: "The shop is not making this one again.", slow: "That is enough for one day. The shop can still help you.", resting: "That is enough for one day. The shop can still help you.", down: "That did not work. Try again in a minute." } },
    hi: { want: ["यह चाहिए?", "{s} में चाहिए?"], can: "और आने पर दुकान आपको संदेश भेज सकती है।", ask: ["दुकान को बताइए", "दुकान को बताइए"], close: "बंद करें", number: "आपका WhatsApp नंबर", only: "यह नंबर सिर्फ़ दुकान देखेगी, और सिर्फ़ इसी चीज़ के लिए। 60 दिन बाद यह मिटा दिया जाता है।", send: "भेजिए", sending: "भेज रहे हैं…", free: "यह ऑर्डर नहीं है। अभी कुछ देना नहीं है।",
      asked: ["आपने दुकान को बता दिया है", "आपने {s} के लिए बता दिया है"], has: "दुकान के पास आपका नंबर है। और आने पर वह आपको संदेश भेज सकती है।", back: "मेरा नंबर हटाइए", gone: "आपका नंबर मिटा दिया गया है।", wrong: "यह नंबर पूरा नहीं लगता।", code: "देश का कोड भी लिखिए, जैसे +44।", which: "कौन सा चाहिए?", failed: "यह नहीं हो पाया। इंटरनेट देखकर फिर कोशिश कीजिए।",
      no: { off: "यह अभी उपलब्ध नहीं है।", stopped: "दुकान यह फिर से नहीं बना रही है।", slow: "आज के लिए इतना ही। दुकान आपकी मदद कर सकती है।", resting: "आज के लिए इतना ही। दुकान आपकी मदद कर सकती है।", down: "यह नहीं हो पाया। थोड़ी देर में फिर कोशिश कीजिए।" } },
  };
  const CSS = `:host{all:initial}*{box-sizing:border-box;margin:0;font:inherit;letter-spacing:normal;color:inherit}[hidden]{display:none!important}
.box,dialog{font:400 14px/20px var(--font,system-ui,sans-serif);-webkit-font-smoothing:antialiased;overflow-wrap:anywhere}
.box{margin:12px 0;padding:16px;border:1px solid;border-color:color-mix(in srgb,currentColor 24%,transparent);border-radius:4px;display:grid;gap:12px;text-align:left;color:var(--ink)}
strong{display:block;font-weight:600;font-size:16px;line-height:22px}.quiet{opacity:.78}
button{background:none;border:0;padding:0;cursor:pointer}:focus-visible{outline:2px solid;outline-offset:2px}
.go{min-height:44px;width:100%;padding:0 14px;border-radius:3px;background:var(--c);color:var(--on);font-weight:600}.go:disabled{opacity:.6;cursor:default}
.undo{justify-self:start;min-height:44px;margin:-8px 0;font-weight:600;text-decoration:underline;text-underline-offset:3px}
dialog{width:min(100%,420px);max-width:100%;max-height:100%;padding:16px 20px 24px;border:0;border-radius:16px;background:#fff;color:#1d1d1f;margin:auto}dialog::backdrop{background:#00000073}
@media(max-width:560px){dialog{width:100%;margin:auto 0 0;border-radius:16px 16px 0 0;padding-bottom:max(24px,env(safe-area-inset-bottom))}}
form{display:grid;gap:14px}header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-right:-12px}h2{font-size:20px;line-height:28px;font-weight:600;outline:0}.x{width:44px;height:44px;display:grid;place-items:center;border-radius:50%}
.piece{display:flex;align-items:center;gap:12px}.piece img{width:52px;height:66px;object-fit:cover;border-radius:3px;background:#f3f3f4}
label{display:block;padding:9px 14px;border:1px solid #1d1d1f;border-radius:4px}label span{display:block;font-size:12px;line-height:16px;color:#5f5f64}input,select{display:block;width:100%;border:0;outline:0;padding:0;background:none;font-size:16px;line-height:24px}label:focus-within{outline:2px solid #1d1d1f;outline-offset:1px}input:focus-visible,select:focus-visible,strong:focus{outline:0}
[role=alert]{color:#a02616}dialog .quiet{opacity:1;color:#5f5f64}.free{text-align:center;font-size:13px}`;
  const h = (tag, props, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props || {})) if (k.startsWith("on")) e[k] = v; else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v); e.append(...kids.filter((k) => k !== null && k !== undefined)); return e; };
  const cross = () => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS(s.namespaceURI, "path"); for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: 22, height: 22, fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "aria-hidden": "true" })) s.setAttribute(k, v); p.setAttribute("d", "M6 6l12 12M18 6L6 18"); s.append(p); return s; };
  /** Dark words on a light colour and light words on a dark one, whatever colour the shop picks. */
  const over = (c) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(c.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#1d1d1f" : "#fff"; };
  /** Written on the element itself: many themes, Shopify's own Dawn among them, hide every empty div, and this one looks empty from outside. */
  const shell = (style, ...kids) => { const e = h("div", { "data-threadflo": "sold-out", style: `display:block!important;${style}` }); e.attachShadow({ mode: "open" }).append(h("style", {}, CSS), ...kids); return e; };
  const shown = (e) => Boolean(e) && e.getClientRects().length > 0, plain = (html) => new DOMParser().parseFromString(html || "", "text/html").body.textContent;
  /** What this browser asked for: the key to take each number back, by size. Kept as long as the number is. */
  const kept = () => { try { const all = JSON.parse(localStorage.getItem(KEPT)) || {}; for (const k of Object.keys(all)) if (!(Date.now() - all[k].at < DAYS * 864e5)) delete all[k]; return all; } catch { return {}; } };

  function start(o) {
    const lang = WORDS[String(o.language).slice(0, 2)] ? o.language.slice(0, 2) : "en", t = WORDS[lang], gone = new Map(o.gone.map((v) => [String(v.id), v])), ours = new Set([...gone.keys(), ...o.on.map(String)]), stopped = new Set(o.stopped), first = String(o.first), colour = /^#[0-9a-f]{6}$/i.test(o.colour || "") ? o.colour : "#1d1d1f";
    // "in XL" reads right, "in Custom" does not, so only sizes and colours are named that way.
    const sized = !o.only && (o.options || []).every((n) => /\b(sizes?|colou?rs?|shades?|lengths?|age|waist|chest|bust|fit)\b|साइज|रंग/i.test(n));
    const say = (words, name = "") => (Array.isArray(words) ? words[name && sized ? 1 : 0] : words).replaceAll("{s}", () => name).replaceAll("{shop}", () => o.name);
    const post = async (body) => { const stop = new AbortController(), late = setTimeout(() => stop.abort(), 15000); try { const r = await fetch(`${API}shop-ask`, { method: "POST", credentials: "omit", keepalive: true, signal: stop.signal, headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body) }), j = await r.json().catch(() => null); if (!r.ok || !j) throw Object.assign(Error(), { code: (j && j.code) || "down" }); return j; } finally { clearTimeout(late); } };
    const here = new Map(), mine = (id) => (here.has(id) ? here.get(id) : kept()[id]); // `here` is for a browser that will not keep anything.
    const keep = (id, v) => { const all = kept(); if (v) all[id] = v; else delete all[id]; try { if (Object.keys(all).length) localStorage.setItem(KEPT, JSON.stringify(all)); else localStorage.removeItem(KEPT); here.delete(id); } catch { here.set(id, v); } };
    const askable = (id) => o.open && gone.has(id) && !stopped.has(id), nameOf = (id) => (o.only ? "" : (gone.get(id) || mine(id) || {}).name || "");

    let now = null, last = null; const counted = new Set(), box = h("section", { class: "box", "aria-live": "polite", lang }), host = shell(`--c:${colour};--on:${over(colour)};width:100%;min-width:0`, box);
    async function undo(e) {
      const b = e.currentTarget, { id } = now, asked = mine(id); b.disabled = true;
      // Without a key she has already taken it back, in another tab.
      try { if (asked) await post({ key: asked.key, back: true }); keep(id, null); if (now && now.id === id) draw(t.gone); } catch { b.disabled = false; if (!box.querySelector("[role=alert]")) b.before(h("p", { role: "alert" }, t.failed)); }
    }
    /** A shopper who asked always sees that, and can take her number back, also when the shop has turned this off or the size is on sale again. */
    function draw(note) {
      const { id, loose } = now, asked = mine(id), name = loose && !asked ? "" : nameOf(id);
      box.replaceChildren(...(asked ? [h("strong", { tabindex: -1 }, `✓ ${say(t.asked, name)}`), h("p", { class: "quiet" }, say(t.has)), h("button", { type: "button", class: "undo", onclick: undo }, t.back)]
        : askable(id) ? [h("div", {}, h("strong", {}, say(t.want, name)), h("p", { class: "quiet" }, note || say(t.can))), h("button", { type: "button", class: "go", onclick: () => open(id, loose) }, say(t.ask, name))] : [h("p", {}, note)]));
    }
    function open(id, loose) {
      const india = !o.country || o.country === "IN", v = gone.get(id), name = loose ? "" : nameOf(id), image = v.image || o.image, wrong = h("p", { role: "alert", hidden: true }), send = h("button", { type: "submit", class: "go" }, say(t.send)), title = h("h2", { id: "t", tabindex: -1 }, say(t.ask, name));
      // The country code stands there from the start, so a number from abroad is not taken for an Indian one.
      const input = h("input", { type: "tel", inputmode: "tel", autocomplete: "tel", maxlength: 24, required: true, value: india ? "+91 " : "+" }), which = loose ? h("select", {}, h("option", { value: "" }), ...[...gone.values()].filter((g) => askable(String(g.id))).map((g) => h("option", { value: g.id }, g.name))) : null;
      const form = h("form", { novalidate: true, onsubmit: async (e) => {
        e.preventDefault(); if (send.disabled) return;
        const no = (words) => { wrong.textContent = words; wrong.hidden = false; send.disabled = false; send.textContent = say(t.send); }, typed = input.value.trim().replace(/[०-९]/g, (d) => d.charCodeAt(0) - 2406), pick = which ? which.value : id;
        if (!pick) { no(t.which); return which.focus(); }
        if (/^\+\s*0/.test(typed) || (!india && !/^(\+|00)/.test(typed))) { no(t.code); return input.focus(); } if (typed.replace(/\D/g, "").length < 10) { no(t.wrong); return input.focus(); }
        send.disabled = true; send.textContent = t.sending; wrong.hidden = true;
        try {
          const { key } = await post({ shop: o.shop, variant: pick, phone: typed }); keep(pick, { key, at: Date.now(), name: gone.get(pick).name }); dialog.close();
          // She may have moved on to another size while it was on its way.
          if (now && now.id === id) { now = { id: pick, loose }; draw(); box.querySelector("strong").focus(); }
        } catch (error) { no(error.code === "number" ? t.wrong : (error.code && t.no[error.code]) || t.failed); }
      } },
        h("header", {}, title, h("button", { type: "button", class: "x", "aria-label": t.close, onclick: () => dialog.close() }, cross())),
        h("div", { class: "piece" }, image ? h("img", { src: image, alt: "" }) : null, h("div", {}, h("p", {}, o.title), h("p", { class: "quiet" }, loose ? "" : [name, plain(v.price)].filter(Boolean).join(" · ")))),
        which ? h("label", {}, h("span", {}, t.which), which) : null, h("label", {}, h("span", {}, t.number), input), wrong, h("p", { class: "quiet" }, say(t.only)), send, h("p", { class: "quiet free" }, t.free));
      const dialog = h("dialog", { "aria-labelledby": "t", lang }, form), top = shell(`--c:${colour};--on:${over(colour)}`, dialog);
      dialog.style.setProperty("--font", getComputedStyle(document.body).fontFamily); dialog.onclose = () => { top.remove(); const back = box.querySelector(".go"); if (back) back.focus(); }; dialog.onclick = (e) => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) dialog.close(); } };
      // On a phone the keyboard would cover who sees the number, so she opens it herself.
      document.body.append(top); dialog.showModal(); if (matchMedia("(pointer:fine)").matches && !which) { input.focus(); input.setSelectionRange(24, 24); } else title.focus();
    }

    /** Her number may be gone by now: the shop gave the piece up or disconnected, or she took it back in another browser. Then the page stops saying the shop has it. */
    const still = async (id) => {
      const { key } = mine(id) || {}; if (!key) return; const { kept: has } = await post({ key, still: true }).catch(() => ({})); if (has !== false || (mine(id) || {}).key !== key) return;
      keep(id, null); if (now && now.id === id) draw(`${stopped.has(id) || o.whole ? `${t.no.stopped} ` : ""}${t.gone}`);
    };

    const address = () => new URLSearchParams(location.search).get("variant") || "";
    /** Floating over the page: a bar that slides in, a drawer, a window. The box never goes there. */
    const floats = (e) => { for (; e && e !== document.body; e = e.parentElement) { const s = getComputedStyle(e); if (s.position === "fixed" || (s.position === "sticky" && s.top === "auto" && s.bottom !== "auto") || e.matches("dialog,[role=dialog]")) return true; } return false; };
    /** The shop's own form for this piece says which size would be bought. Quick buttons for other pieces have forms too, and are passed over. */
    function formOf() {
      let best = null;
      for (const f of document.querySelectorAll('form[action*="/cart/add"]')) {
        const parts = [...f.elements], ids = parts.filter((e) => e.name === "id"), field = ids.find((e) => e.checked) || ids.find((e) => e.type !== "radio"); if (!ids.length) continue;
        // Some themes give a sold out size no number in the form. Then only the page's address says which one was picked.
        const id = field && /^\d+$/.test(field.value) ? field.value : address(); if (!ours.has(id)) continue;
        const buttons = [...parts.filter((e) => e.name === "add"), ...parts.filter((e) => e.matches("[type=submit]")), ...parts.filter((e) => e.matches("button:not([type])")).reverse()], buy = buttons.find(shown) || buttons[0], away = floats(f), points = (away ? 0 : 2) + (shown(buy) ? 1 : 0);
        if (!best || points > best.points) best = { form: f, id, buy, away, points };
      }
      return best;
    }
    /** No form for it: some themes take the form away when nothing is left, and the sizes with it. Then she says in the sheet which one she wants. */
    function bare() { if (o.left) return null; const named = address(); return gone.has(named) ? { id: named } : { id: [...gone.keys()].find(mine) || first, loose: gone.size > 1 }; }

    const besides = (e) => { const s = getComputedStyle(e), d = s.display; return d === "contents" || /^(inline|table)/.test(d) || (d.includes("flex") && !s.flexDirection.startsWith("column") && s.flexWrap === "nowrap") || (d.includes("grid") && s.gridTemplateColumns.split(" ").length > 1); };
    const same = (words) => words.replace(/\s+/g, " ").trim().toLowerCase();
    /** Under the shop's own button. Without one, under what the theme says instead, the price, or the name of the piece. Never inside a row, where it would squeeze what stands beside it. */
    function place(found) {
      let at = document.querySelector("[data-threadflo-sold-out]");
      if (!at) {
        if (found && !found.away) at = found.buy || [...found.form.children].reverse().find(shown) || found.form;
        else {
          const names = [...document.querySelectorAll("h1,h2")].filter(shown), name = names.find((e) => same(e.textContent) === same(o.title)) || names.find((e) => e.matches("h1")); if (!name) return host.remove();
          const home = name.closest("section,[id^=shopify-section],main") || document.body, after = (q) => [...home.querySelectorAll(q)].find((e) => shown(e) && !e.contains(name) && !floats(e) && name.compareDocumentPosition(e) & 4 && ![...e.querySelectorAll('[name="id"]')].some((i) => !ours.has(i.value)));
          at = after('product-form,[class*="product-form" i],[class*="productform" i],[class*="product__form" i]') || after('[class*="price" i]') || name;
        }
        while (at.parentElement !== document.body && (!shown(at.parentElement) || besides(at.parentElement))) at = at.parentElement;
      }
      if (host.previousElementSibling !== at) at.after(host); const look = getComputedStyle(host.parentElement); host.style.flex = look.display.includes("flex") && !look.flexDirection.startsWith("column") ? "1 0 100%" : "none"; box.style.setProperty("--font", look.fontFamily); box.style.setProperty("--ink", look.color);
    }

    /** A shopper who refused analytics is not counted. Shopify's own consent script may arrive after this one, so it is waited for. */
    const allowed = (then) => {
      const s = window.Shopify || {}, ask = (error) => { const p = s.customerPrivacy; if (!error && (!p || !p.analyticsProcessingAllowed || p.analyticsProcessingAllowed())) then(); };
      if (s.customerPrivacy) ask(); else if (s.loadFeatures) s.loadFeatures([{ name: "consent-tracking-api", version: "0.1" }], ask); else if (document.readyState !== "complete") addEventListener("load", () => allowed(then), { once: true }); else ask();
    };
    /** Picking a size says which one was wanted. A page that opens on a sold out size does not, so the two are counted apart. */
    const count = (id) => {
      const act = navigator.userActivation, picked = !o.only && (!act || act.hasBeenActive) && (last !== null || id !== first), once = `${picked}${id}`; if (o.design || counted.has(once)) return; counted.add(once);
      // A browser may prepare a page that nobody ever looks at.
      const send = () => { post({ shop: o.shop, variant: id, [picked ? "tap" : "open"]: true }).catch(() => {}); }; allowed(() => { if (document.visibilityState === "visible") send(); else document.addEventListener("visibilitychange", send, { once: true }); });
    };
    function check() {
      const found = formOf(), at = found || bare(), id = at ? at.id : ""; if (id !== last) { if (askable(id)) count(id); last = id; }
      const old = now && now.id === id; if (!id || (!old && !askable(id) && !mine(id))) { now = null; host.remove(); return; }
      if (!old) { now = { id, loose: Boolean(at.loose) }; draw(); } if (!shown(host)) place(found);
    }
    let waiting = 0; const soon = () => { waiting = waiting || setTimeout(() => { waiting = 0; check(); }, 120); };
    // Themes change the page in their own ways when a size is picked. Whatever they do, the button's words or the form change with it.
    new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["value", "disabled"] }); document.addEventListener("change", soon); check(); if (!o.design) for (const id of ours) still(id);
  }

  // Shopify's block writes which sizes are sold out, and which are not, next to this script.
  const read = (id) => { try { return JSON.parse(document.getElementById(id).textContent); } catch { return null; } }, begin = async () => {
    const shop = read("threadflo-agent"), piece = read("threadflo-sold-out"); if (!shop || !piece || !piece.on || window.threadfloSoldOut || !window.HTMLDialogElement) return; window.threadfloSoldOut = true;
    const all = kept(), asked = [...piece.gone.map((v) => v.id), ...piece.on].some((id) => all[id]), design = Boolean(window.Shopify && window.Shopify.designMode); if (!piece.gone.length && !asked) return;
    // Always shown in the theme editor, so the owner sees where it will sit.
    const card = design ? null : await fetch(`${API}shop-chat?shop=${encodeURIComponent(shop.shop)}`, { credentials: "omit" }).then((r) => r.json()).catch(() => null), on = design ? { stopped: [], whole: [] } : card && card.soldOut, whole = Boolean(on) && on.whole.includes(String(shop.product)), open = Boolean(on) && !whole;
    if (open || asked) start({ ...shop, ...piece, design, open, whole, stopped: on ? on.stopped : [] });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", begin); else begin();
})();

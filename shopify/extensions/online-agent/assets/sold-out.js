/*
 * Threadflo's box for a sold out piece, on a shop's own Shopify product pages. When the size a shopper picks is sold out, a small box
 * under the shop's button lets her ask for it. Nothing else on the page changes.
 * How often a sold out size is picked, or its page opened, is counted: one number for each size. Nothing that says who it was is sent, and no
 * cookie is set.
 * A phone number is sent only when she types it and presses the button. This browser then keeps a key, so she can take it back.
 * Everything from the network is written as plain text, never as HTML.
 */
(() => {
  const API = "https://app.threadflo.in/api/", DAYS = 60, KEPT = "threadflo-asked";
  const WORDS = {
    en: { want: ["Want one?", "Want one in {s}?"], can: "{shop} can message you if there is another.", ask: ["Ask for one", "Ask for {s}"], close: "Close", number: "Your WhatsApp number", only: "Only {shop} sees it, and only for this piece. It is deleted after 60 days.", send: "Ask {shop}", sending: "Sending…", free: "This is not an order. You pay nothing now.",
      asked: ["You asked for one", "You asked for {s}"], has: "{shop} has your number and can message you if there is another.", back: "Take my number back", gone: "Your number is deleted.", wrong: "That number does not look complete.", failed: "That did not work. Check your internet and try again.",
      no: { off: "This is not available right now.", stopped: "The shop is not making this one again.", slow: "That is enough for one day. The shop can still help you.", resting: "That is enough for one day. The shop can still help you.", down: "That did not work. Try again in a minute." } },
    hi: { want: ["यह चाहिए?", "{s} में चाहिए?"], can: "और आने पर दुकान आपको संदेश भेज सकती है।", ask: ["दुकान को बताइए", "दुकान को बताइए"], close: "बंद करें", number: "आपका WhatsApp नंबर", only: "यह नंबर सिर्फ़ दुकान देखेगी, और सिर्फ़ इसी चीज़ के लिए। 60 दिन बाद यह मिटा दिया जाता है।", send: "भेजिए", sending: "भेज रहे हैं…", free: "यह ऑर्डर नहीं है। अभी कुछ देना नहीं है।",
      asked: ["आपने दुकान को बता दिया है", "आपने {s} के लिए बता दिया है"], has: "दुकान के पास आपका नंबर है। और आने पर वह आपको संदेश भेज सकती है।", back: "मेरा नंबर हटाइए", gone: "आपका नंबर मिटा दिया गया है।", wrong: "यह नंबर पूरा नहीं लगता।", failed: "यह नहीं हो पाया। इंटरनेट देखकर फिर कोशिश कीजिए।",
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
label{display:block;padding:9px 14px;border:1px solid #1d1d1f;border-radius:4px}label span{display:block;font-size:12px;line-height:16px;color:#5f5f64}input{display:block;width:100%;border:0;outline:0;padding:0;background:none;font-size:16px;line-height:24px}label:focus-within{outline:2px solid #1d1d1f;outline-offset:1px}input:focus-visible{outline:0}
[role=alert]{color:#a02616}dialog .quiet{opacity:1;color:#5f5f64}.free{text-align:center;font-size:13px}`;
  const h = (tag, props, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props || {})) if (k.startsWith("on")) e[k] = v; else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v); e.append(...kids.filter((k) => k !== null && k !== undefined)); return e; };
  const cross = () => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS(s.namespaceURI, "path"); for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: 22, height: 22, fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "aria-hidden": "true" })) s.setAttribute(k, v); p.setAttribute("d", "M6 6l12 12M18 6L6 18"); s.append(p); return s; };
  /** Dark words on a light colour and light words on a dark one, whatever colour the shop picks. */
  const over = (c) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(c.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#1d1d1f" : "#fff"; };
  /** Written on the element itself: many themes, Shopify's own Dawn among them, hide every empty div, and this one looks empty from outside. */
  const shell = (style, ...kids) => { const e = h("div", { "data-threadflo": "sold-out", style: `display:block!important;${style}` }); e.attachShadow({ mode: "open" }).append(h("style", {}, CSS), ...kids); return e; };
  const shown = (e) => Boolean(e) && e.getClientRects().length > 0;

  function start(o) {
    const lang = WORDS[String(o.language).slice(0, 2)] ? o.language.slice(0, 2) : "en", t = WORDS[lang], gone = new Map(o.gone.map((v) => [String(v.id), v])), stopped = new Set(o.stopped), colour = /^#[0-9a-f]{6}$/i.test(o.colour || "") ? o.colour : "#1d1d1f";
    // "in XL" reads right, "in Custom" does not, so only sizes and colours are named that way.
    const sized = !o.only && (o.options || []).every((n) => /size|colou?r|shade|length|age|waist|chest|bust|fit|साइज|रंग/i.test(n));
    const say = (words, v) => (Array.isArray(words) ? words[sized ? 1 : 0] : words).replaceAll("{s}", () => (v ? v.name : "")).replaceAll("{shop}", () => o.name);
    const post = async (body) => { const r = await fetch(`${API}shop-ask`, { method: "POST", credentials: "omit", keepalive: true, headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body) }), j = await r.json().catch(() => null); if (!r.ok || !j) throw Object.assign(Error(), { code: (j && j.code) || "down" }); return j; };
    const kept = () => { try { const all = JSON.parse(localStorage.getItem(KEPT)) || {}; for (const k of Object.keys(all)) if (!(Date.now() - all[k].at < DAYS * 864e5)) delete all[k]; return all; } catch { return {}; } };
    const keep = (id, key) => { const all = kept(); if (key) all[id] = { key, at: Date.now() }; else delete all[id]; try { localStorage.setItem(KEPT, JSON.stringify(all)); } catch { here[id] = key ? { key } : undefined; } }, here = {};
    const mine = (id) => kept()[id] || here[id];

    let now = null, last = null; const counted = new Set(), box = h("section", { class: "box", "aria-live": "polite", lang }), host = shell(`--c:${colour};--on:${over(colour)};width:100%;flex:1 0 100%;grid-column:1/-1`, box);
    function draw(v, note) {
      const id = String(v.id), asked = mine(id);
      box.replaceChildren(...(asked
        ? [h("strong", {}, `✓ ${say(t.asked, v)}`), h("p", { class: "quiet" }, say(t.has)), h("button", { type: "button", class: "undo", onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { await post({ key: asked.key, back: true }); keep(id, null); draw(v, t.gone); } catch { b.disabled = false; if (!box.querySelector("[role=alert]")) b.before(h("p", { role: "alert" }, t.failed)); } } }, t.back)]
        : [h("div", {}, h("strong", {}, say(t.want, v)), h("p", { class: "quiet" }, note || say(t.can))), h("button", { type: "button", class: "go", onclick: () => open(v) }, say(t.ask, v))]));
    }
    function open(v) {
      const input = h("input", { type: "tel", inputmode: "tel", autocomplete: "tel", maxlength: 24, placeholder: "+91", required: true }), wrong = h("p", { role: "alert", hidden: true }), send = h("button", { type: "submit", class: "go" }, say(t.send)), title = h("h2", { id: "t", tabindex: -1 }, say(t.ask, v)), image = v.image || o.image;
      const form = h("form", { novalidate: true, onsubmit: async (e) => {
        e.preventDefault(); if (send.disabled) return;
        const no = (words) => { wrong.textContent = words; wrong.hidden = false; send.disabled = false; send.textContent = say(t.send); };
        if (input.value.replace(/\D/g, "").length < 10) { no(t.wrong); return input.focus(); }
        send.disabled = true; send.textContent = t.sending; wrong.hidden = true;
        try { const { key } = await post({ shop: o.shop, variant: String(v.id), phone: input.value }); keep(String(v.id), key); dialog.close(); draw(v); }
        catch (error) { no(error.code === "number" ? t.wrong : (error.code && t.no[error.code]) || t.failed); }
      } },
        h("header", {}, title, h("button", { type: "button", class: "x", "aria-label": t.close, onclick: () => dialog.close() }, cross())),
        h("div", { class: "piece" }, image ? h("img", { src: image, alt: "" }) : null, h("div", {}, h("p", {}, o.title), h("p", { class: "quiet" }, [o.only ? "" : v.name, v.price].filter(Boolean).join(" · ")))),
        h("label", {}, h("span", {}, t.number), input), wrong, h("p", { class: "quiet" }, say(t.only)), send, h("p", { class: "quiet free" }, t.free));
      const dialog = h("dialog", { "aria-labelledby": "t", lang }, form), top = shell(`--c:${colour};--on:${over(colour)}`, dialog);
      dialog.style.setProperty("--font", getComputedStyle(document.body).fontFamily); dialog.onclose = () => { top.remove(); const back = box.querySelector("button"); if (back) back.focus(); }; dialog.onclick = (e) => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) dialog.close(); } };
      // On a phone the keyboard would cover who sees the number, so she opens it herself.
      document.body.append(top); dialog.showModal(); (matchMedia("(pointer:fine)").matches ? input : title).focus();
    }
    /** The size on the page now, if it is sold out, and what the box goes under. The shop's own form says which one would be bought. */
    function chosen() {
      const spot = document.querySelector("[data-threadflo-sold-out]");
      for (const f of document.querySelectorAll('form[action*="/cart/add"]')) {
        const ids = [...f.querySelectorAll('[name="id"]')], id = ids.find((e) => e.checked) || ids[0], v = id && String(id.value); if (!v || !gone.has(v)) continue;
        let at = [...f.querySelectorAll('[name="add"],button[type="submit"],input[type="submit"]')].find(shown); if (!at && !spot) continue;
        while (at && at.parentElement !== f) at = at.parentElement;
        return { id: v, under: spot || at };
      }
      // Some themes take the whole form away when nothing is left to buy.
      if (o.left) return null;
      const asked = new URLSearchParams(location.search).get("variant"), id = gone.has(asked) ? asked : String(o.gone[0].id), under = spot || [...document.querySelectorAll('form[action*="/cart/add"],.product-form,product-form,.product__info-container,.product-single__meta,.product__info,.product-info')].find(shown);
      return under ? { id, under } : null;
    }
    /** Picking a size says which one was wanted. A page that opens on a sold out size does not, so the two are counted apart. */
    const count = (id) => {
      const act = navigator.userActivation, picked = !o.only && (!act || act.hasBeenActive) && (last !== null || id !== String(o.first)), once = `${picked}${id}`, privacy = window.Shopify && window.Shopify.customerPrivacy;
      if (counted.has(once) || o.design || (privacy && privacy.analyticsProcessingAllowed && privacy.analyticsProcessingAllowed() === false)) return; counted.add(once);
      // A browser may prepare a page that nobody ever looks at.
      const send = () => { post({ shop: o.shop, variant: id, [picked ? "tap" : "open"]: true }).catch(() => {}); }; if (document.visibilityState === "visible") send(); else document.addEventListener("visibilitychange", send, { once: true });
    };
    function check() {
      const at = chosen(), id = at ? at.id : ""; if (!id || stopped.has(id)) { now = null; last = id; host.remove(); return; }
      if (id !== last) { count(id); last = id; } if (id !== now) { now = id; draw(gone.get(id)); }
      if (host.parentNode === null || !host.isConnected || host.parentNode !== at.under.parentNode) { at.under.after(host); const look = getComputedStyle(host.parentElement); box.style.setProperty("--font", look.fontFamily); box.style.setProperty("--ink", look.color); }
    }
    let waiting = 0; const soon = () => { waiting = waiting || setTimeout(() => { waiting = 0; check(); }, 120); };
    // Themes change the page in their own ways when a size is picked. Whatever they do, the button's words or the form change with it.
    new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["value", "disabled"] }); document.addEventListener("change", soon); check();
  }

  // Shopify's block writes what is sold out on this page next to this script. With nothing sold out, nothing is asked of anyone.
  const read = (id) => { try { return JSON.parse(document.getElementById(id).textContent); } catch { return null; } }, begin = async () => {
    const shop = read("threadflo-agent"), piece = read("threadflo-sold-out"); if (!shop || !piece || !piece.gone.length || window.threadfloSoldOut || !window.HTMLDialogElement) return; window.threadfloSoldOut = true;
    const design = Boolean(window.Shopify && window.Shopify.designMode), card = await fetch(`${API}shop-chat?shop=${encodeURIComponent(shop.shop)}`, { credentials: "omit" }).then((r) => r.json()).catch(() => null);
    // Always shown in the theme editor, so the owner sees where it will sit.
    const on = design ? { stopped: [], whole: [] } : card && card.soldOut; if (on && !on.whole.includes(String(shop.product))) start({ ...shop, ...piece, design, stopped: on.stopped });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", begin); else begin();
})();

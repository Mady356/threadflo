/**
 * How the screens draw what the agents on a shop's connections say, with the app's own parts. Made-up words; no database, no network.
 * Components are drawn to plain HTML. What needs a browser is checked there.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { openedFrom, orderBack } from "../lib/threadflo/online-orders";
import { orderFoot, viewFoot } from "../lib/connection-agents/foot";
import { NEED_YOU, agentInfo } from "../lib/connection-agents/registry";
import type { AgentLine, ViewAction } from "../lib/connection-agents/lines";

// The screens bring their style files with them, which only the app's own build reads.
require.extensions[".css"] = () => {};
Object.assign(globalThis, { React });
const { AgentLines } = require("../components/threadflo/agents/AgentLines") as typeof import("../components/threadflo/agents/AgentLines");
const { AgentRow, MainButton, MoreRows, NeedYouRows } = require("../components/threadflo/sales/OnlineOrders") as typeof import("../components/threadflo/sales/OnlineOrders");
const { ReasonRow } = require("../components/threadflo/checks/ItemReturns") as typeof import("../components/threadflo/checks/ItemReturns");
const { RecordRow } = require("../components/threadflo/connections/parts") as typeof import("../components/threadflo/connections/parts");
const { ViewFoot, ViewMore, ViewStatus } = require("../components/threadflo/agents/AgentViewPage") as typeof import("../components/threadflo/agents/AgentViewPage");

test("a warning is drawn as one on Sales screens, and a plain note stays as it was", () => {
  const note = (tone?: "attention" | "information"): AgentLine => ({ kind: "notice", agent: "wallet-low", title: "Shiprocket wallet: ₹212", text: "Add money before you book.", ...(tone && { tone }) });
  const drawn = (line: AgentLine, look: "sales" | "more" = "sales") => renderToStaticMarkup(<AgentLines lines={[line]} look={look} />);
  assert.match(drawn(note("attention")), /class="tf-alert tf-watch"/);
  for (const plain of [note(), note("information")]) assert.match(drawn(plain), /class="tf-alert tf-neutral"/);
  assert.match(drawn(note("attention"), "more"), /cx-notice cx-attention/);
  // The screen's own colour for a note is the stronger rule, so the amber one has to name the screen too.
  const css = readFileSync("components/threadflo/sales/online-orders.css", "utf8"), plain = css.indexOf(".tf-app .online-orders .tf-alert {"), amber = css.indexOf(".tf-app .online-orders .tf-alert.tf-watch {");
  assert.ok(plain >= 0 && amber > plain); assert.match(css.slice(amber), /^[^}]*background: var\(--tf-warning-soft\)/); assert.match(css, /\.tf-watch strong \{ color: var\(--tf-warning\); \}/);
});

const action = (agent: string, label: string, external = false): AgentLine => ({ kind: "action", agent, label, href: external ? "https://provider.example.test" : "/somewhere", ...(external && { external }) });
const buttons = (html: string) => (html.match(/class="tf-button/g) ?? []).length;
test("an online order ends with one main button and Done, and the most urgent thing is the button", () => {
  const sale = action("sale-not-recorded", "Record the sale"), answer = action("failed-deliveries", "Answer in Shiprocket", true), refund = action("refunds-not-sent", "Open Razorpay", true), shopify = "https://admin.example.test/orders/1";
  const foot = (lines: AgentLine[], url: string | null = shopify) => { const { main, more } = orderFoot(lines, url); return [main?.label ?? null, ...more.map(one => one.label)]; };
  assert.deepEqual(foot([sale, refund, answer]), ["Answer in Shiprocket", "Open Razorpay", "Record the sale", "Open in Shopify"]);
  assert.deepEqual(foot([sale]), ["Record the sale", "Open in Shopify"]);
  assert.deepEqual(foot([]), ["Open in Shopify"], "with no agent it is as it always was");
  assert.deepEqual(foot([], null), [null], "the order is still being read");
  // Two nobody ranked go by their own numbers, whatever order they came in.
  assert.deepEqual(foot([action("follow-parcels", "b"), action("can-go-today", "a")]).slice(0, 2), ["a", "b"]);
  const { main, more } = orderFoot([sale, answer], shopify), button = renderToStaticMarkup(<MainButton main={main} />), rows = renderToStaticMarkup(<MoreRows rows={more} />);
  assert.equal(buttons(button), 1); assert.match(button, /tf-primary[^>]*target="_blank"[^>]*>Answer in Shiprocket/);
  assert.equal(buttons(rows), 0); assert.match(rows, /^<h2>More<\/h2>/); assert.equal(rows.match(/people-chevron/g)!.length, 2);
  assert.match(rows, /<a class="tf-directory-row" href="https:\/\/admin\.example\.test\/orders\/1" target="_blank" rel="noreferrer">/, "what leaves Threadflo opens in a new tab");
  assert.match(rows, /<a class="tf-directory-row" href="\/somewhere"><span/, "and what stays does not");
  assert.equal(renderToStaticMarkup(<MoreRows rows={[]} />), "", "no heading over nothing");
});

test("an agent's own page ends with one main button and Done, or Done alone", () => {
  const link = (label: string, external = false): ViewAction => ({ kind: "link", label, href: external ? "https://provider.example.test" : "/somewhere", ...(external && { external }) }), file: ViewAction = { kind: "file", label: "Read another file", accept: ".csv" }, copy: ViewAction = { kind: "copy", label: "Copy the proof", text: "x" };
  const drawn = (view: Parameters<typeof viewFoot>[0]) => { const { main, more } = viewFoot(view); return { foot: renderToStaticMarkup(<ViewFoot main={main} back="/back" busy={false} act={() => {}} />), more: renderToStaticMarkup(<ViewMore more={more} busy={false} act={() => {}} />) }; };
  const two = drawn({ actions: [copy, link("Open Razorpay", true), file] });
  assert.equal(buttons(two.foot), 2); assert.match(two.foot, /tf-primary[^>]*>Copy the proof.*data-tf-action="secondary"[^>]*>Done/);
  assert.match(two.more, /More<\/h2><a href="https:\/\/provider\.example\.test" target="_blank" rel="noreferrer" class="cx-nav"/); assert.match(two.more, /<button type="button" class="cx-nav"[^>]*><strong>Read another file/); assert.equal(buttons(two.more), 0);
  for (const view of [null, {}, { more: [link("November 2026")] }]) { const { foot } = drawn(view); assert.equal(buttons(foot), 1); assert.match(foot, /tf-primary[^>]*>Done/); }
  assert.match(drawn({ more: [link("November 2026")] }).more, /More.*November 2026/); assert.equal(drawn({ actions: [copy] }).more, "");
});

test("the row about an online listing opens its page on the shop's website in a new tab, or is plain", () => {
  const row = (href?: string): AgentLine => ({ kind: "row", agent: "listing-check", title: "Online listing", detail: "One photo", ...(href && { href }) }), drawn = (href?: string) => renderToStaticMarkup(<AgentLines lines={[row(href)]} look="menu" />);
  assert.match(drawn("https://example-caps.in/products/trail-cap"), /^<a href="https:\/\/example-caps\.in\/products\/trail-cap" target="_blank" rel="noreferrer" class="more-menu-row">.*›<\/span><\/a>$/);
  assert.match(drawn(), /^<div class="more-menu-row">/); assert.doesNotMatch(drawn(), /›/); assert.doesNotMatch(drawn("/more/products/1"), /target=/);
});

test("the status line on an agent's own page is the one an online order has: a dot and grey words", () => {
  const drawn = (view: { status?: string; open?: boolean }) => renderToStaticMarkup(<ViewStatus view={view} />);
  assert.equal(drawn({ status: "To make · Paid", open: true }), '<p class="online-order-status" data-status="to_send">To make · Paid</p>');
  assert.equal(drawn({ status: "Closed, says Razorpay" }), '<p class="online-order-status">Closed, says Razorpay</p>'); assert.equal(drawn({}), "");
  assert.match(readFileSync("components/threadflo/sales/OnlineOrders.tsx", "utf8"), /<p className="online-order-status" data-status=/, "the same element as the order's own");
  assert.match(readFileSync("components/threadflo/sales/online-orders.css", "utf8"), /^\.tf-app \.online-order-status \{/m, "and the rule is not kept to that screen");
});

test("the likely reason for a stock difference is a further small line inside its row", () => {
  const drawn = (more?: string) => renderToStaticMarkup(<RecordRow title="Trail Cap · Rust" detail="Threadflo 8 · Shopify 10" more={more} value="2 fewer" href="/more/products/1" />);
  assert.match(drawn("Likely: 1 sent on order #1036."), /^<a [^>]*class="tf-directory-row"[^>]*><span class="tf-directory-identity"><strong>Trail Cap · Rust<\/strong><small>Threadflo 8 · Shopify 10<\/small><small>Likely: 1 sent on order #1036\.<\/small><\/span>/);
  assert.equal((drawn().match(/<small>/g) ?? []).length, 1, "without a reason the row is as it was");
  assert.doesNotMatch(readFileSync("components/threadflo/connections/StockDifferences.tsx", "utf8"), /<p[^>]*>\{why/, "nothing of it under the row's line");
});

test("the reasons on an item's Returns page are the two-line rows of the item's own page, without an arrow", () => {
  assert.equal(renderToStaticMarkup(<ReasonRow title="Too small" detail="Navy / M · SR-104" value="1 pc" />), '<div class="more-menu-row"><span><strong>Too small</strong><small>Navy / M · SR-104</small></span><span>1 pc</span></div>');
  assert.equal(renderToStaticMarkup(<ReasonRow title="No reason written" detail="" />), '<div class="more-menu-row"><span><strong>No reason written</strong></span></div>');
  const screen = readFileSync("components/threadflo/checks/ItemReturns.tsx", "utf8");
  assert.equal(screen.match(/<ReasonRow /g)!.length, 2, "the counter's reasons and the ones given online alike"); assert.doesNotMatch(screen, /tf-check-reason/);
});

test("what needs a person is a view of Online orders: its rows, no tabs and no Done", () => {
  const html = renderToStaticMarkup(<NeedYouRows view={{ title: "Online orders", sections: [{ heading: "2 need you", rows: [{ title: "#1038", detail: "Could not be delivered · answer today", value: "₹749", href: "/sales/orders/online/order?id=1" }, { title: "#77", detail: "Could not be delivered · answer today" }] }] }} />);
  assert.match(html, /^<h2 aria-live="polite">2 need you<\/h2><a class="tf-directory-row"/); assert.match(html, /<div class="tf-directory-row online-order-line"><span class="tf-directory-identity"><strong>#77/, "no arrow where there is no order to open");
  const screen = readFileSync("components/threadflo/sales/OnlineOrders.tsx", "utf8"), view = screen.slice(screen.indexOf("function OrdersNeedYou"), screen.indexOf("export function OnlineOrders()"));
  assert.match(view, /<TaskHeader title="Online orders" back="\/sales\/orders" context="Need you" \/>/); assert.match(view, /<OrderSearch /); assert.doesNotMatch(view, /final-sales-tabs|Done|<footer/);
  assert.equal(screen.match(/<OrderSearch /g)!.length, 2, "one search box, used by both");
  // Its address is one the bottom menu shows on, and the agent's own switch page opens it too.
  assert.equal(agentInfo("orders-need-you")!.page, NEED_YOU); assert.equal(NEED_YOU.split("?")[0], "/sales/orders/online");
  assert.match(readFileSync("app/more/integrations/tells/view/page.tsx", "utf8"), /if \(info\?\.page && view === info\.mainView\) redirect\(info\.page\)/);
});

test("the three pages with a new name", () => {
  const titles = (name: string) => [...readFileSync(`lib/server/connection-agents/agents/${name}.ts`, "utf8").matchAll(/title: "([^"]+)", context/g)].map(found => found[1]);
  assert.deepEqual(titles("cash-owed"), ["Cash on delivery owed"]); assert.deepEqual(titles("bank-lines"), ["Unexplained bank lines", "Unexplained bank lines", "Bank line"]);
  assert.equal(agentInfo("cash-owed")!.name, "Cash on delivery owed"); assert.equal(agentInfo("bank-lines")!.name, "Unexplained bank lines");
});

test("Back and Done on an order go to the list it was opened from, and nowhere that is not ours", () => {
  const order = "/sales/orders/online/order?id=1038", sent = "/sales/orders/online?view=done", owed = "/more/integrations/tells/view?agent=cash-owed&view=list";
  const goesBack = (href: string) => orderBack(new URL(href, "https://threadflo.invalid").searchParams.get("from"));
  for (const from of [sent, NEED_YOU, owed]) assert.equal(goesBack(openedFrom(order, from)), from);
  assert.equal(openedFrom(order, "/sales/orders/online"), order, "To send is where it goes anyway"); assert.equal(goesBack(order), "/sales/orders/online");
  assert.equal(openedFrom("/more/products/1", sent), "/more/products/1", "only an order is told");
  for (const other of ["https://evil.example.test/sales/orders/online", "//evil.example.test/sales/orders/online", "javascript:alert(1)", "/sales/orders/online/../../login", "/login", "", "http://["]) assert.equal(orderBack(other), "/sales/orders/online", other);
  assert.match(renderToStaticMarkup(<AgentRow row={{ title: "#1038", detail: "Customer not available", href: order }} from={sent} />), /href="\/sales\/orders\/online\/order\?id=1038&amp;from=%2Fsales%2Forders%2Fonline%3Fview%3Ddone"/);
  const screen = readFileSync("components/threadflo/sales/OnlineOrders.tsx", "utf8"); assert.match(screen, /back=\{back\}/); assert.match(screen, /router\.push\(back\)\}>Done/);
  assert.match(readFileSync("components/threadflo/agents/AgentViewPage.tsx", "utf8"), /openedFrom\(row\.href, /, "an agent's own list as well");
});

test("a long value keeps its label on one line and stays at the right, and a note stands clear of the status line", () => {
  const css = readFileSync("components/threadflo/sales/online-orders.css", "utf8");
  assert.match(css, /\.online-order-payment dt \{ flex: none;/); assert.match(css, /\.online-order-payment dd \{ margin: 0; text-align: right;/); assert.match(css, /\.online-order-status \+ \.tf-alert \{ margin-top: 8px; \}/);
});

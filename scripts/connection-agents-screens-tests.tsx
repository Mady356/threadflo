/**
 * How the screens draw what the agents on a shop's connections say, with the app's own parts. Made-up words; no database, no network.
 * Components are drawn to plain HTML. What needs a browser is checked there.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentLine } from "../lib/connection-agents/lines";

// The screens bring their style files with them, which only the app's own build reads.
require.extensions[".css"] = () => {};
Object.assign(globalThis, { React });
const { AgentLines } = require("../components/threadflo/agents/AgentLines") as typeof import("../components/threadflo/agents/AgentLines");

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

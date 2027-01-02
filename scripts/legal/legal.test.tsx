// npm run test:legal. These pages are public: a blank left in one is seen by every shop, and by Meta.
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { KEEP_DAYS } from "../../lib/online-agent/asks";
// The pages bring their style file with them, which only the app's own build reads.
require.extensions[".css"] = () => {};
Object.assign(globalThis, { React });
const { LEGAL } = require("../../app/legal/legal") as typeof import("../../app/legal/legal");
const page = (name: string) => (require(`../../app/legal/${name}/page`) as { default: () => React.ReactElement }).default;
const Privacy = page("privacy"), Terms = page("terms"), Deletion = page("data-deletion");

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");
for (const [name, Page] of Object.entries({ Privacy, Terms, Deletion })) test(`${name}: nothing left blank, and someone to write to`, () => {
  const html = renderToStaticMarkup(<Page />), said = text(html);
  assert.doesNotMatch(said, /\[[^\]]*\]|undefined|TODO|your-domain/i); assert.ok(said.includes(LEGAL.operator)); assert.ok(said.includes(LEGAL.effectiveDate));
  for (const to of LEGAL.emails) assert.ok(html.includes(`mailto:${to}`), to);
});
test("the part about Google, where sign-in with Google is on, has no blank either", () => {
  const was = process.env.NEXT_PUBLIC_THREADFLO_GOOGLE_SIGN_IN; process.env.NEXT_PUBLIC_THREADFLO_GOOGLE_SIGN_IN = "1";
  try { const said = text(renderToStaticMarkup(<Privacy />)); assert.match(said, /Signing in with Google/); assert.doesNotMatch(said, /\[[^\]]*\]|undefined/); } finally { if (was === undefined) delete process.env.NEXT_PUBLIC_THREADFLO_GOOGLE_SIGN_IN; else process.env.NEXT_PUBLIC_THREADFLO_GOOGLE_SIGN_IN = was; }
});
test("the part about pages a shop sends shows only once a shop may send them, and says everything that is kept", () => {
  const was = process.env.THREADFLO_PICKS, said = (setting: string) => { process.env.THREADFLO_PICKS = setting; return text(renderToStaticMarkup(<Privacy />)); };
  try {
    assert.doesNotMatch(said(""), /Pages a shop sends you/); const on = said("00000000-0000-4000-8000-000000000001"); assert.match(on, /Pages a shop sends you/); assert.doesNotMatch(on, /\[[^\]]*\]|undefined/);
    // The tables keep these and nothing else about her visit (scripts/picks/picks.test.ts).
    for (const kept of ["how many times the page is opened", "how many hearts each piece gets", "when it was last opened", "the day you choose to come, and when you chose it", "never who opened the page or who tapped"]) assert.ok(on.includes(kept), kept);
  } finally { if (was === undefined) delete process.env.THREADFLO_PICKS; else process.env.THREADFLO_PICKS = was; }
});
test("the privacy page names who gets the data, and who hears a complaint", () => {
  const said = text(renderToStaticMarkup(<Privacy />)); assert.match(said, new RegExp(`deleted ${KEEP_DAYS} days after you last asked`)); for (const company of ["Vercel", "Supabase", "OpenAI"]) assert.ok(said.includes(company), company); assert.ok(said.includes(LEGAL.grievanceOfficer));
});

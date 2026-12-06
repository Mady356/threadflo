import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Snapshot } from "../../app/internal/control-room/control-room-model";

const requireFixture = createRequire(import.meta.url);
const previousCssLoader = requireFixture.extensions[".css"];
let Evidence: typeof import("../../app/internal/control-room/evidence").Evidence;

try {
  // The inspector only uses the stylesheet for class names.
  requireFixture.extensions[".css"] = module => { module.exports = {}; };
  ({ Evidence } = requireFixture("../../app/internal/control-room/evidence"));
} finally {
  if (previousCssLoader) requireFixture.extensions[".css"] = previousCssLoader;
  else delete requireFixture.extensions[".css"];
}

type Metrics = NonNullable<Snapshot["runtime"]["metrics"]["value"]>;
type Input = Metrics["inputs"][number];
type Coverage = Pick<Input, "source" | "recordsRead" | "rowLimit" | "truncated"> & Partial<Input>;

const completeCoverage = {
  source: "ops_events",
  recordsRead: 120,
  rowLimit: 500,
  truncated: false,
} satisfies Coverage;
const measuredRate = {
  moduleId: "module:product_capture",
  nodeId: "workflow:product_capture",
  state: "ok",
  reason: null,
  value: 0.125,
  numerator: 15,
  denominator: 120,
  sampleSize: 120,
} satisfies Metrics["results"][number];
const consistencyNote = "Paginated reads use a separate database snapshot for each page. Records can change between pages.";
const window = {
  days: 7,
  from: "2026-11-28T00:00:00.000Z",
  to: "2026-12-05T00:00:00.000Z",
};

function renderRates(input: Coverage, results: Metrics["results"] = [measuredRate]) {
  // The observation selection only uses the runtime portion of the snapshot.
  const snapshot = {
    schemaVersion: 1,
    readOnly: true,
    runtime: {
      scope: "global_operator",
      window,
      workers: {},
      integrations: {},
      metrics: {
        source: "ops_events",
        observedAt: window.to,
        state: "available",
        reason: null,
        value: { inputs: [input], results },
      },
    },
  } as unknown as Snapshot;

  // Also support local TSX runners using the classic JSX transform.
  const jsxGlobal = globalThis as { React?: typeof React };
  const previousReact = jsxGlobal.React;
  jsxGlobal.React = React;
  try {
    return renderToStaticMarkup(React.createElement(Evidence, {
      snapshot,
      selection: { kind: "observation", id: "rates" },
      onNavigate: () => assert.fail("Rendering should not navigate"),
    }));
  } finally {
    if (previousReact === undefined) delete jsxGlobal.React;
    else jsxGlobal.React = previousReact;
  }
}

test("paginated workflow rates show the consistency note in the source coverage", () => {
  const markup = renderRates({ ...completeCoverage, consistency: "read_committed_pages" });

  assert.match(markup, /<h2>Workflow failure rates<\/h2>/);
  assert.match(markup, /<dt>Source<\/dt><dd><code>ops_events<\/code><\/dd>/);
  assert.match(markup, /Global operator view · 7-day window/);
  assert.match(markup, /<dt>Window starts<\/dt><dd>[^<]+ UTC<\/dd>/);
  assert.ok(markup.includes(`ops_events · 120 of at most 500 records read · ${consistencyNote}</p>`));
  assert.match(markup, />12\.5%<\/span>/);
  assert.match(markup, /15 failures \/ 120 eligible outcomes · sample 120/);
  assert.doesNotMatch(markup, /Coverage clipped|Rate withheld/);
});

test("single-statement workflow rates omit the consistency note", () => {
  const markup = renderRates({ ...completeCoverage, consistency: "single_statement" });

  assert.match(markup, /ops_events · 120 of at most 500 records read<\/p>/);
  assert.match(markup, />12\.5%<\/span>/);
  assert.ok(!markup.includes(consistencyNote));
});

test("missing consistency preserves clipped coverage and withheld rates", () => {
  const markup = renderRates(
    { ...completeCoverage, recordsRead: 500, truncated: true, reason: "row_limit_reached" },
    [{
      ...measuredRate,
      state: "unavailable",
      reason: "row_limit_reached",
      value: null,
      numerator: null,
      denominator: null,
      sampleSize: 0,
    }],
  );

  assert.match(markup, /ops_events · 500 of at most 500 records read · Coverage clipped · The snapshot reached its row limit\./);
  assert.match(markup, />Rate withheld<\/span>/);
  assert.match(markup, /<small>The snapshot reached its row limit\.<\/small>/);
  assert.ok(!markup.includes(consistencyNote));
  assert.doesNotMatch(markup, />12\.5%<\/span>/);
});

test("workflow rates retain the empty-state message", () => {
  const markup = renderRates(completeCoverage, []);

  assert.match(markup, /No workflow rates are available for this window\./);
  assert.ok(!markup.includes(consistencyNote));
});

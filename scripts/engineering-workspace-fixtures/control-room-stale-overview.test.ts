import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";

const componentDirectory = "app/internal/control-room";
const observedAt = "2026-12-06T12:00:00Z";
const titles = ["Active reports", "Recorded integration failures", "Product-capture heartbeat"];

function snapshot(days: number, reports: number, failures: number, heartbeatAge: number) {
  const observation = (source: string, value: unknown, state = "available") => ({
    source, value, state, observedAt, reason: state === "stale" ? "heartbeat_expired" : null,
  });
  const unavailable = observation("synthetic", null, "unavailable");
  return {
    schemaVersion: 1,
    readOnly: true,
    repository: { revision: "3b2e3e98549f9ceb02fad10b6982255345b52bae", findings: [] },
    runtime: {
      scope: "global_operator",
      observedAt,
      window: { days, from: days === 7 ? "2026-11-29T12:00:00Z" : "2026-11-06T12:00:00Z" },
      activeIncidents: observation("synthetic.incidents", { total: reports }),
      integrations: {
        failureObservations: observation("synthetic.integrations", {
          recordedFailures: failures, eventName: "synthetic_failure",
        }),
        providerHealth: unavailable,
      },
      workers: {
        productCaptureHeartbeat: observation("synthetic.heartbeat", {
          ageMs: heartbeatAge * 1000,
          staleAfterMs: 60_000,
          lastSeenAt: new Date(Date.parse(observedAt) - heartbeatAge * 1000).toISOString(),
        }, heartbeatAge >= 60 ? "stale" : "available"),
        queueAndExecutionHealth: unavailable,
      },
      failureSignals: unavailable,
      metrics: unavailable,
    },
  };
}

// Load the real UI modules with a small hook harness so each request and render is local.
function loadModule(file: string, dependencies: Record<string, unknown>, globals = {}) {
  const filename = `${componentDirectory}/${file}`;
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });
  const exports: Record<string, unknown> = {};
  runInNewContext(outputText, {
    ...globals,
    exports,
    require(id: string) {
      assert.ok(Object.hasOwn(dependencies, id), `Unexpected dependency in ${file}: ${id}`);
      return dependencies[id];
    },
  }, { filename });
  return exports;
}

type Element = ReactElement<{
  children?: ReactNode;
  "aria-label"?: string;
  role?: string;
  onClick?: (event: { currentTarget: { focus(): void } }) => void;
  onChange?: (event: { target: { value: string } }) => void;
}>;

function* elements(tree: ReactNode): Generator<Element> {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<Element["props"]>(child)) continue;
    if (typeof child.type === "function") {
      yield* elements((child.type as (props: Element["props"]) => ReactNode)(child.props));
    } else {
      yield child;
      yield* elements(child.props.children);
    }
  }
}

function find(tree: ReactNode, match: (element: Element) => boolean) {
  for (const element of elements(tree)) {
    if (match(element)) return element;
  }
}

function click(button: Element) {
  assert.ok(button.props.onClick);
  button.props.onClick({ currentTarget: { focus() {} } });
}

function mount(responses: Array<Response | Promise<Response>>) {
  const requests: string[] = [];
  const slots: unknown[] = [];
  const effects: Array<() => void> = [];
  let cursor = 0;
  let mounted = false;

  const hooks = {
    useState<T>(initial: T) {
      const slot = cursor++;
      if (!(slot in slots)) slots[slot] = initial;
      return [slots[slot], (value: T) => { slots[slot] = value; }];
    },
    useRef<T>(initial: T) {
      const slot = cursor++;
      if (!(slot in slots)) slots[slot] = { current: initial };
      return slots[slot];
    },
    useEffect(effect: () => void) {
      if (!mounted) effects.push(effect);
    },
    useCallback<T>(callback: T) {
      return callback;
    },
  };
  const model = loadModule("control-room-model.ts", {
    "./release-evidence-state": {},
  });
  const shared = {
    "./control-room-model": model,
    "./control-room.module.css": {},
    "react/jsx-runtime": jsxRuntime,
    react: hooks,
  };
  const room = loadModule("control-room.tsx", {
    ...shared,
    "next/link": "a",
    "@/lib/auth/session-policy": { SIGN_OUT_SIGNAL: "synthetic-sign-out" },
    "./evidence": loadModule("evidence.tsx", shared),
    "./linked-engineering": {},
  }, {
    AbortController,
    queueMicrotask,
    requestAnimationFrame: (callback: () => void) => callback(),
    window: { addEventListener() {}, removeEventListener() {} },
    async fetch(url: string) {
      requests.push(url);
      const response = responses.shift();
      assert.ok(response, `Unexpected request: ${url}`);
      return response;
    },
  });
  const ControlRoom = (room.ControlRoom ?? room.default) as (props: {
    environment: string;
    engineeringGoals: boolean;
  }) => ReactNode;
  assert.equal(typeof ControlRoom, "function");

  function render() {
    cursor = 0;
    const tree = ControlRoom({ environment: "Local fixture", engineeringGoals: false });
    if (!mounted) {
      mounted = true;
      for (const effect of effects) effect();
    }
    return tree;
  }

  render();
  return { render, requests };
}

function overview(tree: ReactNode) {
  return find(tree, element => element.props["aria-label"] === "System overview");
}

function checkCards(tree: ReactNode, values: string[], labels: string[]) {
  const section = overview(tree);
  assert.ok(section);
  const cards = Array.from(elements(section.props.children)).filter(element => element.type === "button");
  assert.equal(cards.length, titles.length);
  for (const [index, card] of cards.entries()) {
    const parts = Array.from(elements(card.props.children));
    assert.deepEqual(parts.map(part => [part.type, Children.toArray(part.props.children).join("")]), [
      ["span", titles[index]],
      ["strong", values[index]],
      ["small", labels[index]],
    ]);
  }
  return cards;
}

test("a failed window refresh marks every retained overview card and a retry restores observation labels", async () => {
  let finishRetry!: (response: Response) => void;
  const retryResponse = new Promise<Response>(resolve => { finishRetry = resolve; });
  const room = mount([
    Response.json(snapshot(7, 3, 11, 15)),
    new Response(null, { status: 503 }),
    retryResponse,
    new Response(null, { status: 403 }),
  ]);
  await setImmediate();

  const retainedValues = ["3", "11", "15s old"];
  checkCards(room.render(), retainedValues, ["Observed · Point in time", "Observed · 7 days", "Observed · Point in time"]);
  const window = find(room.render(), element => element.type === "select");
  assert.ok(window?.props.onChange);
  window.props.onChange({ target: { value: "30" } });
  await setImmediate();

  const failed = room.render();
  assert.equal(find(failed, element => element.props.role === "status")?.props.children?.toString().includes("Refresh failed. The last snapshot is stale."), true);
  const staleLabels = [
    "Stale snapshot · Point in time", "Stale snapshot · 7 days", "Stale snapshot · Point in time",
  ];
  const cards = checkCards(failed, retainedValues, staleLabels);
  const sources = ["synthetic.incidents", "synthetic.integrations", "synthetic.heartbeat"];
  const details = ["3 open or investigating", "7-day window", "15s · stale at 60s"];
  for (const [index, card] of cards.entries()) {
    click(card);
    const inspector = find(room.render(), element => element.props["aria-label"] === "Evidence inspector");
    assert.ok(inspector);
    const markup = renderToStaticMarkup(inspector);
    assert.ok(markup.includes(`<h2>${titles[index]}</h2>`), markup);
    assert.ok(markup.includes(`<code>${sources[index]}</code>`), markup);
    assert.ok(markup.includes("<dt>Evidence status</dt><dd>Observed</dd>"), markup);
    assert.ok(markup.includes(details[index]), markup);
  }

  const refresh = find(room.render(), element => element.type === "button" && element.props.children === "Refresh");
  assert.ok(refresh);
  click(refresh);
  await setImmediate();
  checkCards(room.render(), retainedValues, staleLabels);

  finishRetry(Response.json(snapshot(30, 6, 24, 125)));
  await setImmediate();
  checkCards(room.render(), ["6", "24", "125s old"], [
    "Observed · Point in time", "Observed · 30 days", "Stale · Point in time",
  ]);
  assert.equal(find(room.render(), element => element.props.role === "status"), undefined);

  click(refresh);
  await setImmediate();
  const denied = room.render();
  assert.equal(overview(denied), undefined);
  assert.equal(find(denied, element => element.props["aria-label"] === "Evidence inspector"), undefined);
  const denial = find(denied, element => element.props.role === "status");
  assert.ok(denial);
  assert.ok(renderToStaticMarkup(denial).includes("Operator access is unavailable."));
  assert.deepEqual(room.requests, [7, 30, 30, 30].map(days => `/api/internal/living-map/control-room?days=${days}`));
});

test("an initial Control Room failure shows the unavailable message without overview cards", async () => {
  const room = mount([new Response(null, { status: 503 })]);
  await setImmediate();

  const tree = room.render();
  assert.equal(overview(tree), undefined);
  const status = find(tree, element => element.props.role === "status");
  assert.ok(status);
  assert.ok(renderToStaticMarkup(status).includes("Control Room is unavailable. Refresh to try again."));
});

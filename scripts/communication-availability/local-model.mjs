import assert from "node:assert/strict";
import { readFile, writeFile, link, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { ALIAS, MODEL_SHA, decode, keyFor } from "./candidate.mjs";

export function localPredictor(cache, reply, trace = {}) {
  return async function predict(request, check = decode) {
    const path = join(cache, keyFor(request) + ".json");
    try {
      const saved = JSON.parse(await readFile(path, "utf8"));
      trace.usage = saved.usage;
      trace.cached = true;
      return saved.content;
    } catch (e) { if (e.code !== "ENOENT") throw e; }
    const response = await fetch("http://127.0.0.1:18765/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
      redirect: "error", signal: AbortSignal.timeout(120000),
    });
    if (!response.ok) throw new Error("Inference HTTP " + response.status + ": " + (await response.text()).slice(0,300));
    const body = await response.json();
    assert.equal(body.model, ALIAS);
    assert.equal(body.choices?.[0]?.finish_reason, "stop");
    const content = body.choices[0].message.content;
    check(reply, content);
    const usage = body.usage;
    trace.usage = usage;
    const temp = path + "." + randomUUID();
    await writeFile(temp, JSON.stringify({ modelSha: MODEL_SHA, content, usage }), { flag: "wx" });
    try { await link(temp, path); } catch (e) { if (e.code !== "EEXIST") throw e; } finally { await unlink(temp); }
    return content;
  }
}

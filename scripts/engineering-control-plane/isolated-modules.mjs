import ts from "typescript";

// The container is the security boundary. The separate VM realm keeps candidate
// code away from the verifier's streams, runtime globals and other case runs.
export const moduleDriver = `
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { posix } from "node:path";

const { modules, calls } = JSON.parse(readFileSync(0, "utf8"));
const output = [];
// A fresh context per case prevents candidate state from affecting other probes.
for (const { file, name, args } of calls) {
  const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
  const invoke = vm.runInContext(\`(() => {
    for (const value of [Object, Array, Function, String, Number, Boolean, Date, RegExp, Map, Set, Error, Promise,
      Intl.NumberFormat, Intl.DateTimeFormat]) { Object.freeze(value.prototype); Object.freeze(value); }
    for (const value of [JSON, Math, Reflect, Intl]) Object.freeze(value);
    const parse = JSON.parse;
    const stringify = JSON.stringify;
    const apply = Reflect.apply;
    return (fn, input) => stringify(apply(fn, undefined, parse(input)));
  })()\`, context);
  const loaded = new Map();
  const load = id => {
    if (!Object.hasOwn(modules, id)) throw new Error("module_outside_snapshot");
    if (!loaded.has(id)) loaded.set(id, new vm.SourceTextModule(modules[id], { context, identifier: id }));
    return loaded.get(id);
  };
  try {
    const entry = load(file);
    await entry.link((specifier, owner) => {
      if (specifier.startsWith("@/")) specifier = specifier.slice(2);
      else if (specifier.startsWith(".")) specifier = posix.normalize(posix.join(posix.dirname(owner.identifier), specifier));
      else throw new Error("external_module_denied");
      if (!Object.hasOwn(modules, specifier)) {
        specifier = [specifier + ".ts", specifier + ".js", specifier + ".mjs"].find(path => Object.hasOwn(modules, path));
      }
      return load(specifier);
    });
    await entry.evaluate({ timeout: 1000 });
    if (typeof entry.namespace[name] !== "function") throw new Error("verification_export_missing");
    const value = invoke(entry.namespace[name], JSON.stringify(args));
    output.push({ ok: true, value: JSON.parse(value) });
  } catch {
    output.push({ ok: false });
  }
}
process.stdout.write(JSON.stringify(output));
`;

export function compileModules(files) {
  return Object.fromEntries(Object.entries(files).map(([file, source]) => {
    if (typeof source !== "string" || Buffer.byteLength(source) > 110_000) throw new Error("invalid_snapshot_module");
    const result = ts.transpileModule(source, {
      fileName: file, reportDiagnostics: true,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, isolatedModules: true },
    });
    if (result.diagnostics?.some(item => item.category === ts.DiagnosticCategory.Error)) throw new Error("candidate_syntax_failed");
    return [file, result.outputText];
  }));
}

import { MutationBlocked } from "./contract";

const norm = (q: string) => q.replace(/#[^\n]*/g, "").replace(/\s+/g, " ").trim();

/**
 * assertReadOnly for GraphQL endpoints: only the adapter's own declared query documents may be sent.
 * Mutations, subscriptions, ad-hoc queries, batched arrays, client-supplied persisted-query hashes and
 * non-scalar variables are refused. Keyword filtering is not used because it can be evaded.
 */
export function persistedQueries(queries: Record<string, string>) {
  const allowed = new Map(Object.entries(queries).map(([name, q]) => [norm(q), name]));
  for (const q of allowed.keys()) if (!/^query\b/.test(q) || /\b(mutation|subscription)\b/.test(q)) throw new Error("persisted GraphQL documents must be named queries");
  return (body: string) => {
    let parsed: unknown;
    try { parsed = JSON.parse(body); } catch { throw new MutationBlocked("GraphQL body must be JSON"); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new MutationBlocked("batched or non-object GraphQL requests are not allowed");
    const { query, variables, operationName, ...rest } = parsed as Record<string, unknown>;
    if (Object.keys(rest).length) throw new MutationBlocked(`GraphQL fields not allowed: ${Object.keys(rest).join(", ")}`);
    if (typeof query !== "string" || !allowed.has(norm(query))) throw new MutationBlocked("GraphQL document is not one of the adapter's declared read queries");
    if (operationName !== undefined && operationName !== allowed.get(norm(query))) throw new MutationBlocked("operationName does not match the declared query");
    if (variables !== undefined) {
      if (!variables || typeof variables !== "object" || Array.isArray(variables)) throw new MutationBlocked("GraphQL variables must be an object");
      for (const v of Object.values(variables)) {
        const ok = (x: unknown) => x === null || ["string", "number", "boolean"].includes(typeof x);
        if (!(ok(v) || (Array.isArray(v) && v.every(ok)))) throw new MutationBlocked("GraphQL variables must be scalars");
      }
    }
  };
}

import packJson from "@/fixtures/intelligence-decisions/pack.json";
import type { DecisionCase, DecisionPack } from "@/lib/intelligence/decisions/contracts";
import { checkCase } from "@/lib/intelligence/decisions/guard";

/**
 * Read-only access to the committed decision pack (built by
 * `npm run decisions:build`). Nothing here writes, executes or calls a provider.
 * The guard runs again on load so an edited pack cannot bypass the evidence rules.
 */
const pack = packJson as unknown as DecisionPack;

export function decisionPack(): DecisionPack & { guard: { case: string; problems: string[] }[] } {
  return { ...pack, guard: pack.cases.map((c) => ({ case: c.slug, problems: checkCase(c) })).filter((g) => g.problems.length) };
}

export function decisionCase(slug: string): { pack: DecisionPack; case: DecisionCase; problems: string[] } | null {
  const c = pack.cases.find((x) => x.slug === slug);
  return c ? { pack, case: c, problems: checkCase(c) } : null;
}

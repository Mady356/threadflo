import { NextRequest, NextResponse } from "next/server";
import { getNode } from "@/lib/living-map/graph";
import { noteChange, validNoteId } from "@/lib/living-map/component-notes";
import { containsOrigin, projectComponentRegistry } from "@/lib/living-map/component-workspace";
import { requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { engineeringResponseHeaders as headers, readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { withEngineeringLedger } from "@/lib/living-map/engineering-ledger";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const reply = (value: unknown, status = 200) => NextResponse.json(value, { headers, status });
export async function GET(req: NextRequest) {
  if (!await requireEngineeringFounder()) return reply({ error: "not_found" }, 404);
  const query = req.nextUrl.searchParams;
  const component = query.get("component");
  const id = query.get("id");
  const before = query.get("before");
  if (!component || !getNode(component) || [...query.keys()].some(key => !["component", "id", "before"].includes(key) || query.getAll(key).length > 1) ||
      (id !== null && !validNoteId(id)) || (before !== null && (!id || !/^\d{1,12}$/.test(before)))) return reply({ error: "invalid_note" }, 400);
  try {
    return await withEngineeringLedger(false, store => id ? (store.note(component, id)
      ? reply(store.history(component, id, before ? Number(before) : undefined)) : reply({ error: "not_found" }, 404))
      : reply(store.notes(component)));
  } catch { return reply({ error: "notes_unavailable" }, 503); }
}

export async function POST(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  if (!founder) return reply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, founder.origin)) return reply({ error: "origin_denied" }, 403);
  try {
    const change = noteChange(await readEngineeringCommand(req));
    const { note, conflict } = await withEngineeringLedger(true, (store, goals) => {
      if (change.links.finding || change.links.goal) {
        const component = projectComponentRegistry(null, () => null).components.find(item => item.id === change.component)!;
        if (change.links.finding && !component.findings.includes(change.links.finding)) throw new Error("invalid_note");
        if (change.links.goal) {
          const origin = goals.origin(change.links.goal)?.captured;
          if (!origin || !containsOrigin(component, origin)) throw new Error("invalid_note");
        }
      }
      return store.save(founder.id, change);
    });
    return conflict ? reply({ error: "note_conflict", current: note }, 409) : reply({ note });
  } catch (error) {
    return error instanceof Error && ["invalid_note", "invalid_command"].includes(error.message)
      ? reply({ error: "invalid_note" }, 400) : reply({ error: "notes_unavailable" }, 503);
  }
}

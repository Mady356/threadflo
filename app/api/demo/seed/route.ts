import { NextResponse } from "next/server";
import { AuthError, authErrorResponse, requireAuth } from "@/lib/server/auth";
import {
  getDemoSeedStatus,
  loadDemoSeed,
  resetDemoSeed,
  fetchDemoSnapshot,
  persistDemoSnapshot,
} from "@/lib/server/demo/seed-database";
import { assertDemoMutationAllowed, getAppEnvironment, validateEnvironmentDatabaseBinding } from "@/lib/server/environment";
import { getDemoSeedMeta } from "@/lib/demo/seed-meta";
import type { TemporaryLocalData } from "@/services/data/temporaryLocalDataStore";

function requireDemoAdmin(role: string | null) {
  if (!role || !["owner", "admin"].includes(role)) {
    throw new AuthError("Demo seed controls require owner/admin.", 403);
  }
}

/** GET — seed status + optional snapshot (authenticated). */
export async function GET(request: Request) {
  try {
    const envCheck = validateEnvironmentDatabaseBinding();
    const status = await getDemoSeedStatus();
    const url = new URL(request.url);
    const includePayload = url.searchParams.get("includePayload") === "1";

    let payload = null;
    if (includePayload) {
      await requireAuth();
      payload = await fetchDemoSnapshot();
    }

    return NextResponse.json({
      ok: true,
      environment: getAppEnvironment(),
      envWarnings: envCheck.warnings,
      meta: getDemoSeedMeta(),
      status,
      payload,
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

/** POST — load | reset | persist | validate */
export async function POST(request: Request) {
  try {
    assertDemoMutationAllowed("demo_seed_api");
    const user = await requireAuth();
    requireDemoAdmin(user.role);

    const body = (await request.json()) as {
      action?: "load" | "reset" | "persist" | "validate";
      force?: boolean;
      confirm?: boolean;
      payload?: TemporaryLocalData;
    };

    if (body.action === "validate") {
      const status = await getDemoSeedStatus();
      const snap = await fetchDemoSnapshot();
      const productCount = snap?.products?.length || 0;
      const unitCount = snap?.inventoryUnits?.length || 0;
      const saleCount = snap?.saleEntries?.length || 0;
      return NextResponse.json({
        ok: true,
        status,
        validation: {
          hasSnapshot: Boolean(snap),
          productCount,
          unitCount,
          saleCount,
          isSynthetic: Boolean(snap?.isSyntheticDemo || snap?.businessGroup?.is_demo),
          analyticsAsOf: snap?.analyticsAsOf || null,
        },
      });
    }

    if (body.action === "load") {
      const result = await loadDemoSeed({ force: Boolean(body.force), actorUserId: user.id });
      return NextResponse.json(result);
    }

    if (body.action === "reset") {
      if (!body.confirm) {
        return NextResponse.json(
          {
            error: "Reset requires confirm=true. Transactions made after loading the demo will be discarded.",
            requiresConfirm: true,
          },
          { status: 400 },
        );
      }
      const result = await resetDemoSeed({ confirm: true, actorUserId: user.id });
      return NextResponse.json({
        ...result,
        warning: "Demo reset complete. Post-seed transactions were discarded.",
      });
    }

    if (body.action === "persist") {
      if (!body.payload) return NextResponse.json({ error: "payload required" }, { status: 400 });
      const result = await persistDemoSnapshot(body.payload, user.id);
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "Unknown action. Use load|reset|persist|validate." }, { status: 400 });
  } catch (error) {
    return authErrorResponse(error);
  }
}

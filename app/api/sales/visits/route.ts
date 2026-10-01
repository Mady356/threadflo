import { instrumentRoute } from "@/lib/server/performance";
import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { boundedBody } from "@/lib/server/vision-storage";
import { salesDatabase } from "@/lib/server/sales-database";
import { meaningfulVisit, type VisitRecord } from "@/lib/threadflo/sales-visit";
import {
  allowedEntities,
  salesActor,
  salesCommand,
  visitDetails,
} from "@/lib/server/sales-workspace";
const json = (value: unknown) =>
  NextResponse.json(value, { headers: { "Cache-Control": "no-store" } });
async function handleGET(request: Request) {
  try {
    const actor = await salesActor(),
      url = new URL(request.url),
      id = url.searchParams.get("id");
    if (id) return json(await visitDetails(actor, id));
    const entities = await allowedEntities(actor),
      entity = url.searchParams.get("entity");
    if (entity && !entities.includes(entity))
      throw new AuthError("Location not authorised", 403);
    const data: VisitRecord[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data: batch, error } = await salesDatabase()
        .from("sales_visits")
        .select("*")
        .eq("business_id", actor.businessId)
        .in("company_entity_id", entity ? [entity] : entities)
        .neq("status", "discarded")
        .order("updated_at", { ascending: false })
        .range(offset, offset + 999);
      if (error)
        throw new AuthError(
          "Sales visits unavailable. Apply migration 027.",
          503,
        );
      data.push(...(batch || []));
      if ((batch || []).length < 1000) break;
    }
    if (url.searchParams.get("home")) {
      const q = (url.searchParams.get("q") || "").toLowerCase(),
        filter = url.searchParams.get("filter") || "All",
        page = Math.max(1, Number(url.searchParams.get("page")) || 1);
      const matches = data.filter((r) =>
        [
          r.document.document.h.customer_name,
          r.document.document.h.mobile,
          "SAL-" + r.id.slice(0, 8),
          r.sale_id,
        ]
          .join(" ")
          .toLowerCase()
          .includes(q),
      );
      const confirmed = matches.filter((r) => r.status === "confirmed"),
        counts = {
          All: confirmed.length,
          "To fulfil": confirmed.filter((r) => !r.fulfilled).length,
          "Payment due": confirmed.filter(
            (r) => r.total - r.returned - r.paid > 0,
          ).length,
        };
      const selected = confirmed.filter(
        (r) =>
          filter === "All" ||
          (filter === "To fulfil" && !r.fulfilled) ||
          (filter === "Payment due" && r.total - r.returned - r.paid > 0),
      );
      return json({
        visits: selected.slice((page - 1) * 20, page * 20),
        drafts: data.filter(
          (r) => r.status === "active" && meaningfulVisit(r.document),
        ),
        counts,
        total: selected.length,
      });
    }
    return json({ visits: data });
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json({ error: "Could not load sales" }, { status: 503 });
  }
}
async function handlePOST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed", 403);
    const actor = await salesActor(true);
    return json(
      await salesCommand(
        actor,
        await (await boundedBody(request, 512 * 1024)).json(),
      ),
    );
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: e instanceof Error ? e.message : "Could not save sale" },
          { status: 503 },
        );
  }
}

export const GET = instrumentRoute("sales-read", handleGET);

export const POST = instrumentRoute("sales-write", handlePOST);

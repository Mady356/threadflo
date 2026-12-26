import { instrumentRoute } from "@/lib/server/performance";
import {mapConcurrent} from '@/lib/async-work';
import {withIntelligenceReadCache} from '@/lib/server/intelligence-workspace';
import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { adminRole } from "@/lib/server/sales-workspace";
import { allowedEntities } from "@/lib/server/intelligence-workspace";
import {
  executeReport,
  reportSnapshot,
  allRows,
} from "@/lib/server/intelligence-reports";
import { reportDefinition, REPORTS } from "@/lib/intelligence/reports";
import {
  db,
  checked,
  uuid,
  intelligenceActor,
  scope,
  thread,
  purchase,
  proposal,
  prepare,
  command,
  send,
  chatDetails,
  salesReport,
  defaultReport,
  domainAllowed,
  eligibleApprovers,
} from "@/lib/server/intelligence-workspace";
import { validateReport, purchaseTotals } from "@/lib/intelligence/workspace";
import { boundedBody } from "@/lib/server/vision-storage";
import { intelligenceRecord, intelligenceRecords, type RecordKind } from "@/lib/server/intelligence-records";
import { askRefusal } from "@/lib/intelligence/ask-switch";

export const runtime = "nodejs";
export const maxDuration = 60;
const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
const fail = (e: unknown) =>
  json(
    { error: e instanceof Error ? e.message : "Intelligence unavailable." },
    e instanceof AuthError ? e.status : 400,
  );
async function handleGET(request: Request) {
  try {
    const actor = await intelligenceActor(),
      q = new URL(request.url).searchParams,
      view = q.get("view") || "home",
      entity = q.get("entity") || "";
    if (view === "thread")
      return json(
        await chatDetails(
          actor,
          uuid(q.get("id")),
          q.get("before") || undefined,
        ),
      );
    if (view === "proposal") {
      const p = await proposal(actor, uuid(q.get("id")));
      if (p.capability === "production.due_date") {
        const { dueDateStatus } = await import("@/lib/server/intelligence-actions");
        return json({ proposal: await dueDateStatus(actor, p.id) });
      }
      return json({ proposal: p });
    }
    if (view === "export") {
      // Exports the exact saved snapshot after re-authorising every contributing domain.
      const report = await reportSnapshot(actor, uuid(q.get("id")), 0, true);
      const { reportCsv } = await import("@/lib/intelligence/csv");
      const name = `${report.title}-${report.asOf.slice(0, 10)}`.replace(/[^A-Za-z0-9-]+/g, "-").slice(0, 80);
      return new NextResponse(reportCsv(report, report.entityName || report.entityId), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${name}.csv"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (view === "capabilities") {
      const { CAPABILITIES } = await import("@/lib/intelligence/capabilities");
      const { creativeLocalEnabled } = await import("@/lib/server/intelligence-creative");
      const { AGENT_ROLES } = await import("@/lib/intelligence/agent-roles");
      return json({ agents: AGENT_ROLES, capabilities: CAPABILITIES.map(capability =>
        capability.id === "creative.compose" && creativeLocalEnabled() && adminRole(actor.role)
          ? { ...capability, enabled: true, blocker: undefined } : capability) });
    }
    if (view === "snapshot") {
      const offset = Number(q.get("offset") || 0);
      if (!Number.isInteger(offset) || offset < 0 || offset > 20000)
        throw new AuthError("Invalid source offset", 400);
      return json({
        report: await reportSnapshot(actor, uuid(q.get("id")), offset),
      });
    }
    if (view === "audit") {
      const record = await purchase(actor, uuid(q.get("id")), entity);
      return json({
        events: checked(
          await db()
            .from("intelligence_audit")
            .select("*")
            .eq("business_id", actor.businessId)
            .eq("purchase_id", record.purchase_id)
            .order("created_at", { ascending: false })
            .limit(100),
        ),
      });
    }
    const entities = await allowedEntities(actor);
    if (!entities.includes(entity))
      throw new AuthError("Choose an authorised branch.", 403);
    if (view === "record") return json({record: await intelligenceRecord(actor,entity,q.get("kind") as RecordKind,uuid(q.get("id")))});
    if (view === "insights") {
      const { listInsights } = await import("@/lib/server/intelligence-insights");
      return json(await listInsights(actor, entity, { force: q.get("refresh") === "true" }));
    }
    if (view === "approvals") {
      await scope(actor, entity, "purchase");
      if (!adminRole(actor.role))
        throw new AuthError(
          "Approval access requires an owner, admin or manager",
          403,
        );
      return json({
        approvals: checked(
          await db()
            .from("intelligence_proposals")
            .select("*")
            .eq("business_id", actor.businessId)
            .eq("entity_id", entity)
            .eq("status", "awaiting")
            .order("created_at")
            .limit(100),
        ),
      });
    }
    if (view === "approvers")
      return json({ approvers: await eligibleApprovers(actor, entity) });
    if (view === "records" && q.get("kind") && q.get("kind") !== "purchase") return json(await intelligenceRecords(actor,entity,q.get("kind") as RecordKind,q.get("search")||"",Number(q.get("offset")||0)));
    if (view === "threads") {
      if (!/^\d{1,6}$/.test(q.get("offset") || "0"))
        throw new AuthError("Invalid history offset.", 400);
      const query = db()
        .from("intelligence_threads")
        .select("*")
        .eq("business_id", actor.businessId)
        .eq("user_id", actor.userId)
        .eq("entity_id", entity)
        .is("deleted_at", null)
        .eq("archived", q.get("archived") === "true")
        .in(
          "domain",
          ["business", "purchase", "sales", "inventory", "production"].filter(
            (d) => domainAllowed(actor, d),
          ),
        )
        .order("pinned", { ascending: false })
        .order("updated_at", { ascending: false })
        .range(Number(q.get("offset") || 0), Number(q.get("offset") || 0) + 39);
      const search = (q.get("search") || "")
        .slice(0, 100)
        .replace(/[%_\\]/g, "");
      const rows = search
        ? checked(
            await db().rpc("intelligence_search_threads", {
              p_business: actor.businessId,
              p_actor: actor.userId,
              p_entity: entity,
              p_search: search,
              p_archived: q.get("archived") === "true",
              p_domains: [
                "business",
                "purchase",
                "sales",
                "inventory",
                "production",
              ].filter((d) => domainAllowed(actor, d)),
              p_offset: Number(q.get("offset") || 0),
            }),
          )
        : checked(await query);
      const visible = await mapConcurrent(rows, 4, async (row: any) => {
        try {
          await thread(actor, row.id);
          return row;
        } catch (e) {
          if (!(e instanceof AuthError) || ![403, 404].includes(e.status))
            throw e;
        }
        return null;
      });
      return json({ threads: visible.filter(Boolean), hasMore: rows.length === 40 });
    }
    if (view === "reports") {
      await scope(actor, entity, "business");
      return json({
        reports: checked(
          await db()
            .from("intelligence_reports")
            .select("*")
            .eq("business_id", actor.businessId)
            .eq("user_id", actor.userId)
            .eq("entity_id", entity)
            .order("created_at", { ascending: false })
            .limit(100),
        ),
      });
    }
    if (view === "report")
      return json({
        report: await salesReport(actor, entity, {
          ...defaultReport(),
          from: q.get("from") || defaultReport().from,
          to: q.get("to") || defaultReport().to,
          group: q.get("group") || "day",
          view: q.get("chart") === "true" ? "chart" : "list",
        }),
      });
    if (view === "records") {
      await scope(actor, entity, "purchase");
      const search = (q.get("search") || "").trim().toLowerCase().slice(0, 100),
        offset = Number(q.get("offset") || 0);
      if (!Number.isInteger(offset) || offset < 0 || offset > 100000)
        throw new AuthError("Invalid record offset", 400);
      const receipts = await allRows(() =>
        db()
          .from("purchase_invoice_receipts")
          .select("purchase_id,document,stage,received_at")
          .eq("business_id", actor.businessId)
          .eq("document->h->>company_entity_id", entity)
          .order("purchase_id"),
      );
      const records = receipts
        .map((r) => ({
          id: r.purchase_id,
          label: String(
            r.document.h.vchr || r.document.h.bill_no || r.purchase_id,
          ),
          party: String(r.document.h.supplier_name || "Supplier on purchase"),
          stage: r.stage,
          domain: "purchase",
        }))
        .filter(
          (r) =>
            !search || `${r.label} ${r.party}`.toLowerCase().includes(search),
        );
      return json({
        records: records.slice(offset, offset + 40),
        hasMore: offset + 40 < records.length,
      });
    }
    if (view === "home") {
      const records: Record<string, unknown>[] = [],
        attention: Record<string, unknown>[] = [],
        restricted: string[] = [];
      if (domainAllowed(actor, "purchase")) {
        try {
          await scope(actor, entity, "purchase");
          const receipts = checked(
            await db()
              .from("purchase_invoice_receipts")
              .select("purchase_id,document,stage,received_at")
              .eq("business_id", actor.businessId)
              .eq("document->h->>company_entity_id", entity)
              .order("received_at", { ascending: false })
              .limit(201),
          );
          if (receipts.length > 200)
            throw new AuthError(
              "Narrower record search is required: this branch has more than 200 received invoices.",
              400,
            );
          for (const r of receipts) {
            const d = r.document;
            const record = {
              id: r.purchase_id,
              label: String(d.h.vchr || d.h.bill_no || r.purchase_id),
              party: String(d.h.supplier_name || "Supplier on purchase"),
              date: d.h.date,
              stage: r.stage,
              domain: "purchase",
            };
            records.push(record);
            if (
              r.stage === "received" &&
              d.sourceTotal !== undefined &&
              Math.abs(Number(d.sourceTotal) - purchaseTotals(d).total) > 1
            )
              attention.push({
                ...record,
                title: "Purchase total needs review",
                detail:
                  "Received; accounts pending. The calculated total differs from the supplier total. Check charges against the original invoice.",
              });
          }
        } catch (e) {
          if (e instanceof AuthError && e.status === 403)
            restricted.push("Purchase");
          else throw e;
        }
      } else restricted.push("Purchase");
      if (domainAllowed(actor, "sales")) {
        try {
          await scope(actor, entity, "sales");
          const visits = checked(
            await db()
              .from("sales_visits")
              .select("id,document,created_at")
              .eq("business_id", actor.businessId)
              .eq("company_entity_id", entity)
              .eq("status", "confirmed")
              .eq("fulfilled", false)
              .order("created_at", { ascending: false })
              .limit(200),
          );
          for (const v of visits) {
            const visit = v.document;
            if (!visit?.document) continue;
            const sale = visit.document;
            if (
              sale.lines?.some(
                (l: {
                  service?: string;
                  handover?: string;
                  readyDate?: string;
                }) => l.service && l.handover !== "Take now" && l.readyDate,
              )
            )
              attention.push({
                id: v.id,
                label: String(sale.h.vchr || sale.h.bill_no || "Sale"),
                title: "Alteration arrangement to review",
                detail:
                  "A sale line has an alteration and a promised date. Check readiness and collection separately.",
                domain: "sales",
                href: `/sales/record-sale?visit=${v.id}`,
              });
          }
        } catch (e) {
          if (e instanceof AuthError && e.status === 403)
            restricted.push("Sales");
          else throw e;
        }
      } else restricted.push("Sales");
      const approvals =
        adminRole(actor.role) && !restricted.includes("Purchase")
          ? checked(
              await db()
                .from("intelligence_proposals")
                .select("id,purchase_id,created_at,status")
                .eq("business_id", actor.businessId)
                .eq("entity_id", entity)
                .eq("status", "awaiting")
                .limit(100),
            )
          : [];
      return json({
        records,
        attention,
        approvals,
        restricted,
        refreshedAt: new Date().toISOString(),
        hasRecords: records.length > 0 || attention.length > 0,
        canApprove: adminRole(actor.role),
      });
    }
    throw new AuthError("Unknown view", 400);
  } catch (e) {
    return fail(e);
  }
}

async function handlePOST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed", 403);
    const actor = await intelligenceActor();
    const body = await (await boundedBody(request, 100000)).json();
    const action = body.action;
    // Ask is off unless INTELLIGENCE_ASK_ENABLED=1. Refused here, before any model call or saved row.
    // Reports and the checks from recorded data are not Ask and carry on.
    const refused = askRefusal(action);
    if (refused) return json(refused.body, refused.status);
    if (action === "report")
      return json({
        report: await executeReport(actor, body.entity, body.definition),
      });
    if (action === "attach") {
      const chat = await thread(actor, uuid(body.id));
      if (chat.archived) throw new AuthError("Unarchive this chat first", 409);
      if(body.recordId && body.kind && body.kind !== "purchase") {
        const attachment = await intelligenceRecord(actor,chat.entity_id,body.kind,uuid(body.recordId));
        if (attachment.kind === "product" && body.profileId) {
          const { assertProductContext } = await import("@/lib/server/intelligence-product");
          await assertProductContext(actor, chat.entity_id, attachment.id, uuid(body.profileId));
        }
        checked(await db().from("intelligence_threads").update({record_id:null,domain:"business",context:{...chat.context,attachment:{...attachment,...(attachment.kind === "product" && body.profileId ? {profileId: body.profileId} : {})},recordLabel:null}}).eq("id",chat.id));
        return json(await chatDetails(actor,chat.id));
      }
      const record = body.recordId
        ? await purchase(actor, uuid(body.recordId), chat.entity_id)
        : null;
      checked(
        await db()
          .from("intelligence_threads")
          .update({
            record_id: record?.purchase_id || null,
            domain: record ? "purchase" : "business",
            context: {
              ...chat.context,
              attachment: null,
              recordLabel: record
                ? String(
                    record.document.h.vchr ||
                      record.document.h.bill_no ||
                      record.purchase_id,
                  )
                : null,
            },
          })
          .eq("id", chat.id),
      );
      return json(await chatDetails(actor, chat.id));
    }
    if (action === "create") {
      await scope(actor, body.entity, body.domain);
      if (body.recordId) {
        if (body.domain !== "purchase")
          throw new AuthError(
            "Only purchase record attachments are supported in this workspace.",
            400,
          );
        await purchase(actor, body.recordId, body.entity);
      }
      const id = uuid(body.id),
        title =
          String(body.title || "New chat")
            .trim()
            .slice(0, 160) || "New chat";
      const result = await db()
        .from("intelligence_threads")
        .insert({
          id,
          business_id: actor.businessId,
          user_id: actor.userId,
          entity_id: body.entity,
          domain: body.domain,
          title,
          record_id: body.recordId || null,
        });
      if (result.error?.code !== "23505") checked(result);
      return json(await chatDetails(actor, id));
    }
    if (action === "message")
      return json(
        await send(actor, {
          threadId: body.threadId,
          runId: body.runId,
          question: body.question,
          snapshotId: body.snapshotId,
          productId: body.productId,
          profileId: body.profileId,
          refine: body.refine,
        }),
      );
    if (action === "insight-state") {
      const entities = await allowedEntities(actor);
      if (!entities.includes(body.entity)) throw new AuthError("Choose an authorised branch.", 403);
      if (!["dismissed", "snoozed", "clear"].includes(body.state)) throw new AuthError("Unsupported insight state", 400);
      const { setInsightState } = await import("@/lib/server/intelligence-insights");
      return json(await setInsightState(actor, body.entity, body.id, body.state, Number(body.days || 7)));
    }
    if (action === "insight-engagement") {
      const { parseEngagementBody } = await import("@/lib/living-map/measurement");
      const parsed = parseEngagementBody(body);
      if (!parsed.ok) throw new AuthError(parsed.error, 400);
      const entities = await allowedEntities(actor);
      if (!entities.includes(parsed.entity)) throw new AuthError("Choose an authorised branch.", 403);
      const { noteInsightEngagement } = await import("@/lib/server/intelligence-insights");
      return json(await noteInsightEngagement(actor, parsed.entity, parsed.id, parsed.kind, parsed.surface), 202);
    }
    if (action === "prepare-due-date") {
      const { prepareDueDate } = await import("@/lib/server/intelligence-actions");
      return json({ proposal: await prepareDueDate(actor, body.threadId, body.jobId, body.due) });
    }
    if (action === "analyse-document") {
      const entities = await allowedEntities(actor);
      if (!entities.includes(body.entity)) throw new AuthError("Choose an authorised branch.", 403);
      const { analyseDocument } = await import("@/lib/server/intelligence-documents");
      return json({ record: await analyseDocument(actor, body.entity, body.id) });
    }
    if (
      action === "rename" ||
      action === "pin" ||
      action === "archive" ||
      action === "delete"
    ) {
      const chat = await thread(actor, body.id);
      if (action === "delete") {
        checked(
          await db().rpc("intelligence_delete_thread", {
            p_business: actor.businessId,
            p_actor: actor.userId,
            p_thread: chat.id,
          }),
        );
        return json({ deleted: true });
      }
      const patch =
        action === "rename"
          ? {
              title: String(body.title || "")
                .trim()
                .slice(0, 160),
              title_edited: true,
            }
          : action === "pin"
            ? { pinned: Boolean(body.value) }
            : { archived: Boolean(body.value) };
      if ("title" in patch && !patch.title)
        throw new AuthError("Enter a conversation name.", 400);
      checked(
        await db().from("intelligence_threads").update(patch).eq("id", chat.id),
      );
      return json(await chatDetails(actor, chat.id));
    }
    if (action === "prepare")
      return json({
        proposal: await prepare(actor, body.threadId, body.amount),
      });
    if (action === "proposal")
      return json(await command(actor, body.id, body.command, body.expected));
    if (action === "refresh") {
      const old = await proposal(actor, body.id);
      if (old.capability === "production.due_date") {
        const actions = await import("@/lib/server/intelligence-actions");
        if (old.status === "applied") throw new AuthError("This change is already applied. Open the job.", 409);
        if (old.status === "ready") await actions.discardDueDate(actor, old.id);
        return json({ proposal: await actions.prepareDueDate(actor, old.thread_id, old.record_id, body.due) });
      }
      if (old.requester !== actor.userId)
        throw new AuthError("Ask the requester to refresh this proposal.", 403);
      if (old.status === "applied")
        throw new AuthError(
          "This operation is already applied. Open the current record.",
          409,
        );
      if (["ready", "awaiting"].includes(old.status))
        await command(actor, old.id, "discard", null);
      return json({
        proposal: await prepare(actor, old.thread_id, body.amount,undefined,{kind:'user_amount'},old.purchase_id),
      });
    }
    if (
      action === "save-report" ||
      action === "update-report" ||
      action === "delete-report" ||
      action === "rename-report"
    ) {
      await scope(actor, body.entity, "business");
      const existing =
        action === "save-report"
          ? null
          : checked(
              await db()
                .from("intelligence_reports")
                .select("*")
                .eq("id", uuid(body.id))
                .eq("user_id", actor.userId)
                .eq("business_id", actor.businessId)
                .eq("entity_id", body.entity)
                .maybeSingle(),
            );
      if (action !== "save-report" && !existing)
        throw new AuthError("Saved report not found", 404);
      if (action === "delete-report") {
        checked(
          await db()
            .from("intelligence_reports")
            .delete()
            .eq("id", existing.id),
        );
        return json({ deleted: true });
      }
      const definition = reportDefinition(
          action === "rename-report" ? existing.definition : body.definition,
        ),
        id = uuid(body.id);
      await scope(
        actor,
        body.entity,
        REPORTS.find((r) => r.kind === definition.kind)!.domain,
      );
      const title = String(body.title || "")
        .trim()
        .slice(0, 160);
      if (!title) throw new AuthError("Enter a report name", 400);
      if (existing) {
        checked(
          await db()
            .from("intelligence_reports")
            .update({ title, definition, updated_at: new Date().toISOString() })
            .eq("id", id),
        );
        return json({ id });
      }
      checked(
        await db().from("intelligence_reports").insert({
          id,
          business_id: actor.businessId,
          user_id: actor.userId,
          entity_id: body.entity,
          title,
          definition,
        }),
      );
      return json({ id });
    }
    throw new AuthError(
      "Unsupported operation. No business changes were made.",
      400,
    );
  } catch (e) {
    return fail(e);
  }
}

export const GET = instrumentRoute("intelligence-read", (request: Request) => withIntelligenceReadCache(() => handleGET(request)));

export const POST = instrumentRoute("intelligence-write", handlePOST);

"use client";
import { use, useEffect, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Button, money } from "@/components/threadflo/ui";
import type { Job } from "@/lib/production/workspace";
function Document({ id }: { id: string }) {
  const params = useSearchParams(),
    entity = params.get("entity") || "",
    operation = params.get("operation"),
    receipt = params.get("receipt"),
    eventId = params.get("event"),
    [data, setData] = useState<any>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    fetch(
      `/api/production/workspace?entity=${encodeURIComponent(entity)}&${operation ? "operation" : "id"}=${encodeURIComponent(operation || id)}`,
      { cache: "no-store" },
    )
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw Error(body.error);
        if (alive) setData(body);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [entity, id, operation]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>Loading authorised document…</p>;
  const j: Job | undefined = data.jobs?.find((j: Job) => j.id === id),
    move = data.result?.action === "move" ? data.result : null;
  if (!j && !move)
    return (
      <p>
        This record is unavailable. No substitute document has been generated.
      </p>
    );
  const r = receipt ? data.receipts.find((r: any) => r.id === receipt) : null;
  const reconciliation = eventId
    ? data.events?.find(
        (e: any) => e.id === eventId && e.event_type === "reconcile",
      )
    : null;
  if (eventId && !reconciliation)
    return <p>Reconciliation record not found in this job.</p>;
  const title = move
      ? "STOCK MOVE"
      : reconciliation
        ? "MATERIAL RECONCILIATION"
        : r
          ? "JOB RECEIVE RECORD"
          : "JOB ISSUE SLIP",
    issues = data.issues || [];
  if (receipt && !r)
    return (
      <p>
        Receipt not found in this job. No substitute document has been
        generated.
      </p>
    );
  if (j && j.status === "draft")
    return <p>This is a draft; no goods have been issued.</p>;
  return (
    <section className="mx-auto max-w-4xl bg-white p-6 text-black print:p-0">
      <div className="print:hidden">
        <Button onClick={() => window.print()}>Print / save PDF</Button>
      </div>
      <header className="border-b-2 border-black py-4">
        <h1 className="text-2xl font-bold">{title}</h1>
        <p>{j?.reference || move?.operationId}</p>
        <p>{data.entities?.find((e: any) => e.id === entity)?.name}</p>
      </header>
      {move ? (
        <>
          <p>
            {move.recordedAt} · {move.event.actor}
          </p>
          <p>
            From {move.event.payload.from} to {move.event.payload.to}
          </p>
          <table className="w-full my-5">
            <thead>
              <tr>
                <th>Item</th>
                <th>Quantity</th>
                <th>Condition retained</th>
              </tr>
            </thead>
            <tbody>
              {move.event.payload.lines.map((l: any) => (
                <tr key={l.stockId}>
                  <td>{l.name || l.stockId}</td>
                  <td>
                    {l.quantity} {l.unit}
                  </td>
                  <td>{l.condition}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Carrier: {move.event.payload.carrier || "Not recorded"} · Packages:{" "}
            {move.event.payload.packages || "Not recorded"}
          </p>
          <p>
            {move.event.payload.reference} {move.event.payload.note}
          </p>
        </>
      ) : (
        <>
          <p className="my-4">
            {data.workers.find((w: any) => w.id === j!.worker)?.name} ·{" "}
            {j!.process}
          </p>
          {reconciliation ? (
            <section className="my-5">
              <p>
                {reconciliation.created_at} · Recorded by{" "}
                {reconciliation.actor_user_id}
              </p>
              <p>
                Cumulative totals at this event. These are not a second stock
                return.
              </p>
              <table className="w-full my-5">
                <thead>
                  <tr>
                    <th>Material</th>
                    <th>Used</th>
                    <th>Unused returned</th>
                    <th>Scrap</th>
                  </tr>
                </thead>
                <tbody>
                  {reconciliation.event_data.payload.lines.map((line: any) => {
                    const m = j!.inputs.find((m) => m.id === line.inputId);
                    return (
                      <tr key={line.inputId}>
                        <td>{m?.name || line.inputId}</td>
                        <td>
                          {line.used} {m?.unit}
                        </td>
                        <td>
                          {line.unused} {m?.unit}
                        </td>
                        <td>
                          {line.scrap} {m?.unit}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p>
                Return destination:{" "}
                {data.locations.find(
                  (l: any) =>
                    l.id === reconciliation.event_data.payload.location,
                )?.name || reconciliation.event_data.payload.location}
              </p>
            </section>
          ) : r ? (
            <>
              <p>
                Receipt {r.id} · {r.received_date}
              </p>
              <table className="w-full my-5">
                <thead>
                  <tr>
                    <th>Output</th>
                    <th>Returned</th>
                    <th>Accepted</th>
                    <th>Held</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {(r.workspace_lines || []).map((l: any) => (
                    <tr key={l.outputId}>
                      <td>
                        {j!.outputs.find((o) => o.id === l.outputId)?.name ||
                          l.outputId}
                      </td>
                      <td>
                        {l.quantity} {l.unit}
                      </td>
                      <td>
                        {l.quantity - l.held} {l.unit}
                      </td>
                      <td>
                        {l.held} {l.unit}
                      </td>
                      <td>{l.held ? l.reason : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>{r.notes}</p>
              <p>
                Physical receipt and quality allocation only. Not a payment.
              </p>
            </>
          ) : (
            issues.map((s: any) => (
              <section key={s.id} className="my-5">
                <h2>
                  {s.slip_number} · {s.issue_date}
                </h2>
                {j!.orderGroups?.map(group=><section key={group.id}><h3>{group.snapshot.name||group.snapshot.reference}</h3><h4>Materials handed over</h4>{(s.workspace_lines||[]).filter((m:any)=>m.orderGroupId===group.id).map((m:any)=><p key={m.id}>{m.code} · {m.name} · {m.quantity} {m.unit}</p>)}<h4>Expected back · plan</h4>{group.snapshot.items.map(i=><div key={i.id}><p>{i.description} · {i.quantity} {i.unit}</p><p>Instruction v{i.instructions.version}: {i.instructions.text}</p></div>)}</section>)}
                <table className="w-full my-4">
                  <thead>
                    <tr>
                      <th>Code / item</th>
                      <th>Sent</th>
                      <th>Stock identity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(s.workspace_lines || []).map((m: any) => (
                      <tr key={m.id}>
                        <td>
                          {m.code} · {m.name}
                        </td>
                        <td>
                          {m.quantity} {m.unit}
                        </td>
                        <td>{m.stockId}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>Instructions at issue: {s.instructions || "Not recorded"}</p>
                <p>Due at issue: {s.expected_return_date || "No date set"}</p>
              </section>
            ))
          )}
          <p>
            Current agreement:{" "}
            {j!.rate.status === "to_agree"
              ? "To agree"
              : `${money(j!.rate.rate!)} · ${j!.rate.basis} · due ${j!.rate.due}`}
          </p>
        </>
      )}
      <style>{`@media print{nav,[role="navigation"]{display:none!important}table{border-collapse:collapse}th,td{padding:8px;border:1px solid #aaa;text-align:left;overflow-wrap:anywhere}tr{break-inside:avoid}section{overflow:visible!important}}`}</style>
    </section>
  );
}
export default function ProductionDocument({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Document id={id} />
    </Suspense>
  );
}

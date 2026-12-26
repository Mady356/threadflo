"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { useState } from "react";
import type {
  SalesOrder,
  SalesOrderLine,
  OrderProductionImpact,
} from "@/lib/threadflo/sales-order";
import { Button, DirectoryRecord, RecordIdentity, TaskHeader } from "../ui";
import "./order-revision.css";

/** Changing the instructions on an open order. "Save change" saves directly; the second page
 * appears only when the work is already with a karigar, who must agree to the change. */
export function SalesOrderRevisionFlow({
  source,
  order,
  stage,
  impacts,
  busy,
  pending,
  error,
  update,
  media,
  review,
  confirm,
  back,
  discard,
  recover,
}: {
  source: SalesOrder;
  order: SalesOrder;
  stage: "edit" | "review";
  impacts: OrderProductionImpact[];
  busy: boolean;
  pending: boolean;
  error: string;
  update: (id: string, instructions: string) => void;
  media: (line: SalesOrderLine) => void;
  review: () => void;
  confirm: () => void;
  back: () => void;
  discard: () => void;
  recover: () => void;
}) {
  const eligible = order.lines.filter(
    (l) => l.kind === "custom" && l.quantity > l.invoiced + l.cancelled,
  );
  const [selected, setSelected] = useState(
    eligible.length === 1 ? eligible[0].id : "",
  );
  const line = eligible.find((l) => l.id === selected),
    original = source.lines.find((l) => l.id === selected);
  const issues = [
    ...new Map(
      impacts
        .flatMap((i) => i.issues || [])
        .map((j) => [j.id + ":" + j.version, j]),
    ).values(),
  ];
  const linked = [
    ...new Set(impacts.map((i) => i.productionReference).filter(Boolean)),
  ].join(", ");
  const changedLines = order.lines.filter((l) => {
    const old = source.lines.find((o) => o.id === l.id);
    return old && JSON.stringify(old) !== JSON.stringify(l);
  });
  const issuedReview = stage === "review";
  const locked = busy || pending;
  return (
    <section
      className="so-screen sales-v2-order-editor sales-v2-source-match sales-v2-order-revision"
      data-figma-node={
        issuedReview ? "2957:28805" : "2464:14490"
      }
    >
      <TaskHeader
        title={issuedReview ? "Change order" : "Change instructions"}
        context={
          issuedReview
            ? [order.reference, linked].filter(Boolean).join(" · ")
            : undefined
        }
        backIcon={issuedReview ? "people" : "invoice"}
        disabled={locked}
        onBack={back}
      />
      <div className="sales-v2-source-scroll">
        {error ? <div role="alert">{error}</div> : null}
        {pending ? (
          <div role="status">
            We could not confirm this was saved. Check before doing it again.
            <Button disabled={busy} onClick={recover}>
              Check again
            </Button>
          </div>
        ) : null}
        {!issuedReview && (
        <div className="sales-v2-source-context">
          <strong>
            {shortRefs(order.reference)}
            {line ? ` · ${line.name}` : ""}
          </strong>
          <small>{order.customer.name}</small>
        </div>
        )}
        {issuedReview ? (
          <div className="sales-issued-revision">
            <p className="sales-issued-revision-status">Work is with the karigar</p>
            {issues.map((issue) => (
              <DirectoryRecord
                key={issue.id + ":" + issue.version}
                name={issue.reference}
                detail={
                  issue.status === "active"
                    ? issue.version > 1
                      ? "Karigar has the earlier instructions"
                      : "Karigar has the first instructions"
                    : "Finished with the earlier instructions"
                }
                newTab
                disabled={locked}
                href={
                  locked ? undefined : "/production?" + new URLSearchParams({ entity: order.entity, job: issue.id })
                }
              />
            ))}
            {impacts
              .filter((impact) => !impact.issues?.length)
              .map((impact) => (
                <div
                  key={impact.allocationId}
                  className="sales-issued-revision-row"
                >
                  <RecordIdentity
                    name={impact.productionReference || "Production Order"}
                    detail="Planned · not yet with a karigar"
                  />
                </div>
              ))}
            <h2>Change asked for</h2>
            {changedLines.map((line) => {
              const affected = impacts.some(
                (impact) => impact.lineId === line.id,
              );
              return (
                <div className="sales-issued-revision-row" key={line.id}>
                  <RecordIdentity
                    name={[
                      "New instructions",
                      changedLines.length > 1 && line.name,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    detail={[
                      line.instructions || "New photos or measurements",
                      affected ? "karigar has not agreed yet" : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                </div>
              );
            })}
            <p className="sales-issued-revision-note">
              The karigar must agree before the work changes.
            </p>
          </div>
        ) : (
          <>
            {eligible.length > 1 ? (
              <div
                className="sales-v2-revision-lines"
                role="group"
                aria-label="Choose order line to edit"
              >
                {eligible.map((l) => (
                  <Button
                    key={l.id}
                    variant="secondary"
                    disabled={locked}
                    aria-pressed={selected === l.id}
                    onClick={() => setSelected(l.id)}
                  >
                    {l.name}
                  </Button>
                ))}
              </div>
            ) : null}
            {line && original ? (
              <>
                <div className="sales-v2-source-detail">
                  <strong>Instructions now</strong>
                  <small>
                    {[original.colour, original.instructions, original.code]
                      .filter(Boolean)
                      .join(" · ") || "None recorded"}
                  </small>
                </div>
                <label className="sales-v2-revision-field">
                  <small>New instructions</small>
                  <textarea
                    aria-label="New instructions"
                    disabled={locked}
                    value={line.instructions}
                    maxLength={10000}
                    rows={1}
                    onChange={(e) => update(line.id, e.target.value)}
                  />
                </label>
                <div className="sales-v2-revision-field">
                  <small>Photos and measurements</small>
                  <Button
                    variant="navigation"
                    disabled={locked}
                    onClick={() => media(line)}
                  >
                    Add new photo or measurements ›
                  </Button>
                </div>
              </>
            ) : (
              <p role="status">
                {eligible.length
                  ? "Choose the item to change."
                  : "This order has no custom item left to change."}
              </p>
            )}
            <aside>
              <strong>The earlier instructions are kept</strong>
              <p>
                If the work is already with a karigar, the karigar must agree
                before the work changes.
              </p>
            </aside>
          </>
        )}
      </div>
      <footer className="sales-v2-source-footer">
        <Button
          variant="primary"
          disabled={
            locked ||
            (stage === "edit" &&
              (!line ||
                JSON.stringify(source.lines) === JSON.stringify(order.lines)))
          }
          onClick={stage === "edit" ? review : confirm}
        >
          {busy ? (stage === "edit" ? "Checking…" : "Saving…") : "Save change"}
        </Button>
        <Button
          variant="secondary"
          disabled={locked}
          onClick={stage === "edit" ? discard : back}
        >
          {stage === "edit" ? "Discard changes" : "Back to edit"}
        </Button>
      </footer>
    </section>
  );
}

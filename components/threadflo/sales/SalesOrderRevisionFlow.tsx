"use client";
import { useState } from "react";
import type {
  SalesOrder,
  SalesOrderLine,
  OrderProductionImpact,
} from "@/lib/threadflo/sales-order";
import {
  ActionLink,
  Button,
  DirectoryRecord,
  RecordIdentity,
  TaskHeader,
} from "../ui";
import "./order-revision.css";

/** O17–O19 are real revision states, not another editable order or a modal.
 * Only the original save operation can leave an uncertain-money/write state. */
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
  stage: "edit" | "review" | "saved";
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
  const nextVersion = Math.max(
    1,
    ...order.lines
      .filter((l) => {
        const old = source.lines.find((o) => o.id === l.id);
        return old && JSON.stringify(old) !== JSON.stringify(l);
      })
      .map((l) =>
        stage === "saved"
          ? Number(l.instructionVersion || 1)
          : Number(
              source.lines.find((o) => o.id === l.id)?.instructionVersion || 1,
            ) + 1,
      ),
  );
  const issuedReview =
    stage === "review" && issues.some((issue) => issue.status === "active");
  const locked = busy || pending;
  return (
    <section
      className="so-screen sales-v2-order-editor sales-v2-source-match sales-v2-order-revision"
      data-figma-node={
        issuedReview
          ? "2957:28805"
          : stage === "edit"
            ? "2464:14490"
            : stage === "review"
              ? "2464:14523"
              : "2464:14557"
      }
    >
      <TaskHeader
        title={
          stage === "edit"
            ? "Edit instructions"
            : stage === "review"
              ? "Review changes"
              : "Revision saved"
        }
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
            Save status is uncertain. Check the original request before editing.
            <Button disabled={busy} onClick={recover}>
              Check original order save
            </Button>
          </div>
        ) : null}
        {!issuedReview && (
        <div className="sales-v2-source-context">
          <strong>
            {order.reference}
            {stage === "review" && linked
              ? ` · ${linked}`
              : line
                ? ` · ${line.name}`
                : ""}
          </strong>
          <small>
            {stage === "saved"
              ? `Version ${nextVersion} recorded`
              : stage === "review"
                ? "Action required"
                : `Revision ${source.revision + 1}`}
          </small>
        </div>
        )}
        {issuedReview ? (
          <div className="sales-issued-revision">
            <p className="sales-issued-revision-status">Work already issued</p>
            {issues.map((issue) => (
              <DirectoryRecord
                key={issue.id + ":" + issue.version}
                name={issue.reference}
                detail={
                  (issue.status === "active"
                    ? "Karigar has instructions v"
                    : "Completed with instructions v") + issue.version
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
                    name={
                      impact.productionReference || "Linked Production plan"
                    }
                    detail={
                      "Original instructions v" +
                      (impact.original.instructionVersion || 1)
                    }
                  />
                </div>
              ))}
            <h2>Requested revision</h2>
            {changedLines.map((line) => {
              const version =
                (source.lines.find((old) => old.id === line.id)
                  ?.instructionVersion || 1) + 1;
              const affected = impacts.some(
                (impact) => impact.lineId === line.id,
              );
              return (
                <div className="sales-issued-revision-row" key={line.id}>
                  <RecordIdentity
                    name={[
                      "Version " + version,
                      changedLines.length > 1 && line.name,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    detail={[
                      line.instructions || "Updated reference files",
                      affected ? "awaiting acknowledgement" : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                </div>
              );
            })}
            <p className="sales-issued-revision-note">
              Existing issue, stock and costs remain recorded. Flag the update
              for Production review.
            </p>
          </div>
        ) : stage === "edit" ? (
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
                  <strong>Current request</strong>
                  <small>
                    {[original.colour, original.instructions, original.code]
                      .filter(Boolean)
                      .join(" · ") || "No instruction text recorded"}
                  </small>
                  <span>Saved version {original.instructionVersion || 1}</span>
                </div>
                <label className="sales-v2-revision-field">
                  <small>New instruction</small>
                  <textarea
                    aria-label="New instruction"
                    disabled={locked}
                    value={line.instructions}
                    maxLength={10000}
                    rows={1}
                    onChange={(e) => update(line.id, e.target.value)}
                  />
                </label>
                <div className="sales-v2-revision-field">
                  <small>Reference media</small>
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
                  ? "Choose the requested item to change."
                  : "No open custom instructions can be changed on this order."}
              </p>
            )}
            <aside>
              <strong>Earlier version is preserved</strong>
              <p>
                The change is linked to this SO line; it never overwrites
                instructions already issued to a karigar.
              </p>
            </aside>
          </>
        ) : (
          <>
            <div className="sales-v2-revision-hero">
              <h2>
                {stage === "saved"
                  ? "New instructions saved"
                  : impacts.length === 1
                    ? "One work item affected"
                    : impacts.length
                      ? `${impacts.length} work items affected`
                      : "No linked work affected"}
              </h2>
              <small>
                {stage === "saved"
                  ? `${changedLines.length === 1 ? changedLines[0].instructions || "Updated request" : `${changedLines.length} updated requests`} · previous version preserved`
                  : `Version ${nextVersion} requested${impacts.length ? " · Production linked" : " · Customer demand only"}`}
              </small>
            </div>
            {stage === "review" ? (
              <>
                {impacts.map((impact) => (
                  <div
                    key={impact.allocationId}
                    className="sales-v2-source-detail"
                  >
                    <strong>
                      {impact.issues?.length
                        ? "Existing Job Issue"
                        : "Existing Production plan"}
                    </strong>
                    <small>
                      {impact.issues?.length
                        ? impact.issues
                            .map(
                              (j) =>
                                `${j.reference} · ${j.status === "active" ? "sent to karigar" : "completed"}`,
                            )
                            .join(", ")
                        : impact.productionReference ||
                          "Linked Production plan"}
                    </small>
                    <span>
                      Instructions v{impact.original.instructionVersion || 1}
                    </span>
                  </div>
                ))}
                {order.lines
                  .filter(
                    (l) =>
                      JSON.stringify(
                        source.lines.find((o) => o.id === l.id),
                      ) !== JSON.stringify(l),
                  )
                  .map((l) => (
                    <div className="sales-v2-source-detail" key={l.id}>
                      <strong>
                        New instructions
                        {eligible.length > 1 ? ` · ${l.name}` : ""}
                      </strong>
                      <small>
                        {l.instructions || "No instruction text recorded"} ·
                        version{" "}
                        {(source.lines.find((o) => o.id === l.id)
                          ?.instructionVersion || 1) + 1}
                      </small>
                      <span>
                        {impacts.some((i) => i.lineId === l.id)
                          ? "Not yet acknowledged"
                          : "No issued work is changed"}
                      </span>
                    </div>
                  ))}
                <aside>
                  <strong>
                    {issues.some((j) => j.status === "active")
                      ? "Work is already in progress"
                      : issues.length
                        ? "Work has already been issued"
                        : impacts.length
                          ? "Work is already planned"
                          : "Earlier version is preserved"}
                  </strong>
                  <p>
                    {impacts.length
                      ? "Flag the update for Production review. The existing issue and costs remain recorded."
                      : "Save a new customer-request revision. No stock, invoice or Production work is created."}
                  </p>
                </aside>
              </>
            ) : (
              <>
                {impacts.length ? (
                  <div className="sales-v2-source-detail">
                    <strong>Production review required</strong>
                    <small>
                      {linked
                        ? `${linked} · linked work`
                        : "Linked Production work"}
                    </small>
                    <span>Update pending</span>
                  </div>
                ) : null}
                {issues.map((j) => (
                  <div className="sales-v2-source-detail" key={j.id + ":" + j.version}>
                    <strong>Job already issued</strong>
                    <small>
                      {j.reference} · original instructions v{j.version}
                    </small>
                    <span>Snapshot unchanged</span>
                  </div>
                ))}
                <aside>
                  <strong>No silent karigar update</strong>
                  <p>
                    Production must explicitly review and acknowledge changes to
                    work already issued.
                  </p>
                </aside>
              </>
            )}
          </>
        )}
      </div>
      <footer className="sales-v2-source-footer">
        {stage === "saved" ? (
          <ActionLink
            variant="primary"
            href={`/production?section=orders&sourceOrderFilter=${order.id}&entity=${order.entity}&returnTo=${encodeURIComponent(`/sales/orders?id=${order.id}`)}`}
          >
            View linked work
          </ActionLink>
        ) : (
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
            {busy
              ? "Checking…"
              : stage === "edit"
                ? "Review work impact"
                : impacts.length
                  ? "Save revision & flag work"
                  : "Save revision"}
          </Button>
        )}
        <Button
          variant="secondary"
          disabled={locked}
          onClick={stage === "edit" ? discard : back}
        >
          {stage === "edit"
            ? "Discard changes"
            : stage === "review"
              ? "Back to edit"
              : "Back to order"}
        </Button>
      </footer>
    </section>
  );
}

"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import type { MoreJobRecord } from "@/lib/server/more-job-record";
import { safeMoreReturn } from "@/lib/threadflo/more-stock";
import { productionReceiptShareAdapter } from "@/lib/share/adapters/production";
import { ShareButton } from "@/components/share/ShareSheet";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { MoreSurface } from "../MoreSurface";
import { Button, DirectoryRecord } from "../ui";
import { JobIssueSlip } from "./JobIssueSlip";

const dateLabel = (value: string) => {
  const date = new Date(value.slice(0, 10) + "T12:00:00");
  return Number.isFinite(date.valueOf())
    ? date.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "Date unavailable";
};
const lineLabels: Record<string, string> = {
  consumed: "used",
  returned: "returned",
  unused: "returned",
  scrap: "scrap",
  loss: "lost",
  short: "short",
};

export function HistoricalJobRecord({
  entity,
  id,
  kind,
}: {
  entity: string;
  id: string;
  kind: "issue" | "receipt";
}) {
  const params = useSearchParams(),
    router = useRouter();
  const register = safeMoreReturn(
    params.get("return"),
    "/more/production?tab=issues",
  );
  const back = safeMoreReturn(params.get("from"), register);
  const [record, setRecord] = useState<MoreJobRecord | null>(null),
    [error, setError] = useState(""),
    [attempt, retry] = useState(0),
    [offset, setOffset] = useState(0);
  const current =
    "/more/production/source/" +
    kind +
    "/" +
    id +
    "?" +
    new URLSearchParams({ return: register });
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setError("");
    setRecord(null);
    void fetch(
      "/api/workspace/production-records?" +
        new URLSearchParams({ entity, kind, id, offset: String(offset) }),
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok)
          throw Error(data.error || "Source record unavailable.");
        if (controller.signal.aborted) return;
        if (data.legacy)
          router.replace(
            "/r/" + id + "?" + new URLSearchParams({ return: back }),
          );
        else setRecord(data);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, [id, kind, entity, back, router, attempt, offset]);

  const title = kind === "receipt" ? "Job receipt" : "Job details";
  if (!record)
    return (
      <MoreSurface title={title} back={back}>
        {error ? (
          <p role="alert">
            {error}{" "}
            <Button onClick={() => retry((n) => n + 1)}>Retry source</Button>
          </p>
        ) : (
          <p role="status">Loading original record…</p>
        )}
      </MoreSurface>
    );
  const { job } = record;
  const place = (id: string) =>
    record.locations.find((row) => row.id === id)?.name ||
    "Location not recorded";
  const issueHref =
    record.issue &&
    "/more/production/source/issue/" +
      record.issue.id +
      "?" +
      new URLSearchParams({ return: register, from: current });
  const groupId = params.get("plan"),
    group = record.groups.find((g) => g.id === groupId);
  const done = <Button onClick={() => router.push(back)}>Done</Button>;

  if (params.get("view") === "slip" && record.originalSlipAvailable)
    return (
      <JobIssueSlip
        historical
        job={job}
        worker={record.worker}
        source={place(job.source)}
        entity={record.store}
        onClose={() => router.push(current)}
      />
    );
  if (group) {
    const plan = group.snapshot;
    const sources = new Map(plan.sourceAllocations?.map(row => [row.orderId, row.reference]));
    if (plan.sourceOrderId && plan.sourceReference) sources.set(plan.sourceOrderId, plan.sourceReference);
    return (
      <MoreSurface
        node="2967:39915"
        title="Production Order"
        context={[plan.reference, ...sources.values(), ...(sources.size || !plan.sourceReference ? [] : [plan.sourceReference])]
          .filter(Boolean)
          .join(" · ")}
        back={current}
        footer={<Button variant="primary" onClick={() => router.push(current)}>Done</Button>}
      >
        <p className="more-history-status">Order as it was planned</p>
        {sources.size ? Array.from(sources, ([orderId, reference]) => (
          <DirectoryRecord key={orderId} name={sources.size === 1 ? plan.name || reference : reference}
            detail={[plan.workType, sources.size > 1 ? reference : ""].filter(Boolean).join(" · ")}
            href={`/sales/orders?id=${orderId}&entity=${entity}`}/>
        )) : <><h2>{plan.name || plan.workType}</h2>{plan.name && <small>{plan.workType}</small>}</>}
        <h3>Planned items</h3>
        {plan.items.map((item) => (
          <section key={item.id} className="more-history-line">
            <strong>{item.description}</strong>
            <small>
              {item.quantity} {item.unit}{typeof item.instructions.sourceSnapshot?.code === "string" ? " · " + item.instructions.sourceSnapshot.code : ""}
            </small>
            {item.instructions.text && <p>{item.instructions.text}</p>}
          </section>
        ))}
        <h3>Work given out</h3>
        {issueHref && (
          <DirectoryRecord
            name={record.issue!.reference + " · " + record.worker}
            detail={job.inputs
              .filter((row) => row.orderGroupId === group.id)
              .map((row) => row.name + " · " + row.quantity + " " + row.unit)
              .join(" · ")}
            href={kind === "issue" ? current : issueHref}
          />
        )}
      </MoreSurface>
    );
  }
  if (kind === "issue")
    return (
      <MoreSurface
        title={title}
        context={record.reference + " · " + record.worker}
        node="2967:39848"
        back={back}
        footer={
          <>
            {record.originalSlipAvailable ? (
              <Button
                variant="primary"
                onClick={() => router.push(current + "&view=slip")}
              >
                View issue slip
              </Button>
            ) : (
              <Link href={"/r/" + id}>Open original voucher</Link>
            )}
            {done}
          </>
        }
      >
        <p className="more-history-status">
          {job.status === "completed" ? "Completed" : "Issued"} ·{" "}
          {dateLabel(job.completedAt || record.date)}
        </p>
        <div className="more-history-fact">
          <span>From</span>
          <span>{place(job.source)}</span>
        </div>
        <h3>Materials</h3>
        {record.issueLines.map((line, index) => {
          const latest = job.inputs.find((input) => input.id === line.id);
          const detail = latest
            ? [
                line.quantity + " given",
                ...(latest.used ? [latest.used + " used"] : []),
                ...(latest.unused ? [latest.unused + " came back"] : []),
                ...(latest.loss ? [latest.loss + " lost"] : []),
                ...(latest.scrap ? [latest.scrap + " scrap"] : []),
                ...(latest.short ? [latest.short + " short"] : []),
              ].join(" · ")
            : "Details not available";
          return (
            <section key={line.id || index} className="more-history-line">
              <div className="more-history-fact">
                <strong>{line.name}</strong>
                <span>
                  {line.quantity} {line.unit}
                </span>
              </div>
              <small>{detail}</small>
            </section>
          );
        })}
        <h3>Documents</h3>
        {record.receipts.map((row) => (
          <DirectoryRecord
            key={row.id}
            name={row.reference}
            detail={"Job receipt · " + dateLabel(row.date)}
            href={
              "/more/production/source/receipt/" +
              row.id +
              "?" +
              new URLSearchParams({ return: register, from: current })
            }
          />
        ))}
        {(offset > 0 || record.next !== null) && (
          <div className="more-actions">
            {offset > 0 && (
              <Button onClick={() => setOffset(Math.max(0, offset - 30))}>
                Previous receipts
              </Button>
            )}
            {record.next !== null && (
              <Button onClick={() => setOffset(record.next!)}>
                Next receipts
              </Button>
            )}
          </div>
        )}
        {record.groups.map((group) => (
          <DirectoryRecord
            key={group.id}
            name={group.snapshot.reference}
            detail={["Production Order", group.snapshot.name || group.snapshot.workType].filter(Boolean).join(" · ")}
            href={current + "&plan=" + group.id}
          />
        ))}
      </MoreSurface>
    );

  const destinations = Array.from(
    new Set(
      record.receiptLines.flatMap((line) =>
        line.location
          ? [place(line.location)]
          : line.allocations?.map((a) => place(a.location)) || [],
      ),
    ),
  );
  return (
    <MoreSurface
      node="2967:39803"
      title={title}
      context={record.reference + " · " + record.worker}
      back={back}
      footer={
        <>
          <ShareButton
            variant="primary"
            label="Share receipt"
            adapter={() =>
              productionReceiptShareAdapter([
                { job, receipt: { id, reference: record.reference } },
              ])
            }
          />
          {done}
        </>
      }
    >
      <article className="more-history-receipt">
        <strong>{record.store}</strong>
        <h2>Job receipt · {shortRefs(record.reference)}</h2>
        {issueHref && (
          <Link className="more-history-fact" href={issueHref}>
            <span>Job</span>
            <span>{shortRefs(record.issue!.reference)}</span>
          </Link>
        )}
        {record.groups.map((group) => (
          <Link
            key={group.id}
            className="more-history-fact"
            href={current + "&plan=" + group.id}
          >
            <span>Production order</span>
            <span>{shortRefs(group.snapshot.reference)}</span>
          </Link>
        ))}
        <div className="more-history-fact">
          <span>Date</span>
          <span>{dateLabel(record.date)}</span>
        </div>
        {destinations.length > 0 && (
          <div className="more-history-fact">
            <span>Location</span>
            <span>{destinations.join(" / ")}</span>
          </div>
        )}
        {record.receiptLines.map((line, index) => (
          <div className="more-history-fact" key={index}>
            <span>
              {[
                line.name,
                lineLabels[line.kind] ||
                  (line.kind === "transformed" ? "" : line.kind),
              ]
                .filter(Boolean)
                .join(" ")}
            </span>
            <span>
              {line.quantity} {line.unit}
            </span>
          </div>
        ))}
        <a
          className="tf-inline-add-action"
          href={
            "/api/share/production/jobs/" +
            job.id +
            "/receipt?" +
            new URLSearchParams({ entity, receipt: id })
          }
          target="_blank"
          rel="noreferrer"
        >
          Open or print PDF ›
        </a>
      </article>
    </MoreSurface>
  );
}

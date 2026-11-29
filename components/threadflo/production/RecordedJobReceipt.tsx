"use client";

import {
  LinkedReceiptRows,
  linkedReceiptOutputs,
  ReceiptDetails,
} from "./LinkedReceiptRows";
import { useState } from "react";
import type { AmendmentPiece } from "@/lib/production/amendments";
import "./production-issue.css";
import { ShareSheet } from "@/components/share/ShareSheet";
import { productionReceiptShareAdapter } from "@/lib/share/adapters/production";
import {
  grouped,
  materialRemaining,
  type Command,
  type Job,
} from "@/lib/production/workspace";
import { Button, DirectoryRecord, RecordIdentity } from "../ui";
import { ProductionTask } from "./ProductionTask";
import type { ProductionData } from "./useProduction";

type Receipt = {
  job: Job;
  receipt: { id: string; reference: string; date: string };
};
type Allocation = { location: string; quantity: number };
type Material = {
  inputId: string;
  used: number;
  unused: number;
  allocations: Allocation[];
};
type Output = {
  id: string;
  name: string;
  unit: string;
  quantity: number;
  stage: string;
  allocations: Allocation[];
};

function ReceiptLink({
  title,
  detail,
  href,
}: {
  title: string;
  detail: string;
  href: string;
}) {
  return (
    <a
      className="tf-directory-row"
      href={href}
      target="_blank"
      rel="noreferrer"
    >
      <RecordIdentity name={title} detail={detail} />
      <img
        src="/approved/icons/people-chevron.svg"
        alt=""
        width="16"
        height="16"
      />
    </a>
  );
}

/** The server acknowledgement and matching retained request identify this receipt and its stock effects. */
export function RecordedJobReceipt({
  records,
  commands,
  declinedPieces,
  data,
  onDone,
}: {
  records: Receipt[];
  commands: Command[];
  declinedPieces?: AmendmentPiece[];
  data: ProductionData;
  onDone: () => void;
}) {
  const [sharing, setSharing] = useState(false);
  const first = records[0],
    multiple = records.length > 1;
  const readWorker = (job: Job) =>
    data.workers.find((worker) => worker.id === job.worker)?.name || "Worker";
  const place = (location: string) =>
    data.locations.find((row) => row.id === location)?.name ||
    "Location unavailable";
  const groups = records.map(({ job, receipt }) => {
    const payload = commands.find((command) => command.id === job.id)?.payload;
    const outputs: Output[] = payload?.outputs || [];
    const materials: Material[] = payload?.materials || [];
    const quantities = materials.flatMap((row) => {
      const input = job.inputs.find((item) => item.id === row.inputId);
      if (!input) return [];
      const returnedPiece = row.unused === 1 && input.quantity === 1
        ? declinedPieces?.find(piece => piece.stockId === input.stockId && piece.itemId === input.orderItemId)
        : undefined;
      return [{ ...row, input, returnedPiece }];
    });
    const remaining = job.inputs
      .map((input) => ({
        quantity: materialRemaining(input),
        unit: input.unit,
      }))
      .filter((row) => row.quantity > 0);
    const barcodes: string[] =
      payload?.identityReview?.outputs?.flatMap(
        (out: { pieces: { barcode: string }[] }) =>
          out.pieces.map((piece) => piece.barcode),
      ) || [];
    const destinations = new Set(
      outputs.flatMap((out) =>
        out.allocations
          .filter((row) => row.quantity > 0)
          .map((row) => row.location),
      ),
    );
    return {
      job,
      receipt,
      outputs,
      quantities,
      allInputsKnown: quantities.length === materials.length,
      remaining,
      barcodes,
      split: destinations.size > 1,
    };
  });
  const primary = groups[0],
    materialOnly = !primary.outputs.length,
    partial = primary.job.status !== "completed";
  const linked =
    !multiple && !partial && !primary.remaining.length
      ? linkedReceiptOutputs(
          first.job,
          commands.find((command) => command.id === first.job.id),
        )
      : [];
  const identifiedReturn = !multiple && materialOnly && partial &&
    primary.quantities.some(row => row.returnedPiece) &&
    primary.quantities.every(row => !row.unused || Boolean(row.returnedPiece));
  const finished = grouped(primary.outputs);
  // Aggregate only the retained command for this receipt. Mixed-unit or work-in-progress
  // receipts keep their individual material records and original units.
  const materialUnits = new Set(
    primary.quantities.map(({ input }) => input.unit),
  );
  const materialUnit = primary.quantities[0]?.input.unit;
  const summarize =
    !multiple &&
    !linked.length &&
    !materialOnly &&
    materialUnits.size === 1 &&
    primary.outputs.every((output) => output.stage === "finished") &&
    primary.allInputsKnown;
  const used = primary.quantities.reduce((sum, row) => sum + row.used, 0);
  const returned = primary.quantities.reduce((sum, row) => sum + row.unused, 0);
  const status = multiple
    ? `${records.length} linked issue receipts recorded`
    : materialOnly
      ? partial
        ? "Partial material return · job active"
        : "Source materials returned · no finished output"
      : partial
        ? "Partial receipt · job remains active"
        : summarize && primary.outputs.every((output) => output.unit === "pcs")
          ? `Complete · ${finished.replace(/ pcs$/, " finished pieces")}`
          : `Complete · ${finished} received`;
  const node = multiple
    ? "2940:24340"
    : materialOnly
      ? partial
        ? "2941:25808"
        : "2940:24289"
      : primary.split
        ? "2941:26816"
        : partial
          ? "2940:24225"
          : "2940:24161";
  const context =
    first.receipt.reference +
    " · " +
    (multiple
      ? `${records.length} Job Issues`
      : materialOnly && partial
        ? first.job.reference
        : readWorker(first.job));
  const label = multiple ? "Share receipt files" : "Share receipt";
  return (
    <ProductionTask
      title="Job receipt"
      context={
        linked.length
          ? [
              first.job.reference,
              ...new Set(linked.map((row) => row.plan.reference)),
            ].join(" · ")
          : context
      }
      onBack={onDone}
      node={linked.length ? "2957:29871" : node}
      className={
        "production-issue-slip production-job-receipt" +
        (summarize ? " production-finished-receipt" : "")
      }
      footer={
        <>
          <Button variant="primary" onClick={() => setSharing(true)}>
            {label}
          </Button>
          <Button onClick={onDone}>Done</Button>
        </>
      }
    >
      <p className="production-receipt-status">
        {linked.length
          ? "Complete · " + finished.replace(/ pcs$/, " finished pieces")
          : status}
      </p>
      {linked.length > 0 && (
        <LinkedReceiptRows
          rows={linked}
          entity={first.job.entity}
          place={place}
          recorded
        />
      )}
      <ReceiptDetails
        collapsed={Boolean(linked.length)}
        summary="Receipt details and original records"
      >
        {groups.map(
          ({
            job,
            receipt,
            outputs,
            quantities,
            remaining,
            barcodes,
            split,
          }) => {
            const document = !multiple && !split && !(materialOnly && partial);
            const entity =
              data.entities.find((row) => row.id === job.entity)?.name ||
              "Business";
            const date = new Date(
              receipt.date + "T12:00:00",
            ).toLocaleDateString("en-IN", {
              day: "numeric",
              month: "short",
              year: "numeric",
            });
            return (
              <section
                key={receipt.id}
                className={
                  document
                    ? "production-slip-document"
                    : "production-receipt-lines"
                }
              >
                <h2>
                  {multiple
                    ? `${job.reference} · ${readWorker(job)}`
                    : document
                      ? `${entity.toUpperCase()} · JOB RECEIPT`
                      : split
                        ? "Finished items by location"
                        : "Returned source pieces"}
                </h2>
                {document && (
                  <>
                    <dl>
                      <div>
                        <dt>Original issue</dt>
                        <dd>
                          {summarize ? (
                            <a
                              href={`/production?job=${job.id}&entity=${job.entity}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {job.reference}
                            </a>
                          ) : (
                            job.reference
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Date</dt>
                        <dd>{date}</dd>
                      </div>
                      {!materialOnly && (
                        <div>
                          <dt>Karigar</dt>
                          <dd>{readWorker(job)}</dd>
                        </div>
                      )}
                    </dl>
                    <h3>Items</h3>
                  </>
                )}
                <dl>
                  {outputs.flatMap((out) =>
                    out.allocations
                      .filter((row) => row.quantity > 0)
                      .map((row, index) => (
                        <div key={out.id + ":" + index}>
                          <dt>
                            {out.name}
                            {out.stage === "wip" ? " · WIP" : ""}
                            {split ? ` · ${place(row.location)}` : ""}
                          </dt>
                          <dd>
                            {row.quantity} {out.unit}
                          </dd>
                        </div>
                      )),
                  )}
                  {summarize && !split && !partial && (
                    <div>
                      <dt>Source materials used</dt>
                      <dd>
                        {Number(used.toFixed(3))} {materialUnit}
                      </dd>
                    </div>
                  )}
                  {summarize && !split && returned > 0 && (
                    <div>
                      <dt>Source materials returned</dt>
                      <dd>
                        {Number(returned.toFixed(3))} {materialUnit}
                      </dd>
                    </div>
                  )}
                  {!summarize &&
                    quantities.flatMap(
                      ({ input, used, unused, allocations, returnedPiece }) => [
                        used > 0 && (
                          <div key={input.id + ":used"}>
                            <dt>{input.name} used</dt>
                            <dd>
                              {used} {input.unit}
                            </dd>
                          </div>
                        ),
                        unused > 0 &&
                          (allocations.length
                            ? allocations
                            : [{ location: job.source, quantity: unused }]
                          )
                            .filter((row) => row.quantity > 0)
                            .map((row, index) => (
                              <div key={input.id + ":back:" + index}>
                                <dt>{returnedPiece?.barcode || input.name + " returned"}</dt>
                                <dd>
                                  {row.quantity} {returnedPiece ? "pc" : input.unit} ·{" "}
                                  {place(row.location)}
                                </dd>
                              </div>
                            )),
                      ],
                    )}
                  {remaining.length > 0 && (
                    <div>
                      <dt>Still with worker</dt>
                      <dd>{grouped(remaining)}</dd>
                    </div>
                  )}
                  {!outputs.length && (
                    <div>
                      <dt>Finished output</dt>
                      <dd>0 pcs</dd>
                    </div>
                  )}
                </dl>
                {summarize && split && (
                  <>
                    <h2>Source materials</h2>
                    <dl>
                      <div>
                        <dt>Used</dt>
                        <dd>
                          {Number(used.toFixed(3))} {materialUnit}
                        </dd>
                      </div>
                      <div>
                        <dt>Returned</dt>
                        <dd>
                          {Number(returned.toFixed(3))} {materialUnit}
                        </dd>
                      </div>
                    </dl>
                  </>
                )}
                {!summarize && barcodes.length > 0 && (
                  <details>
                    <summary>Exact output barcodes</summary>
                    <p>{barcodes.join(" · ")}</p>
                  </details>
                )}
              </section>
            );
          },
        )}
        {identifiedReturn && <p className="production-caption">Returned pieces are back at the receiving location. A new linked Job Issue can use those pieces.</p>}
        <ReceiptDetails collapsed={multiple || identifiedReturn} summary="Original records">
        {(!summarize || primary.split || partial) &&
          records.map(({ job }) => (
            <ReceiptLink
              key={job.id}
              title="Original Job Issue"
              detail={
                summarize
                  ? [
                      job.reference,
                      ...(partial
                        ? ["active"]
                        : (job.orderGroups || []).map(
                            (group) => group.snapshot.reference,
                          )),
                    ].join(" · ")
                  : job.reference
              }
              href={`/production?job=${job.id}&entity=${job.entity}`}
            />
          ))}
        <ReceiptDetails
          collapsed={
            summarize &&
            (partial || primary.split) &&
            Boolean(first.job.orderGroups?.length)
          }
          summary="Production orders"
        >
          {[
            ...new Map(
              records.flatMap(({ job }) =>
                (job.orderGroups || []).map(
                  (group) => [group.orderId, group] as const,
                ),
              ),
            ).values(),
          ].map((group) => (
            <ReceiptLink
              key={group.orderId}
              title="Production order"
              detail={group.snapshot.reference}
              href={`/production?section=orders&order=${group.orderId}&entity=${first.job.entity}`}
            />
          ))}
        </ReceiptDetails>
        </ReceiptDetails>
        {summarize && (
          <details className="production-receipt-detail">
            <summary>
              Material details
              {primary.barcodes.length ? " and output barcodes" : ""}
            </summary>
            <dl>
              {primary.quantities.map(
                ({ input, used, unused, allocations }) => (
                  <div key={input.id}>
                    <dt>{input.name}</dt>
                    <dd>
                      {used} {input.unit} used · {unused} {input.unit} returned
                    </dd>
                    {allocations
                      .filter((row) => row.quantity > 0)
                      .map((row, index) => (
                        <dd key={index}>
                          {row.quantity} {input.unit} · {place(row.location)}
                        </dd>
                      ))}
                  </div>
                ),
              )}
            </dl>
            {primary.barcodes.length > 0 && (
              <p>{primary.barcodes.join(" · ")}</p>
            )}
          </details>
        )}
      </ReceiptDetails>
      {multiple && (
        <DirectoryRecord
          name="Linked receipt files"
          detail={records.map((row) => row.receipt.reference).join(" · ")}
          onClick={() => setSharing(true)}
        />
      )}
      {sharing && (
        <ShareSheet
          adapter={productionReceiptShareAdapter(records)}
          onClose={() => setSharing(false)}
        />
      )}
    </ProductionTask>
  );
}

"use client";

import { useEffect, useState } from "react";
import { Button, DirectoryRecord, money } from "../ui";
import { ProductionTask } from "./ProductionTask";
import { RecordLabel, RecordLine, RecordStatus, RecordSummary, RecordValue } from "./RecordParts";
import { ApproveRateSheet, KarigarRateSheet, LostMaterialSheet, rateSummary } from "./KarigarSheets";
import { PieceLabelsSheet, type LabelPiece } from "./PieceLabelsSheet";
import { JobIssueSlip } from "./JobIssueSlip";
import { jobReceiptUrl } from "./RecordedJobReceipt";
import { businessDateOf } from "@/lib/threadflo/business-calendar";
import { countText, jobDaysLate } from "@/lib/production/presentation";
import { expectedOutputs } from "@/lib/production/receive-draft";
import { charges, materialRemaining, payable, quotedCharges, type Command, type Job } from "@/lib/production/workspace";
import type { ProductionData } from "./useProduction";
import "./production-issue.css";

const day = (value: string, year = true) => value
  ? new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) }) : "";
type Open = "rate" | "approve" | "lost" | "labels" | "slip" | null;

/** One page for a job, before and after it is received (3123:40664, 3125:40694, 3125:40716). */
export function JobIssueDetail({ job, data, today, disabled, error, uncertain, startRate = false, run, check, retry, onReceive, onBack }: {
  job: Job;
  data: ProductionData;
  today: string;
  disabled: boolean;
  error?: string;
  uncertain?: boolean;
  startRate?: boolean;
  run: (action: Command["action"], payload: Record<string, unknown>) => Promise<boolean>;
  check: () => void;
  retry: () => void;
  onReceive: () => void;
  onBack: () => void;
}) {
  const [open, setOpen] = useState<Open>(startRate ? job.quote && data.permissions?.approveRate ? "approve" : "rate" : null);
  const [tried, setTried] = useState(false);
  useEffect(() => setTried(false), [open]);
  const worker = data.workers.find((row) => row.id === job.worker);
  const karigar = worker?.name || "Karigar", source = data.locations.find((row) => row.id === job.source)?.name || "Location unavailable";
  const complete = job.status === "completed", canReceive = data.permissions?.receive !== false;
  const canApprove = data.permissions?.approveRate === true, incremental = job.receiptWorkflowVersion === 2;
  const received = job.outputs.filter((row) => row.returned > 0);
  const expected = expectedOutputs(job), late = jobDaysLate(job, today);
  const held = job.inputs.map((row) => ({ quantity: materialRemaining(row), unit: row.unit })).filter((row) => row.quantity > 0);
  const receipts = data.receipts.filter((row) => row.job_id === job.id);
  const last = receipts.at(-1);
  const due = payable(job), recognised = charges(job) || 0;
  const locked = recognised > 0 || job.paid > 0;
  const owed = job.quote ? quotedCharges(job) : recognised || null;
  const orders = job.orderGroups || [];
  const orderHref = (id: string, extra: Record<string, string> = {}) => `/production?${new URLSearchParams({ section: "orders", order: id, entity: job.entity, ...extra })}`;
  const pieces: LabelPiece[] = data.stocks.flatMap((stock) => stock.metadata.productionJob === job.id && stock.metadata.outputId && stock.barcode && stock.quantity > 0
    ? [{ id: stock.id, barcode: stock.barcode, code: stock.sku, product: stock.product_id, name: job.outputs.find((row) => row.id === stock.metadata.outputId)?.name || stock.sku }] : []);
  const status = complete
    ? job.quote ? "Rate waiting for the owner" : job.rate.status === "agreed" ? "Completed · rate approved" : "Completed · karigar’s rate not added"
    : late ? `${late} ${late === 1 ? "day" : "days"} late`
      : received.length ? `${countText(received.map((row) => ({ quantity: row.returned, unit: row.unit })))} received · ${countText(held)} still with karigar` : "With karigar";
  const attention = complete ? Boolean(job.quote) : late > 0;
  const act = async (action: Command["action"], payload: Record<string, unknown>) => {
    setTried(true);
    if (await run(action, payload)) setOpen(null);
  };
  const problem = tried ? error : undefined;
  const loss = job.writeOffs || [];
  if (open === "slip")
    return <JobIssueSlip job={job} worker={karigar} source={source} entity={data.entities.find((row) => row.id === job.entity)?.name || "Business"} onClose={() => setOpen(null)} />;
  return (
    <ProductionTask title="Job" onBack={onBack} locked={disabled && !uncertain} className="production-record-page"
      node={complete ? job.quote ? "3125:40694" : "3125:40716" : "3123:40664"}
      footer={<>
        {!complete ? <Button variant="primary" disabled={disabled || !canReceive} onClick={onReceive}>Receive</Button>
          : job.quote && canApprove ? <Button variant="primary" disabled={disabled} onClick={() => setOpen("approve")}>Approve rate</Button> : null}
        <Button variant={complete && !(job.quote && canApprove) ? "primary" : undefined} onClick={onBack}>Done</Button>
      </>}>
      {uncertain ? <div role="alert" className="production-uncertain">
        <p>{error || "We could not confirm the last change. Check it before trying again."}</p>
        <Button onClick={check}>Check now</Button>
        <Button onClick={retry}>Send again</Button>
      </div> : error && !open ? <p role="alert">{error}</p> : null}
      <RecordSummary name={[karigar, job.process].filter(Boolean).join(" · ")} total={complete}
        detail={complete ? `${job.reference} · received ${day(last?.received_date || job.completedAt || "")}`
          : [job.reference, `issued ${day(job.issueDate || businessDateOf(job.createdAt))}`, job.due ? `due ${day(job.due, false)}` : ""].filter(Boolean).join(" · ")}
        left={complete ? received.length ? `${countText(received.map((row) => ({ quantity: row.returned, unit: row.unit })))} received` : "Nothing finished"
          : expected.length ? `${countText(expected.map((row) => ({ quantity: row.expected, unit: row.item.unit })))} expected` : countText(job.inputs) + " given"}
        right={complete ? owed ? money(owed) : undefined : received.length ? "Part received" : "With karigar"} />
      <RecordStatus attention={attention}>{status}</RecordStatus>
      <RecordLabel>Items</RecordLabel>
      {complete || !expected.length
        ? received.map((row) => <RecordLine key={row.id} name={row.name} detail={[row.code, orders.find((group) => group.id === row.orderGroupId)?.snapshot.reference].filter(Boolean).join(" · ")} value={countText([{ quantity: row.returned, unit: row.unit }])} />)
        : expected.map(({ group, item, expected }) => <RecordLine key={`${group.id}:${item.id}`} name={item.description} detail={group.snapshot.reference} value={countText([{ quantity: expected, unit: item.unit }])} />)}
      <details className="production-material-details">
        <summary><span className="tf-directory-identity"><strong>Material given</strong><small>{countText(job.inputs)}{held.length ? ` · ${countText(held)} still with karigar` : ""}</small></span></summary>
        {job.inputs.map((row) => <RecordValue key={row.id} label={row.name}
          value={[countText([row]), row.used ? `${row.used} used` : "", row.unused ? `${row.unused} came back` : "", row.loss ? `${row.loss} lost` : ""].filter(Boolean).join(" · ")} />)}
      </details>
      {loss.map((row) => <RecordLine key={row.id} name={row.reason} value={countText([row])}
        detail={[row.name, row.byName ? `by ${row.byName}` : "", day(row.at, false), row.note].filter(Boolean).join(" · ")} />)}
      <RecordLabel>Actions</RecordLabel>
      {complete && due ? data.permissions?.account !== false
        ? <DirectoryRecord name={`Pay ${karigar}`} detail={`${money(due)} to pay · opens the karigar’s account`} href={`/more/parties/${job.worker}?${new URLSearchParams({ view: "charges", entity: job.entity })}`} />
        : <RecordLine name="To pay" detail="The owner pays from the karigar’s account" value={money(due)} /> : null}
      {locked && !job.quote ? <RecordLine name="Karigar’s rate" detail={rateSummary(job)} />
        : <DirectoryRecord name="Karigar’s rate" detail={rateSummary(job)} disabled={disabled} onClick={() => setOpen(job.quote && canApprove ? "approve" : "rate")} />}
      {!complete && incremental && canReceive ? <DirectoryRecord name="Lost or spoiled material" detail="Record it so the job can close" disabled={disabled} onClick={() => setOpen("lost")} /> : null}
      {!complete && orders.length ? <DirectoryRecord name="Request a change" detail={`${karigar} must agree first`} href={orderHref(orders[0].orderId, { requestJob: job.id })} /> : null}
      {pieces.length ? <DirectoryRecord name="Print labels" detail={`${pieces.length} ${pieces.length === 1 ? "piece" : "pieces"}`} onClick={() => setOpen("labels")} /> : null}
      <RecordLabel>Documents</RecordLabel>
      {receipts.map((row) => <DirectoryRecord key={row.id} name="Job receipt" newTab
        detail={[row.reference || `JR/${row.id.slice(0, 8).toUpperCase()}`, day(row.received_date, false)].join(" · ")} href={jobReceiptUrl(job, row.id)} />)}
      <DirectoryRecord name="Issue slip" detail="View or share" onClick={() => setOpen("slip")} />
      {orders.map((group) => <DirectoryRecord key={group.id} name="Production Order" detail={[group.snapshot.reference, group.snapshot.name].filter(Boolean).join(" · ")} href={orderHref(group.orderId)} />)}
      {open === "rate" ? <KarigarRateSheet busy={disabled} error={problem} onClose={() => setOpen(null)}
        context={`${job.reference} · ${karigar}${received.length ? ` · ${countText(received.map((row) => ({ quantity: row.returned, unit: row.unit })))} received` : ""}`}
        initial={job.quote || (job.rate.status === "agreed" && job.rate.rate !== null ? { rate: job.rate.rate, basis: job.rate.basis } : undefined)}
        received={job.outputs.reduce((sum, row) => sum + row.accepted, 0)}
        onSave={(quote) => void act("quote_rate", quote)} /> : null}
      {open === "approve" && job.quote ? <ApproveRateSheet job={job} karigar={karigar} busy={disabled} error={problem} onClose={() => setOpen(null)} onChange={() => setOpen("rate")}
        // Approving the rate is the owner's decision, so what it comes to is payable without a second approval.
        onApprove={() => void act("rate", { rate: { ...job.rate, status: "agreed", rate: job.quote!.rate, basis: job.quote!.basis, due: job.quote!.basis === "fixed" ? "completion" : "acceptance" } })} /> : null}
      {open === "lost" ? <LostMaterialSheet context={`${job.reference} · ${karigar} · ${countText(held)} still with karigar`} materials={job.inputs} busy={disabled} error={problem}
        onSave={(value) => void act("write_off_material", value)} onClose={() => setOpen(null)} /> : null}
      {open === "labels" ? <PieceLabelsSheet job={job.id} title={job.reference} pieces={pieces} onClose={() => setOpen(null)} /> : null}
    </ProductionTask>
  );
}

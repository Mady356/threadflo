"use client";
import { businessDateOf } from "@/lib/threadflo/business-calendar";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import dynamic from "next/dynamic";
import { ProductionTask } from "./ProductionTask";
import { ProductionSearchScan } from "./ProductionActions";
import { ProductionOrders } from "./ProductionOrders";
import { TransferWorkspace } from "./TransferWorkspace";
import { Button } from "../ui";
import type { ProductionData } from "./useProduction";
import type { Job } from "@/lib/production/workspace";
import "./production-records.css";
const Scanner = dynamic(
  () =>
    import("@/components/os/ProductCodeScannerDialog").then(
      (module) => module.ProductCodeScannerDialog,
    ),
  { ssr: false },
);

/** Existing More -> Production records destination, not a new More screen.
 * Records read original documents; they never synthesise a Job Issue/receipt. */
export function ProductionRecords({
  entity,
  user,
  data,
  openMovement,
}: {
  entity: string;
  user: string;
  data: ProductionData;
  openMovement: (move: any) => void;
}) {
  const router = useRouter(),
    params = useSearchParams(),
    type = params.get("recordType") || "",
    base = `/production?${new URLSearchParams({ entity, records: "1" })}`;
  const [query, setQuery] = useState(""),
    [jobs, setJobs] = useState<Job[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [offset, setOffset] = useState(0),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [scan, setScan] = useState(false);
  useEffect(() => {
    if (type !== "jobs") return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/production/home?${new URLSearchParams({ entity, view: "jobs", filter: "Completed", q: query, cursor: String(offset) })}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Issued work history unavailable");
        if (!controller.signal.aborted) {
          setJobs((old) =>
            offset
              ? [
                  ...old,
                  ...body.jobs.filter(
                    (job: Job) => !old.some((prior) => prior.id === job.id),
                  ),
                ]
              : body.jobs,
          );
          setCursor(body.nextCursor || null);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, type, query, offset, attempt]);
  const title =
    type === "transfers"
      ? "Transfers"
      : type === "orders"
        ? "Production Orders"
        : type === "jobs"
          ? "Job Issues & Receipts"
          : "Production records";
  return (
    <ProductionTask
      title={title}
      context={type === "transfers" ? "More · Production records" : undefined}
      footer={type === "transfers" ? <Button variant="primary" onClick={() => router.push(base)}>Done</Button> : undefined}
      node={type === "transfers" ? "2941:25596" : "2435:5690"}
      className="production-records-task"
      onBack={() => router.push(type ? base : "/more")}
    >
      {!type ? (
        <nav
          className="production-record-categories"
          aria-label="Production record categories"
        >
          {[
            ["orders", "Production Orders", "Completed and cancelled plans"],
            [
              "jobs",
              "Job Issues & Receipts",
              "Work done and material movements",
            ],
            ["transfers", "Transfers", "Completed moves and corrections"],
          ].map(([id, title, detail]) => (
            <Link key={id} href={`${base}&recordType=${id}`}>
              <span>
                <strong>{title}</strong>
                <small>{detail}</small>
              </span>
              <Image
                src="/approved/icons/filter-chevron.svg"
                width={16}
                height={16}
                alt=""
              />
            </Link>
          ))}
        </nav>
      ) : type === "orders" ? (
        <ProductionOrders
          entity={entity}
          user={user}
          canWrite={false}
          records
          onIssue={() => {}}
        />
      ) : type === "transfers" ? (
        <TransferWorkspace
          entity={entity}
          data={data}
          disabled={false}
          canMove={false}
          records
          openHistory={openMovement}
        />
      ) : type === "jobs" ? (
        <>
          <ProductionSearchScan
            label="Recorded issues and receipts"
            placeholder="Search issue, karigar or item"
            value={query}
            onChange={(value) => {
              setQuery(value);
              setOffset(0);
            }}
            onScan={() => setScan(true)}
          />
          {loading ? <p role="status">Loading issued work…</p> : null}
          {error ? (
            <p role="alert">
              {error}
              <Button onClick={() => setAttempt((value) => value + 1)}>
                Retry history
              </Button>
            </p>
          ) : null}
          <div className="production-record-categories">
            {jobs.map((job) => (
              <Link
                key={job.id}
                href={`/production?${new URLSearchParams({ entity, records: "1", job: job.id })}`}
              >
                <span>
                  <strong>
                    {job.reference} ·{" "}
                    {data.workers.find((worker) => worker.id === job.worker)
                      ?.name || "Karigar"}
                  </strong>
                  <small>
                    {job.process} ·{" "}
                    {businessDateOf(job.completedAt) ||
                      businessDateOf(job.createdAt)}
                  </small>
                </span>
                <Image
                  src="/approved/icons/filter-chevron.svg"
                  width={16}
                  height={16}
                  alt=""
                />
              </Link>
            ))}
          </div>
          {!loading && !error && !jobs.length ? (
            <p className="production-caption">
              {query
                ? "No matching issued work."
                : "No completed issued work yet."}
            </p>
          ) : null}
          {cursor ? (
            <Button
              disabled={loading}
              onClick={() => setOffset(Number(cursor))}
            >
              Earlier issued work
            </Button>
          ) : null}
        </>
      ) : (
        <p role="alert">Choose a Production record category.</p>
      )}
      {scan || params.has("scanLabel") ? (
        <Scanner open workflow="production" entity={entity} initialCode={params.get("scanLabel") || ""}
          onClose={() => {setScan(false);if(params.has("scanLabel")){const url=new URL(window.location.href);url.searchParams.delete("scanLabel");router.replace(url.pathname+url.search);}}}/>
      ) : null}
    </ProductionTask>
  );
}

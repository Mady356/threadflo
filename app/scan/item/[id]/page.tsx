"use client";
import { use, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { handedOffResolution, lookupLabel, type Resolution } from "@/lib/scanner/identity";
import { Button } from "@/components/threadflo/ui";
import "@/components/scanner/scanner.css";

export default function ScannedItem({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params),
    query = useSearchParams(),
    router = useRouter();
  const workflow =
      query.get("workflow") === "production" ? "production" : "find",
    entity = query.get("entity") || "",
    code = query.get("code") || "";
  const [result, setResult] = useState<Extract<
      Resolution,
      { kind: "match" }
    > | null>(null),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    // Show what the scanner resolved a moment ago, then confirm it with the server.
    const handed = attempt ? null : handedOffResolution(workflow, entity, code, id);
    setResult(handed);
    setError("");
    const fresh = handed && workflow === "production"
      // Production asks for the piece with its jobs, which also re-checks the label.
      ? lookupLabel(workflow, entity, code, controller.signal, "", true).then(
          (detail) => {
            if (detail.kind !== "match" || detail.record.id !== id) throw Error("This label changed. Scan it again.");
            return { first: detail, detailed: true };
          },
          (error) => {
            if (controller.signal.aborted) throw error;
            // Jobs could not be read: re-check the label alone, as before.
            return lookupLabel(workflow, entity, code, controller.signal).then((next) => ({ first: next, detailed: false }));
          },
        )
      : lookupLabel(workflow, entity, code, controller.signal).then((next) => ({ first: next, detailed: false }));
    void fresh
      .then(async ({ first: next, detailed }) => {
        if (controller.signal.aborted) return;
        if (next.kind !== "match" || next.record.id !== id)
          throw Error("This label changed. Scan it again.");
        if (detailed) {
          setResult(next);
          return;
        }
        if (handed && workflow === "production") {
          setResult({ ...next, jobsUnavailable: true });
          return;
        }
        setResult(next);
        if (workflow === "production") {
          try {
            const detail = await lookupLabel(
              workflow,
              entity,
              code,
              controller.signal,
              "",
              true,
            );
            if (controller.signal.aborted) return;
            if (detail.kind !== "match" || detail.record.id !== id)
              throw Error("Item changed");
            setResult(detail);
          } catch {
            if (!controller.signal.aborted)
              setResult({ ...next, jobsUnavailable: true });
          }
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [id, workflow, entity, code, attempt]);
  const from = query.get("fromScanner");
  function back() {
    const fallback =
      (workflow === "production" ? "/production" : "/scan") +
      "?" +
      new URLSearchParams({ entity, scanLabel: code });
    if (from) {
      try {
        const dest = new URL(from, window.location.origin);
        if (
          dest.origin === window.location.origin &&
          ["/production", "/scan"].includes(dest.pathname) &&
          dest.searchParams.has("scanLabel")
        ) {
          router.replace(dest.pathname + dest.search);
          return;
        }
      } catch {
        /* Fall back to the scanner for this workflow. */
      }
    }
    router.replace(fallback);
  }
  const r = result?.record;
  return (
    <main className="scan-record">
      <header>
        <button aria-label="Back" onClick={back}>
          <ChevronLeft size={20} />
        </button>
        <h1>Item details</h1>
      </header>
      <div className="label-body">
        {error ? (
          <section className="label-result" role="alert">
            <h2>Could not open item</h2>
            <p>{error}</p>
            <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
          </section>
        ) : !r ? (
          <p role="status">Opening item…</p>
        ) : (
          <>
            <h2>{r.name}</h2>
            <div className="label-last">
              <strong>
                {r.kind === "piece"
                  ? "Piece"
                  : r.kind === "lot"
                    ? "Stock lot label"
                    : "Item"}{" "}
                · {r.code}
              </strong>
              <span>Item code · {r.itemCode}</span>
              {r.location && <span>{r.location}</span>}
              {r.status && <small>{r.status.replaceAll("_", " ")}</small>}
            </div>
            {workflow === "production" && (
              <>
                <h3>Production work</h3>
                {result?.jobs?.length ? (
                  result.jobs.map((j) => (
                    <Link
                      className="label-result"
                      key={j.id}
                      href={
                        "/production?" +
                        new URLSearchParams({
                          entity,
                          job: j.id,
                          fromScanner:
                            "/scan/item/" +
                            encodeURIComponent(id) +
                            "?" +
                            query.toString(),
                        })
                      }
                    >
                      <strong>
                        {[j.reference, j.process].filter(Boolean).join(" · ")}
                      </strong>
                      <small className="label-row-meta">
                        {[j.status, j.worker].filter(Boolean).join(" · ")}
                      </small>
                      <span className="scan-row-action">Open job</span>
                    </Link>
                  ))
                ) : result?.jobsUnavailable ? (
                  <div className="label-last">
                    <strong>Related work unavailable</strong>
                    <Button onClick={() => setAttempt((n) => n + 1)}>
                      Retry related work
                    </Button>
                  </div>
                ) : !result?.jobs ? (
                  <p role="status">Loading related work…</p>
                ) : (
                  <div className="label-last">
                    <strong>No linked production work</strong>
                    <small>
                      No jobs or recorded issues are linked to this item.
                    </small>
                  </div>
                )}
              </>
            )}
            <Link
              className="label-result"
              href={
                (r.kind === "master" ? "/inventory/items/" : "/products/") +
                encodeURIComponent(r.productId)
              }
            >
              View full item record
            </Link>
          </>
        )}
      </div>
      <footer>
        <Button onClick={back}>Back to scanner</Button>
      </footer>
    </main>
  );
}

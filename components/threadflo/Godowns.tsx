"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { useAuth } from "@/lib/auth";
import { getFunctionsForUser } from "@/lib/function-access";
import { GodownEditor } from "./GodownEditor";
import { Button, Empty } from "./ui";
export function Godowns() {
  const boot = useWorkspaceBootstrap(),
    auth = useAuth(),
    entity = boot.data?.activeEntityId || "",
    canWrite = getFunctionsForUser(auth.user?.role).includes("manage_people");
  const [rows, setRows] = useState<{ id: string; name: string }[]>([]),
    [adding, setAdding] = useState(false),
    [attempt, setAttempt] = useState(0),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    setOffset(0);
    setRows([]);
    setNext(null);
    setAdding(false);
  }, [entity]);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/workspace/locations?${new URLSearchParams({ entity, offset: String(offset) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Godowns unavailable.");
        if (!controller.signal.aborted) {
          setRows((old) =>
            offset
              ? [
                  ...old,
                  ...body.locations.filter(
                    (l: { id: string }) => !old.some((p) => p.id === l.id),
                  ),
                ]
              : body.locations,
          );
          setNext(body.next ?? null);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setRows([]);
          setError(e.message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, offset, attempt]);
  return (
    <section className="final-godowns">
      <header className="final-task-header">
        <Link href="/more" aria-label="Back">
          <img
            src="/approved/icons/people-back.svg"
            width="20"
            height="20"
            alt=""
          />
        </Link>
        <h1>Godowns</h1>
        {canWrite && entity ? (
          <button className="final-header-new" onClick={() => setAdding(true)}>
            New
          </button>
        ) : null}
      </header>
      <div className="final-godown-rows">
        {rows.map((row) => (
          <Link
            key={row.id}
            href={`/more/locations/${row.id}?return=${encodeURIComponent("/more/locations")}`}
          >
            <span>
              <strong>{row.name}</strong>
              <small>Stock location</small>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
        ))}
        {boot.error ? (
          <p role="alert">
            {boot.error}
            <Button onClick={boot.retry}>Retry</Button>
          </p>
        ) : loading ? (
          <p role="status">Loading godowns…</p>
        ) : error ? (
          <p role="alert">
            {error}
            <Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
          </p>
        ) : !rows.length ? (
          <Empty title="No godowns yet" />
        ) : null}
        {next !== null ? (
          <Button disabled={loading} onClick={() => setOffset(next)}>
            Load more
          </Button>
        ) : null}
      </div>
      {adding ? (
        <GodownEditor
          entity={entity}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setOffset(0);
            setAttempt((n) => n + 1);
            boot.retry();
          }}
        />
      ) : null}
    </section>
  );
}

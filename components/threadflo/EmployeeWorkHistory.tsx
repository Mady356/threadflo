"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { MoreSurface } from "./MoreSurface";
import { Button } from "./ui";
type Event = {
  id: string;
  event_type: string;
  created_at: string;
  actor_user_id: string | null;
  actor_name?: string | null;
  reference: string;
  href: string;
};
export function EmployeeWorkHistory({
  id,
  entity,
  name,
  code,
  onBack,
}: {
  id: string;
  entity: string;
  name: string;
  code: string;
  onBack: () => void;
}) {
  const [rows, setRows] = useState<Event[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/workspace/employees/history?${new URLSearchParams({ entity, employee: id, offset: String(offset) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Work history unavailable.");
        if (!controller.signal.aborted) {
          setRows((old) =>
            offset
              ? [
                  ...old,
                  ...body.rows.filter(
                    (row: Event) => !old.some((prior) => prior.id === row.id),
                  ),
                ]
              : body.rows,
          );
          setNext(body.next ?? null);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, offset, attempt]);
  return (
    <MoreSurface title="Work history" onBack={onBack} node="2635:6135">
      <div className="more-identity">
        <span className="wf-initials">
          {name
            .split(/\s+/)
            .map((part) => part[0])
            .slice(0, 2)
            .join("")}
        </span>
        <span>
          <h2>{name}</h2>
          <small>{code || "Code not set"}</small>
        </span>
      </div>
      <h3 className="more-caption">Linked work</h3>
      {loading ? <p role="status">Loading linked work history…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((n) => n + 1)}>
            Retry history
          </Button>
        </p>
      ) : null}
      {!error
        ? rows.map((row) => (
            <Link className="more-record-row" key={row.id} href={row.href}>
              <span>
                <strong>{row.reference}</strong>
                <small>
                  {row.event_type.replaceAll("_", " ")} ·{" "}
                  {new Date(row.created_at).toLocaleDateString("en-IN")}
                </small>
                <small>
                  {row.actor_name
                    ? `Posted by ${row.actor_name}`
                    : row.actor_user_id
                      ? "Posting account recorded"
                      : "Posting account not recorded"}
                </small>
              </span>
              <span aria-hidden="true">›</span>
            </Link>
          ))
        : null}
      {!loading && !error && !rows.length ? (
        <p>No work history is explicitly linked to this employee record.</p>
      ) : null}
      {next !== null ? (
        <Button disabled={loading} onClick={() => setOffset(next)}>
          Load earlier work
        </Button>
      ) : null}
    </MoreSurface>
  );
}

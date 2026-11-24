"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { MoreDisclosure } from "./MoreSurface";
import { Button } from "./ui";
type Event = {
  id: string;
  event_type: string;
  created_at: string;
  actor_user_id: string | null;
  reference: string;
  href: string;
};
export function EmployeeWorkHistory({
  id,
  entity,
}: {
  id: string;
  entity: string;
}) {
  const [open, setOpen] = useState(false),
    [rows, setRows] = useState<Event[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open || !entity) return;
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
  }, [entity, id, open, offset, attempt]);
  return (
    <MoreDisclosure
      title="Work history"
      description="Transactions explicitly linked to this employee"
      open={open}
      onToggle={() => setOpen((value) => !value)}
    >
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
                  {row.actor_user_id
                    ? `Posted by account ${row.actor_user_id}`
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
      <p className="more-caption">
        An operational employee and the authenticated posting account have
        separate identities.
      </p>
    </MoreDisclosure>
  );
}

"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { Button, SearchInput } from "./ui";
import { ProductionFlow } from "./production/ProductionFlow";
import { EmployeeWorkHistory } from "./EmployeeWorkHistory";
type Employee = {
  id: string;
  company_entity_id: string;
  code: string;
  name: string;
  role_label: string;
  phone: string;
  status: "active" | "inactive";
  revision: number;
};
type Save = {
  id: string;
  entity: string;
  name: string;
  role: string;
  phone: string;
  status: Employee["status"];
  revision: number;
};
export function Employees() {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "",
    cache = `threadflo:employee-save:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}`;
  const [rows, setRows] = useState<Employee[]>([]),
    [query, setQuery] = useState(""),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [detail, setDetail] = useState<Employee | null>(null),
    [history, setHistory] = useState(false),
    [form, setForm] = useState<Save | null>(null),
    [pending, setPending] = useState<Save | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [attempt, setAttempt] = useState(0);
  const lock = useRef(false),
    manage = ["owner", "admin", "manager"].includes(auth.user?.role || "");
  useEffect(() => {
    setRows([]);
    setOffset(0);
    setDetail(null);
    setHistory(false);
    try {
      const retained = JSON.parse(localStorage.getItem(cache) || "null");
      if (retained?.entity === entity) {
        setPending(retained);
        setForm(retained);
      } else {
        setPending(null);
        setForm(null);
      }
    } catch {
      setError("Employee recovery storage unavailable.");
    }
  }, [cache, entity]);
  useEffect(() => {
    if (!entity || !manage) return;
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(
      () =>
        void fetch(
          `/api/workspace/employees?${new URLSearchParams({ entity, q: query, offset: String(offset) })}`,
          { signal: controller.signal, cache: "no-store" },
        )
          .then(async (response) => {
            const body = await response.json();
            if (!response.ok)
              throw Error(body.error || "Employees unavailable");
            if (!controller.signal.aborted) {
              setRows((old) =>
                offset
                  ? [
                      ...old,
                      ...body.employees.filter(
                        (row: Employee) =>
                          !old.some((item) => item.id === row.id),
                      ),
                    ]
                  : body.employees,
              );
              setNext(body.next);
            }
          })
          .catch((reason) => {
            if (!controller.signal.aborted) setError(reason.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          }),
      query ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [entity, manage, query, offset, attempt]);
  function edit(employee?: Employee) {
    setError("");
    setForm({
      id: employee?.id || crypto.randomUUID(),
      entity,
      name: employee?.name || "",
      role: employee?.role_label || "",
      phone: employee?.phone || "",
      status: employee?.status || "active",
      revision: employee?.revision || 0,
    });
  }
  async function save() {
    if (lock.current || !form) return;
    const request = pending || form;
    try {
      localStorage.setItem(cache, JSON.stringify(request));
    } catch {
      setError("Could not retain this save identity. Nothing submitted.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setPending(request);
    setError("");
    try {
      const response = await fetch("/api/workspace/employees", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        }),
        body = await response.json();
      if (!response.ok) {
        if ([400, 404, 409].includes(response.status)) {
          localStorage.removeItem(cache);
          setPending(null);
        }
        throw Error(body.error || "Save not confirmed");
      }
      localStorage.removeItem(cache);
      setPending(null);
      setForm(null);
      setDetail(body.employee);
      setOffset(0);
      setAttempt((value) => value + 1);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="wf-master-screen more-employee-screen"
      data-figma-node="2629:6107"
    >
      <header className="wf-task-header">
        <Link className="wf-back" href="/more" aria-label="Back to More">
          <img src="/approved/icons/back.svg" width="20" height="20" alt="" />
        </Link>
        <h1>Employees</h1>
        {manage ? (
          <Button
            variant="primary"
            disabled={Boolean(pending)}
            onClick={() => edit()}
          >
            + New
          </Button>
        ) : null}
      </header>
      <div className="wf-master-body">
        {!manage ? (
          <p role="alert">
            Ask a manager to maintain employee records. App access is managed
            separately.
          </p>
        ) : (
          <>
            <SearchInput
              value={query}
              onChange={(value) => {
                setQuery(value);
                setOffset(0);
              }}
              placeholder="Search name, role or code"
            />
            {error ? (
              <p role="alert">
                {error}
                <Button onClick={() => setAttempt((value) => value + 1)}>
                  Retry
                </Button>
              </p>
            ) : null}
            {rows.map((employee) => (
              <button
                className="wf-person-row"
                key={employee.id}
                onClick={() => setDetail(employee)}
              >
                <span className="wf-initials">
                  {employee.name
                    .split(" ")
                    .map((part) => part[0])
                    .slice(0, 2)
                    .join("")}
                </span>
                <span>
                  <strong>{employee.name}</strong>
                  <small>
                    {employee.code} · {employee.role_label || "Role not set"}
                    {employee.status === "inactive" ? " · Inactive" : ""}
                  </small>
                </span>
                <span>›</span>
              </button>
            ))}
            {loading ? (
              <p role="status">Loading employees…</p>
            ) : !rows.length && !error ? (
              <p>No employees yet.</p>
            ) : null}
            {next !== null ? (
              <Button disabled={loading} onClick={() => setOffset(next)}>
                Load more employees
              </Button>
            ) : null}
          </>
        )}
      </div>
      {detail && !form && !history ? (
        <ProductionFlow label="Employee" onClose={() => setDetail(null)}>
          <header className="wf-task-header">
            <button
              aria-label="Back to employees"
              onClick={() => setDetail(null)}
            >
              <img
                src="/approved/icons/back.svg"
                width="20"
                height="20"
                alt=""
              />
            </button>
            <h1>Employee details</h1>
            <Button
              aria-label="Edit employee"
              disabled={!manage}
              onClick={() => edit(detail)}
            >
              Edit
            </Button>
          </header>
          <div className="wf-master-body">
            <div className="more-identity">
              <span className="wf-initials">
                {detail.name
                  .split(/\s+/)
                  .map((part) => part[0])
                  .slice(0, 2)
                  .join("")}
              </span>
              <span>
                <h2>{detail.name}</h2>
                <small>{detail.code}</small>
              </span>
            </div>
            <div className="more-fact">
              <span>Work profile</span>
              <strong>
                {[
                  detail.role_label,
                  boot.data?.entities.find(
                    (branch) => branch.id === detail.company_entity_id,
                  )?.name,
                ]
                  .filter(Boolean)
                  .join(" · ") || "Not set"}
              </strong>
            </div>
            <div className="more-fact">
              <span>Status</span>
              <strong>
                {detail.status === "active" ? "Active" : "Inactive"}
              </strong>
            </div>
            <div className="more-fact">
              <span>Phone</span>
              <strong>{detail.phone || "Not added"}</strong>
            </div>
            <div className="more-fact">
              <span>App login</span>
              <strong>Not linked</strong>
            </div>

            <button className="more-menu-row" onClick={() => setHistory(true)}>
              <span>
                <strong>Work history</strong>
                <small>Transactions and assigned work</small>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          </div>
        </ProductionFlow>
      ) : null}
      {detail && history && !form ? (
        <ProductionFlow label="Work history" onClose={() => setHistory(false)}>
          <EmployeeWorkHistory
            key={detail.id}
            id={detail.id}
            entity={entity}
            name={detail.name}
            code={detail.code}
            onBack={() => setHistory(false)}
          />
        </ProductionFlow>
      ) : null}
      {form ? (
        <ProductionFlow
          label={form.revision ? "Edit employee" : "New employee"}
          locked={busy}
          onClose={() => {
            if (!pending) setForm(null);
          }}
        >
          <header className="wf-task-header">
            <button
              disabled={busy || Boolean(pending)}
              aria-label="Back from employee form"
              onClick={() => setForm(null)}
            >
              <img
                src="/approved/icons/back.svg"
                width="20"
                height="20"
                alt=""
              />
            </button>
            <h1>{form.revision ? "Edit employee" : "New employee"}</h1>
          </header>
          <div className="wf-master-body wf-master-form">
            {form.revision && detail ? (
              <div className="more-identity">
                <span className="wf-initials">
                  {detail.name
                    .split(/\s+/)
                    .map((part) => part[0])
                    .slice(0, 2)
                    .join("")}
                </span>
                <span>
                  <h2>{detail.name}</h2>
                  <small>{detail.code}</small>
                </span>
              </div>
            ) : null}
            <fieldset disabled={busy || Boolean(pending)}>
              <label>
                Name
                <input
                  value={form.name}
                  maxLength={160}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                />
              </label>
              <label>
                Work role
                <input
                  value={form.role}
                  maxLength={120}
                  onChange={(event) =>
                    setForm({ ...form, role: event.target.value })
                  }
                />
              </label>
              <label>
                Location
                <input
                  readOnly
                  value={
                    boot.data?.entities.find((branch) => branch.id === entity)
                      ?.name || "Current branch"
                  }
                />
              </label>
              <label>
                Status
                <select
                  value={form.status}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      status: event.target.value as Employee["status"],
                    })
                  }
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
              <label>
                Phone (optional)
                <input
                  type="tel"
                  value={form.phone}
                  maxLength={40}
                  onChange={(event) =>
                    setForm({ ...form, phone: event.target.value })
                  }
                />
              </label>
            </fieldset>
            {error ? <p role="alert">{error}</p> : null}
            {pending ? (
              <p role="status">
                Save status is not confirmed. Retry the original request before
                editing.
              </p>
            ) : null}
          </div>
          <footer className="wf-action-bar">
            <Button
              variant="primary"
              disabled={busy || !form.name.trim()}
              onClick={() => void save()}
            >
              {busy
                ? "Saving…"
                : pending
                  ? "Check / retry original save"
                  : form.revision
                    ? "Save changes"
                    : "Save employee"}
            </Button>
          </footer>
        </ProductionFlow>
      ) : null}
    </section>
  );
}

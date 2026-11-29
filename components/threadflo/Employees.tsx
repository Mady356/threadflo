"use client";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {
  Button,
  DirectoryRecord,
  EditableField,
  IconButton,
  PeopleIdentity,
  SearchInput,
  NewAction,
  TaskHeader,
} from "./ui";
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
    [createdDetail, setCreatedDetail] = useState(false),
    [history, setHistory] = useState(false),
    [profile, setProfile] = useState(false),
    [showLocation, setShowLocation] = useState(false),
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
    setProfile(false);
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
    setError("");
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
      setCreatedDetail(request.revision === 0);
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
  const branchName =
    boot.data?.entities.find((branch) => branch.id === entity)?.name || "";
  const profileBranch = boot.data?.entities.find(branch => branch.id === detail?.company_entity_id)?.name;
  function changeQuery(value: string) {
    setQuery(value);
    setRows([]);
    setOffset(0);
    setNext(null);
  }
  return (
    <section
      className="wf-master-screen wf-people more-employee-screen"
      data-figma-node="2965:34681"
    >
      <TaskHeader
        title="Employees"
        back="/more"
        backLabel="Back to More"
        directory
        action={
          manage ? (
            <NewAction disabled={Boolean(pending)} onClick={() => edit()} />
          ) : null
        }
      />
      <div className="wf-master-body">
        {!manage ? (
          <p role="alert">
            Ask a manager to maintain employee records. App access is managed
            separately.
          </p>
        ) : (
          <>
            <div className="more-contact-search">
              <SearchInput
                density="directory"
                value={query}
                onChange={changeQuery}
                placeholder="Search name, role or code"
              />
              {query && (
                <IconButton
                  icon="return-close"
                  label="Clear search"
                  surface="inset"
                  onClick={() => changeQuery("")}
                />
              )}
            </div>
            {error ? (
              <p role="alert">
                {error}
                <Button onClick={() => setAttempt((value) => value + 1)}>
                  Retry
                </Button>
              </p>
            ) : null}
            <div className="tf-directory-list">
              {rows.map((employee) => (
                <DirectoryRecord
                  key={employee.id}
                  name={employee.name}
                  detail={`${employee.code} · ${employee.role_label || "Role not set"}${employee.status === "inactive" ? " · Inactive" : ""}`}
                  onClick={() => {
                    setCreatedDetail(false);
                    setDetail(employee);
                  }}
                />
              ))}
            </div>
            {loading ? (
              <p role="status">Loading employees…</p>
            ) : !rows.length && !error ? (
              <p>{query ? "No matching employees." : "No employees yet."}</p>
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
        <ProductionFlow label={profile ? "Employee work profile" : "Employee"} className="more-employee-record"
          onClose={() => profile ? setProfile(false) : setDetail(null)}>
          <TaskHeader
            title="Employee details"
            onBack={() => profile ? setProfile(false) : setDetail(null)}
            backLabel={profile ? "Back to employee record" : "Back to employees"}
            action={!profile &&
              <Button
                className="more-customer-edit"
                aria-label="Edit employee"
                disabled={!manage}
                onClick={() => edit(detail)}
              >
                Edit
              </Button>
            }
          />
          <div className="wf-master-body more-employee-detail">
            <PeopleIdentity name={detail.name} detail={profile ? [detail.code,detail.role_label].filter(Boolean).join(" · ") : detail.code} heading />
            {profile ? <>
              <button type="button" className="more-fact employee-work-profile" aria-label="Role and assigned location" aria-expanded={showLocation}
                disabled={!profileBranch} onClick={() => setShowLocation(!showLocation)}><span>Role</span><strong>{detail.role_label || "Not set"}{profileBranch && <span aria-hidden="true"> ⌄</span>}</strong></button>
              {showLocation && profileBranch && <div className="more-fact"><span>Location</span><strong>{profileBranch}</strong></div>}
            </> : <button type="button" className="more-fact employee-work-profile" onClick={() => {setShowLocation(false);setProfile(true);}}>
              <span>Work profile</span><strong>{[detail.role_label,profileBranch].filter(Boolean).join(" · ") || "Not set"}</strong>
            </button>}
            <div className="more-fact">
              <span>Status</span>
              <strong>
                {detail.status === "active" ? "Active" : "Inactive"}
              </strong>
            </div>
            <div className="more-fact">
              <span>Phone</span>
              <strong>{detail.phone ? `•••• ${detail.phone.replace(/\D/g, "").slice(-4)}` : "Not added"}</strong>
            </div>
            {!profile && <div className="more-fact">
              <span>App login</span>
              <strong>Not linked</strong>
            </div>}

            {!profile && !createdDetail && <DirectoryRecord
              name="Work history"
              detail="Linked work records and assignments"
              onClick={() => setHistory(true)}
            />}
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
          className="more-person-editor"
          onClose={() => {
            if (!pending) setForm(null);
          }}
        >
          <TaskHeader
            title={form.revision ? "Edit employee" : "New employee"}
            onBack={() => setForm(null)}
            backLabel="Back from employee form"
            disabled={busy || Boolean(pending)}
          />
          <div className="wf-master-body wf-master-form wf-people-form">
            {form.revision && detail ? (
              <PeopleIdentity name={detail.name} detail={detail.code} heading />
            ) : null}
            <fieldset disabled={busy || Boolean(pending)}>
              <EditableField label="Name">
                <input
                  value={form.name}
                  maxLength={160}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                />
              </EditableField>
              <EditableField label="Work role">
                <input
                  value={form.role}
                  maxLength={120}
                  onChange={(event) =>
                    setForm({ ...form, role: event.target.value })
                  }
                />
              </EditableField>
              <EditableField label="Location">
                <input value={branchName || "Current branch"} readOnly />
              </EditableField>
              <EditableField label="Status">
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
              </EditableField>
              <EditableField label="Phone (optional)">
                <input
                  type="tel"
                  placeholder="Phone number"
                  value={form.phone}
                  maxLength={40}
                  onChange={(event) =>
                    setForm({ ...form, phone: event.target.value })
                  }
                />
              </EditableField>
            </fieldset>
            {error ? <p role="alert">{error}</p> : null}
            {pending ? (
              <p role="status">
                Save status is not confirmed. Retry the original request before
                editing.
              </p>
            ) : null}
          </div>
          <footer className="wf-action-bar wf-people-footer">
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

"use client";
import { useState } from "react";
type Device = {
  id: string;
  name: string;
  grant: string | null;
  branch: string | null;
  branches: Array<{ id: string; name: string }>;
};
type Access = {
  connection: string;
  organization: string | null;
  organizations: Array<{
    id: string;
    name: string;
    currency_code: string | null;
  }>;
  organizationName: string | null;
  connectedAt: string;
  choices: Device[];
};
const url = "/api/bridge/zoho/desktop-access";
export function ZohoDeviceAccess({ organization }: { organization: string }) {
  const [access, setAccess] = useState<Access | null>(null),
    [device, setDevice] = useState(""),
    [entity, setEntity] = useState("");
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [permitted, setPermitted] = useState<string[]>([]);
  const selected = access?.choices.find((d) => d.id === device);
  async function run(action?: "allow" | "revoke") {
    setBusy(true);
    setMessage("");
    try {
      if (action && access && selected) {
        const r = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            organizations: permitted,
            device,
            entity,
            grant: selected.grant,
            connection: access.connection,
            organization: access.organization,
            connectedAt: access.connectedAt,
            confirm: true,
          }),
        });
        if (!r.ok) throw Error((await r.json()).error);
        setMessage(
          action === "allow"
            ? "Device access approved."
            : "Device access revoked.",
        );
      }
      const r = await fetch(url, { cache: "no-store" });
      const result = await r.json();
      if (!r.ok) throw Error(result.error);
      setAccess(result);
      setPermitted(result.organization ? [result.organization] : []);
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Unable to update device access.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>Bridge device access</summary>
      <p>
        Authorize a paired computer to review mappings, retry original jobs and
        enable synchronization for{" "}
        {access?.organizationName || access?.organization || organization}.
      </p>
      <button type="button" disabled={busy} onClick={() => run()}>
        Load paired computers
      </button>
      {access &&
        (access.choices.length ? (
          <>
            <label>
              Computer
              <select
                aria-label="Computer"
                value={device}
                onChange={(e) => {
                  setDevice(e.target.value);
                  setEntity("");
                }}
              >
                <option value="">Choose computer</option>
                {access.choices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                    {d.branch ? " · Authorized" : ""}
                  </option>
                ))}
              </select>
            </label>
            {selected && (
              <>
                <label>
                  Store
                  <select
                    aria-label="Store"
                    value={entity}
                    onChange={(e) => setEntity(e.target.value)}
                  >
                    <option value="">Choose store</option>
                    {selected.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
                <fieldset>
                  <legend>Allowed Zoho organizations</legend>
                  {access.organizations.map((org) => (
                    <label key={org.id}>
                      <input
                        type="checkbox"
                        checked={permitted.includes(org.id)}
                        onChange={(e) =>
                          setPermitted((ids) =>
                            e.target.checked
                              ? [...ids, org.id]
                              : ids.filter((id) => id !== org.id),
                          )
                        }
                      />
                      {org.name} · {org.id}
                    </label>
                  ))}
                  {!access.organizations.length && (
                    <p>
                      Refresh the Zoho connection to load available
                      organizations.
                    </p>
                  )}
                </fieldset>
                <button
                  type="button"
                  disabled={busy || !entity || !permitted.length}
                  onClick={() => run("allow")}
                >
                  Authorize device for this store
                </button>
                {selected.grant && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => run("revoke")}
                  >
                    Revoke device access
                  </button>
                )}
              </>
            )}
          </>
        ) : (
          <p>No computers paired by this account.</p>
        ))}
      {message && <p role="status">{message}</p>}
    </details>
  );
}

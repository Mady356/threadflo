"use client";
import Link from "next/link";
import { useState } from "react";
import { MoreSurface } from "./MoreSurface";
import { ConnectionRows, useMoreConnections } from "./MoreConnections";
import { Button, DirectoryRecord, Sheet } from "./ui";
export function Connections() {
  const connections = useMoreConnections();
  const [options, setOptions] = useState(false);
  const accounting = connections.rows.filter((row) =>
    ["tally", "zoho_books"].includes(row.provider),
  );
  const other = connections.rows.filter(
    (row) => !["tally", "zoho_books"].includes(row.provider),
  );
  const tally = connections.rows.filter((row) => row.provider === "tally");
  const optionalSetup = connections.rows.filter(
    (row) =>
      row.provider === "zoho_books" &&
      ["Setup unavailable", "Not connected"].includes(row.statusLabel),
  );
  const simple =
    !connections.loading &&
    !connections.error &&
    tally.length === 1 &&
    connections.rows.length === tally.length + optionalSetup.length;
  if (simple) {
    const row = tally[0];
    return (
      <MoreSurface title="Connections" node="2965:33920" operationalHeader>
        <div className="more-tally-directory">
          <DirectoryRecord
            name="TallyPrime"
            detail={[row.company, row.deviceName].filter(Boolean).join(" · ")}
            value={row.statusLabel}
            href={`/more/integrations/${encodeURIComponent(row.id)}?return=%2Fmore%2Fintegrations`}
          />
          <details className="more-tally-options">
            <summary>Connection options</summary>
            <ConnectionRows rows={optionalSetup} back="/more/integrations" />
            <Link
              className="more-connection-manage"
              href="/more/settings/bridge"
            >
              Manage Threadflo Bridge
            </Link>
            <Button onClick={connections.retry}>Refresh status</Button>
          </details>
        </div>
      </MoreSurface>
    );
  }
  return (
    <MoreSurface title="Connections" node="2973:98722" className="more-accounting-connections">
      <div>
        {connections.loading ? (
          <p role="status">Checking connections…</p>
        ) : connections.error ? (
          <div role="alert">
            {connections.error}
            <Button onClick={connections.retry}>Retry</Button>
          </div>
        ) : connections.rows.length ? (
          <>
            {!tally.length && (
              <Link
                className="more-connection-manage"
                href="/more/integrations/tally-status"
              >
                TallyPrime · Not connected
              </Link>
            )}
            {accounting.length > 0 && (
              <section aria-label="Accounting connections">
                <h2 className="more-section-label">
                  Accounting · managed in Bridge
                </h2>
                <ConnectionRows rows={accounting} back="/more/integrations" />
              </section>
            )}
            {other.length > 0 && (
              <section aria-label="Other connections">
                <h2 className="more-section-label">Other connections</h2>
                <ConnectionRows rows={other} back="/more/integrations" />
              </section>
            )}
          </>
        ) : (
          <>
            <p>No connections configured.</p>
            <Link href="/more/integrations/tally-status">
              TallyPrime · Not connected
            </Link>
          </>
        )}
      </div>
      {!connections.loading && !connections.error && <Button className="more-add-connection" onClick={() => setOptions(true)}>Add connection</Button>}
      {options && <Sheet title="Add connection" onClose={() => setOptions(false)}>
        <DirectoryRecord name="TallyPrime" detail="Pair or manage a computer in Threadflo Bridge" href="/more/settings/bridge" />
        <DirectoryRecord name="Zoho Books" detail="Manage the cloud accounting connection" href="/more/settings/bridge/zoho" />
        <Button onClick={() => {setOptions(false); connections.retry();}}>Refresh status</Button>
      </Sheet>}
    </MoreSurface>
  );
}

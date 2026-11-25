"use client";
import Link from "next/link";
import { MoreSurface } from "./MoreSurface";
import { ConnectionRows, useMoreConnections } from "./MoreConnections";
import { Button } from "./ui";
export function Connections() {
  const connections = useMoreConnections();
  return (
    <MoreSurface title="Connections">
      <div>
        {connections.loading ? (
          <p role="status">Checking connections…</p>
        ) : connections.error ? (
          <div role="alert">
            {connections.error}
            <Button onClick={connections.retry}>Retry</Button>
          </div>
        ) : connections.rows.length ? (
          <ConnectionRows rows={connections.rows} back="/more/integrations" />
        ) : (
          <p>No connections configured.</p>
        )}
      </div>
      <Link className="more-connection-manage" href="/more/settings/bridge">
        Manage Threadflo Bridge
      </Link>
      <Button onClick={connections.retry}>Refresh status</Button>
    </MoreSurface>
  );
}

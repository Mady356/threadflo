import type { ReactNode } from "react";
import { BridgeAction, BridgeRow, ScreenTitle } from "./Chrome";
import type { ZohoStatus } from "./adapter";

export const zohoBrowserUrl =
  "https://app.threadflo.in/more/settings/bridge/zoho";

type Row = {
  title: string;
  detail?: string;
  status?: string;
  choose?: () => void;
};
type Action = {
  label: string;
  role?: "primary" | "secondary" | "contextual" | "destructive";
  activate?: () => void;
};
export type ZohoScreenModel = {
  title: string;
  heading?: string;
  text?: string[];
  rows?: Row[];
  search?: { label: string; value: string; change: (value: string) => void };
  footer?: ReactNode;
  actions?: Action[];
  headerAction?: Action;
};

/** Shared content for native status and the offline OAuth/design fixtures.
 * Every interactive action must be supplied by the host that owns its permission.
 */
export function ZohoScreen({
  model,
  back,
}: {
  model: ZohoScreenModel;
  back?: () => void;
}) {
  const header = model.headerAction;
  return (
    <div className="bd-screen">
      <ScreenTitle
        title={model.title}
        back={back}
        action={
          header && (
            <BridgeAction
              role={header.role}
              disabled={!header.activate}
              onClick={header.activate}
            >
              {header.label}
            </BridgeAction>
          )
        }
      />
      {model.heading && <h2>{model.heading}</h2>}
      {model.text?.map((line) => (
        <p className="bd-muted" key={line}>
          {line}
        </p>
      ))}
      {model.search && (
        <label className="bd-field">
          {model.search.label}
          <input
            value={model.search.value}
            onChange={(event) => model.search?.change(event.target.value)}
          />
        </label>
      )}
      {model.rows && (
        <div>
          {model.rows.map((row) => (
            <BridgeRow
              key={row.title}
              title={row.title}
              detail={row.detail}
              status={row.status}
              onClick={row.choose}
            />
          ))}
        </div>
      )}
      {model.footer}
      {model.actions && (
        <div className="bd-actions">
          {model.actions.map((action) => (
            <BridgeAction
              key={action.label}
              role={action.role}
              disabled={!action.activate}
              onClick={action.activate}
            >
              {action.label}
            </BridgeAction>
          ))}
        </div>
      )}
    </div>
  );
}

/** Phase 2 entry. Browser login and its owner/admin policy are still required. */
export function ZohoWorkspace({
  back,
  status,
}: {
  back: () => void;
  status?: ZohoStatus | null;
}) {
  const rows: Row[] = [
    { title: "Status", status: status?.label || "Check in Threadflo" },
  ];
  if (status?.company)
    rows.push({ title: "Organization", detail: status.company });
  if (status?.sync)
    rows.push({ title: "Accounting sync", status: status.sync });
  const unavailable = status?.label === "Setup unavailable";
  return (
    <ZohoScreen
      back={back}
      model={{
        title: "Zoho Books",
        heading: unavailable ? "Setup unavailable" : undefined,
        rows,
        footer: (
          <>
            <p className="bd-muted">
              {unavailable
                ? "Zoho Books is unavailable for this workspace. Check the setup in Threadflo."
                : "Connect and manage Zoho Books in Threadflo."}
            </p>
            <a
              className="br-btn bd-action primary"
              href={zohoBrowserUrl}
              target="_blank"
              rel="noreferrer"
            >
              Open Threadflo settings
            </a>
          </>
        ),
      }}
    />
  );
}

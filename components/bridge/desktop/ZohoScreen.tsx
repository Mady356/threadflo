import type { ReactNode } from "react";
import { BridgeAction, BridgeRow, ScreenTitle } from "./Chrome";
export type Row = {
  id?: string;
  pressed?: boolean;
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
  intro?: string[];
  heading?: string;
  text?: string[];
  rows?: Row[];
  trailingRows?: Row[];
  search?: { label: string; value: string; change: (value: string) => void };
  footer?: ReactNode;
  afterActions?: ReactNode;
  actions?: Action[];
  headerAction?: Action;
};

/** Shared content for native status and the offline OAuth/design fixtures.
 * Every interactive action must be supplied by the host that owns its permission.
 */
export function ZohoScreen({
  model,
  back,
  native,
}: {
  native?: boolean;
  model: ZohoScreenModel;
  back?: () => void;
}) {
  const header = model.headerAction;
  return (
    <div className={native ? "bd-screen bd-native-zoho" : "bd-screen"}>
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
      {model.intro?.map((line) => (
        <p className="bd-muted" key={line}>
          {line}
        </p>
      ))}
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
              key={row.id || row.title}
              pressed={row.pressed}
              title={row.title}
              detail={row.detail}
              status={row.status}
              onClick={row.choose}
            />
          ))}
        </div>
      )}
      {model.trailingRows?.map((row) => (
        <BridgeRow
          key={row.id || row.title}
          title={row.title}
          detail={row.detail}
          status={row.status}
          onClick={row.choose}
        />
      ))}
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
      {model.afterActions}
    </div>
  );
}
